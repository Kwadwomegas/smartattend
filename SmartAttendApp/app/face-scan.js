import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Platform,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Location from 'expo-location';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../src/context/AuthContext';
import api, { ApiError } from '../src/services/api';
import { COLORS, SIZES } from '../src/constants/theme';
import { FACE_MATCH_THRESHOLD } from '../src/constants/config';

// ── Live-scan tuning ─────────────────────────────────────────────────────
// Each poll round-trips to the face-service (a modest CPU-only Node process,
// ~1.5-2s per check) — much slower than the web app's in-browser checks, so
// the cadence here is deliberately slower than the web's ~300-400ms loop.
// It's still fully automatic: no capture button, scanning starts the moment
// the camera is ready and stops on its own once confirmed.
const POLL_INTERVAL_MS    = 1600;
const REQUIRED_CONSECUTIVE = 2;     // consecutive matching polls before considering a live match
const LIVENESS_MOTION_RATIO = 0.01; // nose-tip stdev must exceed 1% of face width across polls
const MAX_ATTEMPTS        = 20;     // hard-fail after this many polls with no confirmed match
const HARD_TIMEOUT_MS     = 45000;  // absolute cap regardless of attempt count

// A single live-camera frame is noisier than a static reference photo
// (motion blur, lighting, compression) — comparing it frame-by-frame against
// a fixed threshold means normal noise can flip a genuine match to a miss.
// Averaging the last few detected frames' descriptors before comparing
// cancels out most of that noise, WITHOUT loosening the actual security
// threshold: an impostor's frames still average to their own (different)
// identity, they don't drift toward the enrolled person's descriptor.
const DESCRIPTOR_HISTORY_SIZE = 3;

function euclideanDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}
function meanDescriptor(samples) {
  const dim = samples[0].length;
  const avg = new Array(dim).fill(0);
  for (const s of samples) for (let i = 0; i < dim; i++) avg[i] += s[i];
  for (let i = 0; i < dim; i++) avg[i] /= samples.length;
  return avg;
}

const STAGE = {
  LOADING: 'loading',
  SCANNING: 'scanning',
  PROCESSING: 'processing',
  SUCCESS: 'success',
  ERROR: 'error',
};

