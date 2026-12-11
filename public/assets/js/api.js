/* ============================================================
   SmartAttend — API Client
   Centralized HTTP layer with JWT injection & error handling
============================================================ */

const API = (() => {
  // API entry point — direct PHP file, no mod_rewrite needed.
  // Route is passed as ?_path=/auth/login so Apache serves index.php as a
  // real file and we never depend on URL rewriting for the API.
  const ENTRY = '/Attendance/api/index.php';

  // ── Storage abstraction ─────────────────────────────────────────────────
  // Edge's Tracking Prevention can block localStorage on some configurations.
  // Fall back to sessionStorage, then an in-memory map, so the app never crashes.
  const _mem = {};
  const _store = {
    get(key) {
      try { const v = localStorage.getItem(key); if (v !== null) return v; } catch(_) {}
      try { const v = sessionStorage.getItem(key); if (v !== null) return v; } catch(_) {}
      return _mem[key] ?? null;
    },
    set(key, val) {
      try { localStorage.setItem(key, val); return; } catch(_) {}
      try { sessionStorage.setItem(key, val); return; } catch(_) {}
      _mem[key] = val;
    },
    remove(key) {
      try { localStorage.removeItem(key); } catch(_) {}
      try { sessionStorage.removeItem(key); } catch(_) {}
      delete _mem[key];
    },
  };
  // ───────────────────────────────────────────────────────────────────────

  function getToken() {
    return _store.get('sa_access_token');
  }

  function setTokens(access, refresh) {
    _store.set('sa_access_token', access);
    _store.set('sa_refresh_token', refresh);
  }

  function clearTokens() {
    _store.remove('sa_access_token');
    _store.remove('sa_refresh_token');
    _store.remove('sa_user');
  }

  /** Build the full URL for a given API endpoint and optional extra query params. */
  function buildUrl(endpoint) {
    // endpoint may already include a query string, e.g. '/employees?page=1'
    const qmark = endpoint.indexOf('?');
    const path  = qmark === -1 ? endpoint : endpoint.slice(0, qmark);
    const extra = qmark === -1 ? ''        : '&' + endpoint.slice(qmark + 1);
    return `${ENTRY}?_path=${encodeURIComponent(path)}${extra}`;
  }

  // Returns true (refreshed), false (ordinary failure — e.g. offline, revoked),
  // or the string 'idle' when the server rejected the refresh specifically
  // because the account has been idle past SESSION_IDLE_TIMEOUT — callers use
  // this to show the inactivity message instead of a generic sign-out.
  async function refreshAccessToken() {
    const refresh = _store.get('sa_refresh_token');
    if (!refresh) return false;
    try {
      const res = await fetch(buildUrl('/auth/refresh'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refresh }),
      });
      const data = await res.json();
      if (data.success) {
        setTokens(data.data.access_token, data.data.refresh_token);
        return true;
      }
      if (data.code === 'SESSION_IDLE_TIMEOUT') return 'idle';
    } catch (_) {}
    return false;
  }

  /** Random id for this browser/phone install, kept across logins. Lets the
   *  server notice one phone clocking in several different people. */
  function clientId() {
    let id = _store.get('sa_client_id');
    if (!id || !/^[A-Za-z0-9-]{8,64}$/.test(id)) {
      id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
      _store.set('sa_client_id', id);
    }
    return id;
  }

  async function request(method, endpoint, body = null, retry = true, callOpts = {}) {
    const token   = getToken();
    const headers = { 'Content-Type': 'application/json' };
    headers['X-Client-Id'] = clientId();
    if (token) {
      headers['Authorization']   = `Bearer ${token}`;
      headers['X-Authorization'] = `Bearer ${token}`; // fallback for strict Apache CGI
    }

    const opts = { method, headers };
    if (body && method !== 'GET') opts.body = JSON.stringify(body);

    // Network/DNS failures (server unreachable, offline, tunnel down) reject fetch.
    // Catch them so callers get a clean {success:false} instead of an uncaught
    // promise rejection that silently freezes the UI.
    let res;
    try {
      res = await fetch(buildUrl(endpoint), opts);
    } catch (e) {
      Toast.error('Connection problem', "Can't reach the server. Check your internet connection and that the server is running, then try again.");
      return { success: false, message: 'Network error — server unreachable', _network: true };
    }

    // Parse JSON. A non-JSON body usually means a proxy/gateway error page
    // (502/503/504) or the server is restarting — not a real app response.
    let data;
    try {
      data = await res.json();
    } catch (_) {
      if (res.status >= 500 || res.status === 0) {
        Toast.error('Server unavailable', `The server is temporarily unavailable (${res.status}). Please wait a moment and try again.`);
      } else {
        Toast.error('Unexpected response', `The server returned an unexpected response (${res.status}). Please try again.`);
      }
      return { success: false, message: `Server error ${res.status}`, _status: res.status };
    }

    // Server-enforced idle timeout — the account has had no genuine activity
    // (per AuthMiddleware/heartbeat) for SESSION_IDLE_TIMEOUT, independent of
    // whatever the client-side idle timer thinks. Never silently refresh past
    // this — that would defeat the whole point of an inactivity timeout.
    if (res.status === 401 && data?.code === 'SESSION_IDLE_TIMEOUT') {
      AuthModule?.applyRemoteLogout?.('inactivity');
      return data;
    }

    // Token expired — try silent refresh once.
    // Never trigger on auth endpoints themselves (avoids infinite loop).
    const isAuthEndpoint = endpoint.startsWith('/auth/login') || endpoint.startsWith('/auth/refresh');
    if (res.status === 401 && retry && !isAuthEndpoint) {
      const refreshed = await refreshAccessToken();
      if (refreshed === true) return request(method, endpoint, body, false, callOpts);
      if (refreshed === 'idle') {
        AuthModule?.applyRemoteLogout?.('inactivity');
        return { success: false, message: 'Session expired due to inactivity', code: 'SESSION_IDLE_TIMEOUT' };
      }
      clearTokens();
      AuthModule?.showLogin?.();
      return null;
    }

    // Password reset required — redirect to reset screen silently (no error toast).
    // The server blocks every endpoint except change-password/logout/me when this
    // flag is set, so this intercept fires the moment any page tries to load data.
    if (res.status === 403 && data?.code === 'PASSWORD_RESET_REQUIRED') {
      AuthModule?.showPasswordReset?.();
      return null;
    }

    // callOpts.quiet: the caller shows the failure itself (e.g. the clock overlay).
    if (!data.success && !callOpts.quiet) {
      const msg = data.message || 'An error occurred';
      Toast.error('Error', msg);
    }

    return data;
  }

  // ── Response cache for stable reference data ──────────────────────────────
  // Keyed by endpoint string → { data, expiresAt }.
  // Only successful responses (res.success === true) are cached.
  // Call API.clearCache() after mutating the underlying resource (e.g. after
  // creating a new branch, clear '/branches' so the next fetch is fresh).
  const _cache = new Map();

  function cachedGet(endpoint, ttlSeconds = 300) {
    const now = Date.now();
    const hit  = _cache.get(endpoint);
    if (hit && hit.expiresAt > now) return Promise.resolve(hit.data);

    return request('GET', endpoint).then(res => {
      if (res?.success) {
        _cache.set(endpoint, { data: res, expiresAt: now + ttlSeconds * 1000 });
      }
      return res;
    });
  }
  // ───────────────────────────────────────────────────────────────────────────

  return {
    setTokens,
    clearTokens,
    getToken,
    buildUrl,

    get:    (endpoint)       => request('GET',    endpoint),
    post:   (endpoint, body, opts) => request('POST', endpoint, body, true, opts),
    put:    (endpoint, body) => request('PUT',    endpoint, body),
    patch:  (endpoint, body) => request('PATCH',  endpoint, body),
    delete: (endpoint)       => request('DELETE', endpoint),

    /**
     * Cached GET — returns a cached response if one exists and hasn't expired.
     * @param {string} endpoint
     * @param {number} ttlSeconds  How long to keep the cached value (default 5 min)
     */
    cachedGet,

    /** Evict one endpoint or the entire cache (call after mutating data). */
    clearCache(endpoint) {
      if (endpoint) _cache.delete(endpoint);
      else          _cache.clear();
    },

    getWithParams: (endpoint, params) => {
      const qs = new URLSearchParams(params).toString();
      // Append extra params to the endpoint; buildUrl() handles splitting them out
      return request('GET', `${endpoint}?${qs}`);
    },

    /** Upload multipart/form-data (for file uploads). No Content-Type header — browser sets boundary. */
    upload: async (endpoint, formData, retry = true) => {
      const token = getToken();
      const headers = {};
      if (token) {
        headers['Authorization']   = `Bearer ${token}`;
        headers['X-Authorization'] = `Bearer ${token}`;
      }
      try {
        const res  = await fetch(buildUrl(endpoint), { method: 'POST', headers, body: formData });
        // Token expired mid-upload — refresh once and retry, mirroring request().
        if (res.status === 401 && retry) {
          const refreshed = await refreshAccessToken();
          if (refreshed) return API.upload(endpoint, formData, false);
          clearTokens();
          AuthModule?.showLogin?.();
          return null;
        }
        const data = await res.json().catch(() => ({ success: false, message: 'Invalid server response' }));
        if (!data.success) Toast.error('Error', data.message || 'Upload failed');
        return data;
      } catch (e) {
        Toast.error('Error', 'Network error during upload');
        return null;
      }
    },
  };
})();


