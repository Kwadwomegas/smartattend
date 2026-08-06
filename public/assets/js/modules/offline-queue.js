/* ============================================================
   SmartAttend — Offline Clock-in Queue

   When the device is offline, clock-in/out requests are stored
   in localStorage. A sync banner appears and retries when the
   network returns.
============================================================ */

const OfflineQueue = {

  STORAGE_KEY: 'smartattend_offline_queue',
  _syncing: false,

  init() {
    // Monitor network status
    window.addEventListener('online',  () => this._onOnline());
    window.addEventListener('offline', () => this._onOffline());

    // Sync any leftover queue from a previous session
    if (navigator.onLine) {
      const queue = this._getQueue();
      if (queue.length > 0) {
        setTimeout(() => this._sync(), 2000);
      }
    }

    // Show banner if there are pending items right now
    this._updateBanner();
  },

  // ── Called by AttendanceModule before fetch ───────────────────
  // Returns true if we handled it offline (caller should skip the real fetch)
  interceptCheckIn(payload, onSuccess) {
    if (navigator.onLine) return false;   // device is online — do normal fetch

    const item = {
      id:        Date.now(),
      type:      'check-in',
      payload,
      addedAt:   new Date().toISOString(),
      retries:   0,
    };
    this._enqueue(item);
    Toast.warning('Offline', 'Clock-in saved locally — will sync when you reconnect');
    if (onSuccess) onSuccess({ queued: true });
    return true;
  },

  interceptCheckOut(payload, onSuccess) {
    if (navigator.onLine) return false;

    const item = {
      id:      Date.now(),
      type:    'check-out',
      payload,
      addedAt: new Date().toISOString(),
      retries: 0,
    };
    this._enqueue(item);
    Toast.warning('Offline', 'Clock-out saved locally — will sync when you reconnect');
    if (onSuccess) onSuccess({ queued: true });
    return true;
  },

  // ── Queue helpers ─────────────────────────────────────────────
  _getQueue() {
    try { return JSON.parse(localStorage.getItem(this.STORAGE_KEY) || '[]'); }
    catch { return []; }
  },

  _saveQueue(q) {
    try { localStorage.setItem(this.STORAGE_KEY, JSON.stringify(q)); }
    catch { console.warn('[OfflineQueue] localStorage write failed'); }
  },

  _enqueue(item) {
    const q = this._getQueue();
    q.push(item);
    this._saveQueue(q);
    this._updateBanner();
  },

  _dequeue(id) {
    const q = this._getQueue().filter(i => i.id !== id);
    this._saveQueue(q);
    this._updateBanner();
  },

  count() { return this._getQueue().length; },

  // ── Banner UI ─────────────────────────────────────────────────
  _updateBanner() {
    const q = this._getQueue();
    let banner = document.getElementById('offline-sync-banner');

    if (q.length === 0) {
      banner?.remove();
      return;
    }

    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'offline-sync-banner';
      banner.style.cssText = `
        position:fixed;bottom:24px;left:50%;transform:translateX(-50%);
        background:#1e293b;color:#fff;border-radius:10px;
        padding:12px 20px;display:flex;align-items:center;gap:12px;
        box-shadow:0 8px 32px rgba(0,0,0,0.3);z-index:9999;
        font-size:0.875rem;max-width:380px;width:calc(100% - 32px);`;
      document.body.appendChild(banner);
    }

    const online = navigator.onLine;
    banner.innerHTML = `
      <div style="width:8px;height:8px;border-radius:50%;flex-shrink:0;background:${online?'#22C55E':'#EF4444'};
        ${online?'animation:pulse 1.5s infinite':''}"></div>
      <div style="flex:1">
        <div style="font-weight:600">${online ? 'Syncing…' : 'Offline Mode'}</div>
        <div style="font-size:0.78rem;opacity:0.75">${q.length} record${q.length>1?'s':''} pending sync</div>
      </div>
      ${online ? `<button onclick="OfflineQueue._sync()" style="background:rgba(255,255,255,0.15);border:none;
        color:#fff;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:0.8rem">Sync Now</button>` : ''}
      <button onclick="OfflineQueue._dismissBanner()" style="background:none;border:none;color:#fff;
        cursor:pointer;font-size:1.1rem;line-height:1;opacity:0.6;padding:2px">✕</button>`;
  },

  _dismissBanner() {
    document.getElementById('offline-sync-banner')?.remove();
  },

  // ── Online/Offline hooks ──────────────────────────────────────
  _onOnline() {
    Toast.success('Back Online', 'Internet connection restored');
    this._updateBanner();
    this._sync();
  },

  _onOffline() {
    Toast.warning('Offline', 'No internet connection. Attendance will be saved locally.');
    this._updateBanner();
  },

  // ── Sync ──────────────────────────────────────────────────────
  async _sync() {
    if (this._syncing || !navigator.onLine) return;
    const queue = this._getQueue();
    if (queue.length === 0) return;

    this._syncing = true;
    this._updateBanner();

    let successCount = 0;
    let failCount    = 0;

    for (const item of queue) {
      try {
        const endpoint = item.type === 'check-in'
          ? '/attendance/check-in'
          : '/attendance/check-out';

        const res = await API.post(endpoint, item.payload);

        if (res?.success) {
          this._dequeue(item.id);
          successCount++;
        } else {
          item.retries = (item.retries || 0) + 1;
          if (item.retries >= 3) {
            // Give up after 3 attempts — move to dead queue
            this._dequeue(item.id);
            this._logFailed(item, res?.message || 'Unknown error');
            failCount++;
          } else {
            // Update retry count in storage
            const q = this._getQueue().map(i => i.id === item.id ? item : i);
            this._saveQueue(q);
          }
        }
      } catch (err) {
        console.warn('[OfflineQueue] sync error', err);
      }
    }

    this._syncing = false;
    this._updateBanner();

    if (successCount > 0) {
      Toast.success('Synced', `${successCount} attendance record${successCount>1?'s':''} synced successfully`);
      // Refresh attendance view if visible
      if (typeof AttendanceModule !== 'undefined' && App.currentPage === 'attendance') {
        AttendanceModule.render();
      }
    }

    if (failCount > 0) {
      Toast.error('Sync Failed', `${failCount} record${failCount>1?'s':''} could not be synced after 3 attempts`);
    }
  },

  _logFailed(item, reason) {
    const key   = 'smartattend_failed_queue';
    const fails = JSON.parse(localStorage.getItem(key) || '[]');
    fails.push({ ...item, failedAt: new Date().toISOString(), reason });
    try { localStorage.setItem(key, JSON.stringify(fails.slice(-20))); } catch {}
  },

  // ── Status helper (for debug/support) ─────────────────────────
  getStatus() {
    return {
      pending: this._getQueue(),
      failed:  JSON.parse(localStorage.getItem('smartattend_failed_queue') || '[]'),
      online:  navigator.onLine,
    };
  },
};