export default function FaceScanScreen() {
  const router = useRouter();
  const params = useLocalSearchParams();
  const action = params.action === 'out' ? 'out' : 'in';
  const { employee } = useAuth();

  const [permission, requestPermission] = useCameraPermissions();
  const cameraRef = useRef(null);
  const [stage, setStage] = useState(STAGE.LOADING);
  const [statusText, setStatusText] = useState('Preparing…');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [cameraReady, setCameraReady] = useState(false);

  // Mutable scan state — updated imperatively inside the async poll loop so
  // the loop always sees the latest values without stale-closure issues.
  const storedDescriptorRef = useRef(null);
  const consecutiveRef  = useRef(0);
  const noseHistoryRef  = useRef([]); // [{x, faceWidth}]
  const descHistoryRef  = useRef([]); // last N raw per-frame descriptors, for averaging
  const attemptsRef     = useRef(0);
  const startTimeRef    = useRef(0);
  const cancelledRef    = useRef(false);
  const pollTimerRef    = useRef(null);

  const resetScanState = () => {
    consecutiveRef.current = 0;
    noseHistoryRef.current = [];
    descHistoryRef.current = [];
    attemptsRef.current = 0;
    startTimeRef.current = Date.now();
    cancelledRef.current = false;
  };

  // ── Fetch the stored descriptor once, then wait for the camera ─────────
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!employee?.id) {
        setErrorMsg('No employee profile linked to this account. Contact HR.');
        setStage(STAGE.ERROR);
        return;
      }
      try {
        const res = await api.getFaceDescriptor(employee.id);
        if (!mounted) return;
        if (!res?.data?.descriptor) {
          setErrorMsg('No facial profile found. Please complete face registration before clocking in.');
          setStage(STAGE.ERROR);
          return;
        }
        storedDescriptorRef.current = res.data.descriptor;
        setStatusText('Position your face in the oval…');
        setStage(STAGE.SCANNING);
      } catch (e) {
        if (!mounted) return;
        setErrorMsg(e instanceof ApiError ? e.message : 'Could not load your face profile.');
        setStage(STAGE.ERROR);
      }
    })();
    return () => {
      mounted = false;
      cancelledRef.current = true;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
    };
  }, [employee?.id]);

  const finalizeAttendance = useCallback(async (descriptor, photo) => {
    setStage(STAGE.PROCESSING);
    setStatusText('Getting your location…');
    try {
      const locPerm = await Location.requestForegroundPermissionsAsync();
      if (locPerm.status !== 'granted') {
        throw new ApiError('Location permission is required to clock in/out.', 0);
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });

      setStatusText(action === 'in' ? 'Clocking in…' : 'Clocking out…');
      const payload = {
        employee_id: employee.id,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        face_photo: photo,
        face_descriptor: descriptor,
      };
      if (pos.coords.accuracy) payload.location_accuracy = pos.coords.accuracy;

      const res = action === 'in' ? await api.checkIn(payload) : await api.checkOut(payload);
      setSuccessMsg(res.message || (action === 'in' ? 'Clocked in successfully' : 'Clocked out successfully'));
      setStage(STAGE.SUCCESS);
      setTimeout(() => router.replace('/(tabs)/clock'), 1400);
    } catch (e) {
      setErrorMsg(e instanceof ApiError ? e.message : (e?.message || 'Something went wrong. Please try again.'));
      setStage(STAGE.ERROR);
    }
  }, [action, employee?.id, router]);

  // ── The live-scan poll loop ──────────────────────────────────────────
  const pollOnce = useCallback(async () => {
    if (cancelledRef.current) return;

    // Hard-fail conditions checked before each poll.
    if (attemptsRef.current >= MAX_ATTEMPTS || Date.now() - startTimeRef.current >= HARD_TIMEOUT_MS) {
      setErrorMsg('Could not verify your face in time. Ensure good lighting and hold the phone steady, then try again.');
      setStage(STAGE.ERROR);
      return;
    }

    try {
      const photo = await cameraRef.current?.takePictureAsync({ base64: true, quality: 0.6, skipProcessing: true });
      if (!photo?.base64) {
        attemptsRef.current++;
        pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }

      const result = await api.verifyFace(photo.base64, storedDescriptorRef.current);
      if (cancelledRef.current) return;
      attemptsRef.current++;

      if (!result.face_found) {
        consecutiveRef.current = 0;
        noseHistoryRef.current = [];
        descHistoryRef.current = []; // break in tracking — start the rolling average over
        setStatusText('No face detected — position your face in the oval');
        pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }

      // Roll this frame's raw descriptor into a short sliding window and make
      // the match decision from the AVERAGE, not the single noisy frame —
      // see DESCRIPTOR_HISTORY_SIZE comment above for why.
      descHistoryRef.current.push(result.descriptor);
      if (descHistoryRef.current.length > DESCRIPTOR_HISTORY_SIZE) descHistoryRef.current.shift();
      const avgDescriptor = meanDescriptor(descHistoryRef.current);
      const localSimilarity = Math.max(0, Math.min(1,
        1 - euclideanDistance(avgDescriptor, storedDescriptorRef.current)));
      const localMatched = localSimilarity >= FACE_MATCH_THRESHOLD;

      if (!localMatched) {
        consecutiveRef.current = 0;
        noseHistoryRef.current = [];
        setStatusText(`Verifying… (${Math.round(localSimilarity * 100)}%) — hold still`);
        pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }

      // Matched this frame.
      consecutiveRef.current++;
      if (result.nose) noseHistoryRef.current.push(result.nose);
      if (noseHistoryRef.current.length > 6) noseHistoryRef.current.shift();

      if (consecutiveRef.current < REQUIRED_CONSECUTIVE) {
        setStatusText(`Face recognized — confirming… (${consecutiveRef.current}/${REQUIRED_CONSECUTIVE})`);
        pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }

      // Enough consecutive matches — check liveness (motion) across the polls
      // collected so far before accepting.
      const history = noseHistoryRef.current;
      let liveOk = false;
      if (history.length >= 2) {
        const avgWidth = history.reduce((s, n) => s + n.face_width, 0) / history.length;
        const xs = history.map(n => n.x);
        const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
        const stdX = Math.sqrt(xs.reduce((s, v) => s + (v - meanX) ** 2, 0) / xs.length);
        liveOk = avgWidth > 0 && (stdX / avgWidth) >= LIVENESS_MOTION_RATIO;
      }

      if (!liveOk) {
        setStatusText('Almost there — move your head very slightly…');
        pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
        return;
      }

      // ✅ Success — stop polling and submit. Submit the AVERAGED descriptor,
      // not the single last frame — it's a more reliable representation of
      // the live face and the server independently re-verifies it anyway.
      setStatusText(`✓ Identity confirmed — ${Math.round(localSimilarity * 100)}% match`);
      await finalizeAttendance(avgDescriptor, result.photo);
    } catch (e) {
      // A transient network hiccup shouldn't hard-fail the whole scan —
      // just count it as a missed attempt and keep going.
      attemptsRef.current++;
      setStatusText('Having trouble reaching the server — retrying…');
      pollTimerRef.current = setTimeout(pollOnce, POLL_INTERVAL_MS);
    }
  }, [finalizeAttendance]);

  // Start scanning once the camera signals it's ready and we're in SCANNING stage.
  useEffect(() => {
    if (stage === STAGE.SCANNING && cameraReady) {
      resetScanState();
      pollOnce();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, cameraReady]);

  const retry = () => {
    setErrorMsg('');
    setCameraReady(false);
    setStatusText('Position your face in the oval…');
    setStage(STAGE.SCANNING);
  };

  // ── Permission gate ──────────────────────────────────────────────────
  if (!permission) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }
  if (!permission.granted) {
    return (
      <View style={styles.center}>
        <Ionicons name="camera-outline" size={56} color={COLORS.textLight} />
        <Text style={styles.permText}>Camera access is required for face verification.</Text>
        <TouchableOpacity style={styles.permBtn} onPress={requestPermission}>
          <Text style={styles.permBtnText}>Grant Camera Access</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 16 }}>
          <Text style={styles.cancelText}>Cancel</Text>
        </TouchableOpacity>
      </View>
    );
  }

  const showCamera = stage === STAGE.SCANNING;

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} style={styles.headerBtn}>
          <Ionicons name="close" size={26} color="#fff" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{action === 'in' ? 'Clock In' : 'Clock Out'} — Face Scan</Text>
        <View style={styles.headerBtn} />
      </View>

      <View style={styles.cameraWrap}>
        {showCamera && (
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing="front"
            onCameraReady={() => setCameraReady(true)}
          />
        )}

        {showCamera && (
          <View style={styles.overlay} pointerEvents="none">
            <View style={[styles.oval, consecutiveRef.current > 0 && styles.ovalActive]} />
          </View>
        )}

        {(stage === STAGE.LOADING || stage === STAGE.PROCESSING) && (
          <View style={styles.statusFill}>
            <ActivityIndicator size="large" color={COLORS.primary} />
          </View>
        )}
        {stage === STAGE.SUCCESS && (
          <View style={styles.statusFill}>
            <Ionicons name="checkmark-circle" size={72} color={COLORS.success} />
          </View>
        )}
        {stage === STAGE.ERROR && (
          <View style={styles.statusFill}>
            <Ionicons name="close-circle" size={72} color={COLORS.danger} />
          </View>
        )}

        {(showCamera || stage === STAGE.PROCESSING) && (
          <View style={styles.captionBar}>
            <Text style={styles.captionText}>{statusText}</Text>
          </View>
        )}
      </View>

      <View style={styles.footer}>
        {showCamera && (
          <Text style={styles.hint}>Scanning automatically — just hold your face in view.</Text>
        )}
        {stage === STAGE.SUCCESS && (
          <Text style={[styles.hint, { color: COLORS.success, fontWeight: '700' }]}>{successMsg}</Text>
        )}
        {stage === STAGE.ERROR && (
          <>
            <Text style={[styles.hint, { color: COLORS.danger }]}>{errorMsg}</Text>
            <TouchableOpacity style={styles.captureBtn} onPress={retry}>
              <Ionicons name="refresh" size={20} color="#fff" />
              <Text style={styles.captureBtnText}>Try Again</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.background, padding: 32 },
  permText: { color: COLORS.textSecondary, textAlign: 'center', marginTop: 14, marginBottom: 20, fontSize: 14 },
  permBtn: { backgroundColor: COLORS.primary, paddingVertical: 12, paddingHorizontal: 28, borderRadius: SIZES.radius },
  permBtnText: { color: '#fff', fontWeight: '600', fontSize: 15 },
  cancelText: { color: COLORS.textSecondary, fontSize: 14 },

  header: {
    paddingTop: Platform.OS === 'ios' ? 54 : 40, paddingBottom: 14, paddingHorizontal: 12,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  headerBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: '#fff', fontSize: 16, fontWeight: '700' },

  cameraWrap: { flex: 1, backgroundColor: '#111' },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  oval: {
    width: 220, height: 280, borderRadius: 140, borderWidth: 3,
    borderColor: 'rgba(255,255,255,0.6)',
  },
  ovalActive: { borderColor: COLORS.success },
  statusFill: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.55)' },
  captionBar: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(0,0,0,0.65)', padding: 14 },
  captionText: { color: '#fff', textAlign: 'center', fontSize: 14, fontWeight: '500' },

  footer: { padding: 20, paddingBottom: Platform.OS === 'ios' ? 34 : 24, backgroundColor: '#000', alignItems: 'center' },
  hint: { color: 'rgba(255,255,255,0.8)', fontSize: 13, textAlign: 'center', marginBottom: 14 },
  captureBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: COLORS.primary,
    paddingVertical: 14, paddingHorizontal: 32, borderRadius: SIZES.radiusLg,
  },
  captureBtnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