/* ============================================================
   Toast Notification System
============================================================ */

/** Escape HTML special characters to prevent XSS in toast content */
function _escHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const Toast = {
  show(type, title, message, duration = 4000) {
    const icons = { success: '✅', error: '❌', warning: '⚠️', info: 'ℹ️' };
    const safeTitle = _escHtml(title);
    const safeMsg   = _escHtml(message);
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `
      <span class="toast-icon">${icons[type] || 'ℹ️'}</span>
      <div class="toast-content">
        <div class="toast-title">${safeTitle}</div>
        ${safeMsg ? `<div class="toast-message">${safeMsg}</div>` : ''}
      </div>
      <button class="toast-close" onclick="this.parentElement.remove()">✕</button>
    `;
    document.getElementById('toast-container').appendChild(el);
    setTimeout(() => el.remove(), duration);
  },
  success: (title, msg)  => Toast.show('success', title, msg),
  error:   (title, msg)  => Toast.show('error',   title, msg),
  warning: (title, msg)  => Toast.show('warning', title, msg),
  info:    (title, msg)  => Toast.show('info',    title, msg),
};


/* ============================================================
   Busy overlay — a blocking "please wait" card for multi-step
   actions (clock in/out: GPS → address → server face + geofence
   check). Built from the existing .modal-overlay/.modal/.spinner
   styles. Sits below toasts (9999) so errors stay visible, and
   blocks clicks so the action can't be fired twice.
   Usage: Busy.show(title, step); Busy.step(text); Busy.hide();
============================================================ */
const Busy = {
  _el: null,
  _timer: null,
  _holding: false,   // true while the success card is on screen
  show(title, step = '') {
    if (!this._el) {
      const el = document.createElement('div');
      el.className = 'modal-overlay';
      el.style.zIndex = '9000';
      el.innerHTML = `
        <div class="modal modal-sm" role="status" aria-live="polite" style="text-align:center;padding:32px 24px">
          <div class="spinner" style="margin:0 auto 16px"></div>
          <div class="busy-check" aria-hidden="true">
            <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg>
          </div>
          <div class="busy-cross" aria-hidden="true">
            <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24"/><path d="M18 18l16 16M34 18L18 34"/></svg>
          </div>
          <div class="busy-title" style="font-weight:600;font-size:1.05rem"></div>
          <div class="busy-step" style="color:var(--text-muted);font-size:0.875rem;margin-top:6px"></div>
          <button type="button" class="btn btn-primary busy-ok" style="margin-top:20px;min-width:120px">OK</button>
        </div>`;
      el.querySelector('.busy-ok').addEventListener('click', (e) => { e.stopPropagation(); this._close(); });
      // Tap anywhere to dismiss the success card early.
      el.addEventListener('click', () => { if (this._holding === 'success') this._close(); });
      document.body.appendChild(el);
      this._el = el;
    }
    clearTimeout(this._timer);
    this._holding = false;
    this._el.classList.remove('busy-done', 'busy-fail');
    this._el.querySelector('.busy-title').textContent = title;
    this.step(step);
    this._el.classList.add('open');
  },
  step(text) {
    if (this._el) this._el.querySelector('.busy-step').textContent = text || '';
  },
  /** Swap the spinner for an animated check mark, then close by itself. */
  success(title, message = '', ms = 2200) {
    if (!this._el) this.show('', '');
    this._el.querySelector('.busy-title').textContent = title;
    this.step(message);
    this._el.classList.remove('busy-fail');
    this._el.classList.add('open', 'busy-done');
    this._holding = 'success';
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this._close(), ms);
  },
  /** Swap the spinner for a red X with the reason. Stays until OK is pressed,
   *  so there is time to read longer messages (e.g. distance from the zone). */
  error(title, message = '') {
    if (!this._el) this.show('', '');
    clearTimeout(this._timer);
    this._el.querySelector('.busy-title').textContent = title;
    this.step(message);
    this._el.classList.remove('busy-done');
    this._el.classList.add('open', 'busy-fail');
    this._holding = 'error';
    this._el.querySelector('.busy-ok').focus();
  },
  /** Close the spinner card. Leaves a success/error card up until it is dismissed. */
  hide() {
    if (this._holding) return;
    this._close();
  },
  _close() {
    clearTimeout(this._timer);
    this._holding = false;
    if (this._el) this._el.classList.remove('open', 'busy-done', 'busy-fail');
  },
};


/** Headline for a failed clock in/out, from the server's error code. */
const ClockErrors = {
  title(code, isIn) {
    switch (code) {
      case 'OUTSIDE_GEOFENCE':   return "You're outside the check-in zone";
      case 'FACE_NO_MATCH':      return 'Face not recognised';
      case 'FACE_OTHER_PERSON':  return "This face doesn't match your account";
      case 'FACE_REUSED':        return 'Scan rejected';
      case 'FACE_PHOTO_NO_FACE':
      case 'FACE_PHOTO_MULTI':
      case 'FACE_INVALID':       return 'Please scan again';
      case 'FACE_REENROL':       return 'Face not registered';
      case 'FACE_SERVICE_DOWN':  return 'Verification unavailable';
      default:                   return isIn ? "Couldn't clock in" : "Couldn't clock out";
    }
  },
  /** Show the failure in the overlay. Returns false when something else
   *  already handled it (network toast, login redirect), so just close. */
  show(data, isIn) {
    if (!data || data._network || data._status) { Busy.hide(); return false; }
    Busy.error(this.title(data.code, isIn), data.message || 'Please try again.');
    return true;
  },
};


/* ============================================================
   Utility Helpers
============================================================ */
const Utils = {
  formatDate(dateStr, opts = {}) {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('en-NG', {
      year: 'numeric', month: 'short', day: 'numeric', ...opts
    });
  },

  formatTime(dateStr) {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleTimeString('en-NG', {
      hour: '2-digit', minute: '2-digit', hour12: true
    });
  },

  formatDateTime(dateStr) {
    if (!dateStr) return '—';
    return `${Utils.formatDate(dateStr)} ${Utils.formatTime(dateStr)}`;
  },

  timeAgo(dateStr) {
    const diff = Date.now() - new Date(dateStr).getTime();
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'just now';
    if (m < 60) return `${m}m ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}h ago`;
    return `${Math.floor(h / 24)}d ago`;
  },

  statusBadge(status) {
    const map = {
      present:  '<span class="badge badge-present">Present</span>',
      absent:   '<span class="badge badge-absent">Absent</span>',
      late:     '<span class="badge badge-late">Late</span>',
      on_leave: '<span class="badge badge-leave">On Leave</span>',
      remote:   '<span class="badge badge-remote">Remote</span>',
      incomplete: '<span class="badge badge-pending" style="background:rgba(245,158,11,0.15);color:#d97706">Incomplete</span>',
      pending:  '<span class="badge badge-pending">Pending</span>',
      pending_supervisor: '<span class="badge badge-pending">Awaiting Supervisor</span>',
      approved: '<span class="badge badge-approved">Approved</span>',
      rejected: '<span class="badge badge-rejected">Rejected</span>',
      returned: '<span class="badge badge-pending" style="background:rgba(245,158,11,0.15);color:#d97706">Returned</span>',
      cancelled: '<span class="badge badge-rejected" style="opacity:0.7">Cancelled</span>',
      info_requested: '<span class="badge badge-pending">Info Requested</span>',
    };
    return map[status] || `<span class="badge">${status || 'Unknown'}</span>`;
  },

  avatar(name, photo, size = 'sm') {
    const initials = (name || 'UN').split(' ').map(n => n[0]).join('').slice(0,2).toUpperCase();
    if (photo) {
      return `<img src="/Attendance/${photo}" class="avatar avatar-${size} rounded-full"
              style="object-fit:cover;border-radius:50%"
              onerror="this.outerHTML='<div class=\\'avatar avatar-${size}\\'>${initials}</div>'">`;
    }
    return `<div class="avatar avatar-${size}">${initials}</div>`;
  },

  getInitials(name) {
    return (name || 'UN').split(' ').map(n => n[0]).join('').slice(0,2).toUpperCase();
  },

  debounce(fn, delay = 300) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
  },

  // Pagination HTML
  pagination(current, last, total, limit, onPage) {
    if (last <= 1) return '';
    const offset = (current - 1) * limit;
    const start  = offset + 1;
    const end    = Math.min(offset + limit, total);

    let pages = '';
    for (let i = 1; i <= last; i++) {
      if (last > 7 && i > 2 && i < last - 1 && Math.abs(i - current) > 1) {
        if (i === 3 || i === last - 2) pages += '<span class="page-btn" style="border:none;cursor:default">…</span>';
        continue;
      }
      pages += `<button class="page-btn ${i === current ? 'active' : ''}"
                onclick="(${onPage})(${i})">${i}</button>`;
    }

    return `
      <div class="pagination">
        <div class="pagination-info">Showing ${start}–${end} of ${total}</div>
        <div class="pagination-controls">
          <button class="page-btn" ${current <= 1 ? 'disabled' : ''}
            onclick="(${onPage})(${current - 1})">‹</button>
          ${pages}
          <button class="page-btn" ${current >= last ? 'disabled' : ''}
            onclick="(${onPage})(${current + 1})">›</button>
        </div>
      </div>`;
  },

  // Export table to CSV
  exportCSV(data, filename) {
    if (!data.length) return Toast.warning('No Data', 'Nothing to export');
    const headers = Object.keys(data[0]);
    const csv = [headers.join(','),
      ...data.map(row => headers.map(h => `"${(row[h] ?? '').toString().replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const a = document.createElement('a');
    a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
    a.download = filename + '.csv';
    a.click();
  },

  /** HTML-escape a value for safe DOM insertion */
  esc: _escHtml,

  /**
   * Escape a value for use inside a SINGLE-quoted JS string within a
   * DOUBLE-quoted HTML attribute, e.g. onclick="foo('${Utils.jsArg(name)}')".
   * HTML-escaping alone does NOT protect this context (the browser HTML-decodes
   * the attribute before the JS runs), so we backslash-escape JS metachars and
   * neutralise the attribute/tag delimiters.
   */
  jsArg(s) {
    return String(s ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/[\r\n]/g, ' ');
  },

  /** Format bytes to human-readable string */
  formatBytes(bytes, dp = 1) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024, sizes = ['B','KB','MB','GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(dp)} ${sizes[i]}`;
  },

  /**
   * Format a Date object as YYYY-MM-DD using LOCAL time.
   * Unlike toISOString() this never shifts the date for UTC+ users.
   */
  localDateStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  /**
   * Returns true if dateStr ('YYYY-MM-DD') is a working day.
   * @param {string} dateStr
   * @param {Array}  holidays  [{date:'YYYY-MM-DD', is_recurring:0|1}, ...]
   */
  isWorkingDay(dateStr, holidays = []) {
    const d   = new Date(dateStr + 'T00:00:00');
    const dow = d.getDay();
    if (dow === 0 || dow === 6) return false;
    const md = dateStr.slice(5); // 'MM-DD'
    for (const h of holidays) {
      if (h.is_recurring && h.date.slice(5) === md) return false;
      if (!h.is_recurring && h.date === dateStr)    return false;
    }
    return true;
  },

  /**
   * Walk forward from startStr counting numDays working days.
   * Returns the end Date (local midnight) or null if the window is exhausted.
   * @param {string} startStr
   * @param {number} numDays
   * @param {Array}  holidays
   */
  calcWorkingEndDate(startStr, numDays, holidays = []) {
    const holidayDates = new Set();
    const recurringMD  = new Set();
    for (const h of holidays) {
      if (h.is_recurring) recurringMD.add(h.date.slice(5));
      else                holidayDates.add(h.date);
    }
    const d = new Date(startStr + 'T00:00:00');
    let counted = 0;
    for (let i = 0; i < numDays * 4 + 60; i++) {
      const dow     = d.getDay();
      const dateStr = Utils.localDateStr(d); // local date — no UTC shift
      const md      = dateStr.slice(5);
      if (dow !== 0 && dow !== 6 && !holidayDates.has(dateStr) && !recurringMD.has(md)) {
        counted++;
        if (counted === numDays) return new Date(d);
      }
      d.setDate(d.getDate() + 1);
    }
    return null;
  },

  /**
   * Count the working days (weekends + holidays excluded) in the inclusive
   * range [startStr, endStr]. Returns 0 if the range is invalid.
   * @param {string} startStr 'YYYY-MM-DD'
   * @param {string} endStr   'YYYY-MM-DD'
   * @param {Array}  holidays [{date, is_recurring}, ...]
   */
  calcWorkingDays(startStr, endStr, holidays = []) {
    if (!startStr || !endStr) return 0;
    const start = new Date(startStr + 'T00:00:00');
    const end   = new Date(endStr   + 'T00:00:00');
    if (end < start) return 0;
    const holidayDates = new Set();
    const recurringMD  = new Set();
    for (const h of holidays) {
      if (h.is_recurring) recurringMD.add(h.date.slice(5));
      else                holidayDates.add(h.date);
    }
    let counted = 0;
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const dow     = d.getDay();
      const dateStr = Utils.localDateStr(d);
      const md      = dateStr.slice(5);
      if (dow !== 0 && dow !== 6 && !holidayDates.has(dateStr) && !recurringMD.has(md)) counted++;
    }
    return counted;
  },
};


/* ============================================================
   Lucide Icon Helpers
   lucide loads async — never call createIcons() directly.
   Always use safeIcons() so a timing race doesn't crash the app.
============================================================ */

/**
 * Initialize lucide icons if the library is loaded.
 * Silent no-op when called before lucide is ready.
 */
function safeIcons() {
  if (typeof lucide !== 'undefined') {
    try { lucide.createIcons(); } catch (_) {}
  }
}

/**
 * Returns a Promise that resolves once lucide is available,
 * with a 4-second hard timeout so the app always boots.
 */
function waitForLucide() {
  return new Promise(resolve => {
    if (typeof lucide !== 'undefined') return resolve();
    const interval = setInterval(() => {
      if (typeof lucide !== 'undefined') {
        clearInterval(interval);
        resolve();
      }
    }, 30);
    // Hard fallback — proceed even if lucide never loads
    setTimeout(() => { clearInterval(interval); resolve(); }, 4000);
  });
}


/* ============================================================
   CameraCapture — Reusable webcam photo capture utility
   Used by Employee Portal (check-in) and HR (face registration)
============================================================ */
const CameraCapture = (() => {
  let _stream = null;

  /** Stop all tracks on the current stream */
  function _stop() {
    if (_stream) {
      _stream.getTracks().forEach(t => t.stop());
      _stream = null;
    }
  }

  /** Grab a JPEG base64 snapshot from a <video> element */
  function _snapshot(video) {
    const canvas = document.createElement('canvas');
    canvas.width  = video.videoWidth  || 640;
    canvas.height = video.videoHeight || 480;
    canvas.getContext('2d').drawImage(video, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  /**
   * Open a camera modal and return a Promise that resolves with:
   *   { photo: base64String }   — on successful capture
   *   null                      — if the user cancelled or camera failed
   *
   * @param {string} title      - Modal heading
   * @param {string} subtitle   - Instruction text shown under heading
   */
  function open(title = 'Face Capture', subtitle = 'Position your face in the frame, then press Capture.') {
    return new Promise(async (resolve) => {

      // ── Build modal HTML ──────────────────────────────────────
      const overlay = document.createElement('div');
      overlay.id = 'camera-overlay';
      overlay.style.cssText = `
        position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:9999;
        display:flex;align-items:center;justify-content:center;padding:16px;`;

      overlay.innerHTML = `
        <div style="background:var(--surface,#fff);border-radius:16px;width:100%;max-width:440px;
                    box-shadow:0 24px 60px rgba(0,0,0,.4);overflow:hidden;">
          <!-- Header -->
          <div style="padding:16px 20px;border-bottom:1px solid var(--border,#e5e7eb);
                      display:flex;align-items:center;justify-content:space-between;">
            <div>
              <div style="font-weight:700;font-size:1rem">${title}</div>
              <div style="font-size:0.8rem;color:var(--text-muted,#6b7280);margin-top:2px">${subtitle}</div>
            </div>
            <button id="cam-close-btn" style="background:none;border:none;cursor:pointer;
              font-size:1.4rem;line-height:1;color:var(--text-muted,#6b7280);padding:4px">✕</button>
          </div>

          <!-- Video area -->
          <div style="position:relative;background:#000;aspect-ratio:4/3;overflow:hidden;">
            <video id="cam-video" autoplay playsinline muted
              style="width:100%;height:100%;object-fit:cover;transform:scaleX(-1)"></video>

            <!-- face guide oval -->
            <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none">
              <div style="width:180px;height:220px;border:3px solid rgba(255,255,255,0.7);
                          border-radius:50%;box-shadow:0 0 0 9999px rgba(0,0,0,0.35)"></div>
            </div>

            <!-- Status banner -->
            <div id="cam-status" style="position:absolute;bottom:0;left:0;right:0;
              background:rgba(0,0,0,0.55);color:#fff;text-align:center;
              font-size:0.82rem;padding:8px;letter-spacing:0.02em">
              Starting camera…
            </div>
          </div>

          <!-- Preview (shown after capture) -->
          <div id="cam-preview-wrap" style="display:none;position:relative">
            <img id="cam-preview" style="width:100%;display:block;transform:scaleX(-1)">
            <div style="position:absolute;inset:0;background:rgba(0,0,0,0.15)"></div>
            <div style="position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);
              background:rgba(0,200,100,0.9);border-radius:50%;width:56px;height:56px;
              display:flex;align-items:center;justify-content:center;font-size:1.8rem">✓</div>
          </div>

          <!-- Footer buttons -->
          <div style="padding:14px 16px;display:flex;gap:10px;border-top:1px solid var(--border,#e5e7eb)">
            <button id="cam-retake-btn" class="btn btn-secondary" style="flex:1;display:none">
              Retake
            </button>
            <button id="cam-capture-btn" class="btn btn-primary" style="flex:1">
              📸 Capture
            </button>
            <button id="cam-use-btn" class="btn btn-primary" style="flex:1;display:none;background:var(--success,#22c55e)">
              ✓ Use Photo
            </button>
          </div>
        </div>`;

      document.body.appendChild(overlay);

      const video       = overlay.querySelector('#cam-video');
      const videoWrap   = video.parentElement;          // the aspect-ratio:4/3 container
      const status      = overlay.querySelector('#cam-status');
      const captureBtn  = overlay.querySelector('#cam-capture-btn');
      const retakeBtn   = overlay.querySelector('#cam-retake-btn');
      const useBtn      = overlay.querySelector('#cam-use-btn');
      const closeBtn    = overlay.querySelector('#cam-close-btn');
      const previewWrap = overlay.querySelector('#cam-preview-wrap');
      const preview     = overlay.querySelector('#cam-preview');

      let capturedPhoto = null;

      function _cleanup(result) {
        _stop();
        overlay.remove();
        resolve(result);
      }

      // ── Start camera ─────────────────────────────────────────
      try {
        _stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        video.srcObject = _stream;
        await video.play();
        status.textContent = 'Camera ready — align your face with the oval';
        status.style.background = 'rgba(0,0,0,0.45)';
      } catch (err) {
        status.textContent = '⚠ Camera access denied. Please allow camera and retry.';
        status.style.background = 'rgba(200,0,0,0.7)';
        captureBtn.disabled = true;
      }

      // ── Capture ───────────────────────────────────────────────
      captureBtn.addEventListener('click', () => {
        if (!_stream) return;
        capturedPhoto = _snapshot(video);
        // Hide the entire video container (not just the <video>) so the
        // aspect-ratio box disappears and the preview takes its place.
        preview.src = capturedPhoto;
        videoWrap.style.display     = 'none';
        previewWrap.style.display   = 'block';
        captureBtn.style.display    = 'none';
        retakeBtn.style.display     = '';
        useBtn.style.display        = '';
        status.textContent = 'Photo captured — use it or retake';
      });

      // ── Retake ────────────────────────────────────────────────
      retakeBtn.addEventListener('click', () => {
        capturedPhoto = null;
        videoWrap.style.display     = '';   // restore video container
        previewWrap.style.display   = 'none';
        captureBtn.style.display    = '';
        retakeBtn.style.display     = 'none';
        useBtn.style.display        = 'none';
        status.textContent = 'Camera ready — align your face with the oval';
      });

      // ── Use photo ─────────────────────────────────────────────
      useBtn.addEventListener('click', () => {
        _cleanup({ photo: capturedPhoto });
      });

      // ── Close / cancel ────────────────────────────────────────
      closeBtn.addEventListener('click', () => _cleanup(null));
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) _cleanup(null);
      });
    });
  }

  return { open };
})();
