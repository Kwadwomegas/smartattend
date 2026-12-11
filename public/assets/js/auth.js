/* ============================================================
   SmartAttend — Auth Module
============================================================ */

const AuthModule = (() => {

  function getUser() {
    try {
      const raw = _safeStore('get', 'sa_user');
      return JSON.parse(raw || 'null');
    } catch { return null; }
  }

  function setUser(user) {
    _safeStore('set', 'sa_user', JSON.stringify(user));
  }

  // Same storage-with-fallback logic as API._store (auth.js loads independently)
  function _safeStore(op, key, val) {
    const mem = (_safeStore._mem = _safeStore._mem || {});
    if (op === 'get') {
      try { const v = localStorage.getItem(key);  if (v !== null) return v; } catch(_) {}
      try { const v = sessionStorage.getItem(key); if (v !== null) return v; } catch(_) {}
      return mem[key] ?? null;
    }
    if (op === 'set') {
      try { localStorage.setItem(key, val); return; } catch(_) {}
      try { sessionStorage.setItem(key, val); return; } catch(_) {}
      mem[key] = val;
    }
  }

  function isLoggedIn() {
    return !!(API.getToken() && getUser());
  }

  // ── Login ───────────────────────────────────────────────────────────────

  async function handleLogin(event) {
    event.preventDefault();
    const email    = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    const btn      = document.getElementById('login-btn');
    const spinner  = document.getElementById('login-spinner');
    const btnText  = document.getElementById('login-btn-text');

    btn.disabled = true;
    spinner.classList.remove('hidden');
    btnText.textContent = 'Signing in…';

    try {
      const data = await API.post('/auth/login', { email, password });
      if (data?.success) {
        API.setTokens(data.data.access_token, data.data.refresh_token);
        setUser(data.data.user);
        // Fresh baseline for the idle-timeout tracker — avoids inheriting a
        // stale timestamp left over from a previous session on this browser.
        _safeStore('set', 'sa_last_activity', String(Date.now()));

        if (data.data.user.must_reset_password) {
          // First login — force password reset before entering the app
          showPasswordReset();
        } else {
          Toast.success('Welcome back!', `Logged in as ${data.data.user.email}`);
          showApp();
        }
      }
    } finally {
      btn.disabled = false;
      spinner.classList.add('hidden');
      btnText.textContent = 'Sign In';
    }
  }

  // ── Forced password reset (first login) ────────────────────────────────

  async function handlePasswordReset(event) {
    event.preventDefault();
    const currentPwd = document.getElementById('reset-current-pwd').value;
    const newPwd     = document.getElementById('reset-new-pwd').value;
    const confirmPwd = document.getElementById('reset-confirm-pwd').value;

    if (newPwd !== confirmPwd) {
      Toast.error('Mismatch', 'New passwords do not match. Please try again.');
      return;
    }
    if (newPwd.length < 8) {
      Toast.error('Too short', 'Password must be at least 8 characters.');
      return;
    }
    // Discourage reusing the temporary password
    if (newPwd === currentPwd) {
      Toast.error('Invalid', 'Your new password must be different from the temporary password.');
      return;
    }

    const btn     = document.getElementById('reset-btn');
    const spinner = document.getElementById('reset-spinner');
    const btnText = document.getElementById('reset-btn-text');

    btn.disabled = true;
    spinner.classList.remove('hidden');
    btnText.textContent = 'Saving…';

    try {
      const data = await API.post('/auth/change-password', {
        current_password: currentPwd,
        new_password:     newPwd,
      });

      if (data?.success) {
        // Clear the forced-reset flag in localStorage
        const user = getUser();
        if (user) { user.must_reset_password = false; setUser(user); }

        Toast.success('Password set!', 'Your password has been updated. Welcome to SmartAttend.');
        showApp();
      }
    } finally {
      btn.disabled = false;
      spinner.classList.add('hidden');
      btnText.textContent = 'Set Password & Continue';
    }
  }

  // ── Forgot Password ────────────────────────────────────────────────────

  async function handleForgotPassword(event) {
    event.preventDefault();
    const email  = document.getElementById('forgot-email').value.trim();
    const btn    = document.getElementById('forgot-btn');
    const spinner = document.getElementById('forgot-spinner');
    const btnText = document.getElementById('forgot-btn-text');

    btn.disabled = true;
    spinner.classList.remove('hidden');
    btnText.textContent = 'Sending…';

    try {
      await API.post('/auth/forgot-password', { email });
      // Show success step regardless of whether email exists (prevents enumeration)
      document.getElementById('forgot-step-email').style.display = 'none';
      document.getElementById('forgot-step-done').style.display  = 'block';
      document.getElementById('forgot-sent-to').textContent      = email;
      safeIcons();
    } catch (err) {
      Toast.error('Error', err?.message || 'Something went wrong. Please try again.');
      btn.disabled = false;
      spinner.classList.add('hidden');
      btnText.textContent = 'Send Reset Link';
    }
  }

  function showForgotPassword() {
    _hideAllAuthPages();
    document.getElementById('page-forgot-password').style.display = 'flex';
    // Reset the form back to step 1 each time it's opened
    document.getElementById('forgot-step-email').style.display = 'block';
    document.getElementById('forgot-step-done').style.display  = 'none';
    document.getElementById('forgot-email').value = '';
    const btn = document.getElementById('forgot-btn');
    if (btn) btn.disabled = false;
    const spinner = document.getElementById('forgot-spinner');
    if (spinner) spinner.classList.add('hidden');
    const btnText = document.getElementById('forgot-btn-text');
    if (btnText) btnText.textContent = 'Send Reset Link';
    setTimeout(() => safeIcons(), 50);
  }

  // ── Logout ─────────────────────────────────────────────────────────────

  async function logout() {
    // Stop this person's presence alerts on this browser (shared phones).
    // Not done on idle time-out: staff stay signed up for alerts during a shift.
    if (typeof PushAlerts !== 'undefined') await PushAlerts.forget();
    try {
      await API.post('/auth/logout', {
        refresh_token: _safeStore('get', 'sa_refresh_token'),
      });
    } catch (_) {}
    API.clearTokens();
    showLogin();
    Toast.info('Signed out', 'You have been logged out');
  }

  // ── Idle-timeout forced logout ──────────────────────────────────────────
  // Called by idle-timeout.js from the tab that actually detected 15 minutes
  // of inactivity. Revokes the session server-side (best-effort — the server
  // also enforces this independently via AuthMiddleware/refresh), clears all
  // client-side auth state, broadcasts to any other open tabs of this browser
  // so they drop to the login screen too, and explains why to the user.
  async function logoutDueToInactivity() {
    const refreshToken = _safeStore('get', 'sa_refresh_token');
    try {
      await API.post('/auth/logout', { refresh_token: refreshToken });
    } catch (_) { /* best-effort — client-side clearing happens regardless */ }
    API.clearTokens();
    _safeStore('set', 'sa_last_activity', String(Date.now()));
    // Broadcasting via localStorage fires the 'storage' event in every OTHER
    // open tab of this browser (same origin) — same-tab writes never fire it.
    _safeStore('set', 'sa_force_logout', String(Date.now()));
    showLogin();
    Toast.warning('Session Expired', 'You were logged out due to 15 minutes of inactivity.');
  }

  // Runs in tabs OTHER than the one that detected the timeout — the
  // detecting tab already revoked the session server-side, so this only
  // needs to mirror the client-side cleanup and UI transition.
  function applyRemoteLogout(reason) {
    API.clearTokens();
    showLogin();
    if (reason === 'inactivity') {
      Toast.warning('Session Expired', 'You were logged out due to 15 minutes of inactivity.');
    }
  }

  // ── Organisation Registration ───────────────────────────────────────────

  async function handleRegister(event) {
    event.preventDefault();
    const orgName   = document.getElementById('reg-org-name').value.trim();
    const firstName = document.getElementById('reg-first-name').value.trim();
    const lastName  = document.getElementById('reg-last-name').value.trim();
    const email     = document.getElementById('reg-email').value.trim();
    const password  = document.getElementById('reg-password').value;
    const country   = document.getElementById('reg-country').value;
    const timezone  = document.getElementById('reg-timezone').value;

    if (password.length < 8) {
      Toast.error('Weak password', 'Password must be at least 8 characters.');
      return;
    }

    const btn     = document.getElementById('register-btn');
    const spinner = document.getElementById('register-spinner');
    const btnText = document.getElementById('register-btn-text');

    btn.disabled = true;
    spinner.classList.remove('hidden');
    btnText.textContent = 'Creating…';

    try {
      const data = await API.post('/auth/register', {
        org_name: orgName, first_name: firstName, last_name: lastName,
        email, password, country, timezone,
      });

      if (data?.success) {
        API.setTokens(data.data.access_token, data.data.refresh_token);
        setUser(data.data.user);
        _safeStore('set', 'sa_last_activity', String(Date.now()));
        Toast.success('Welcome to SmartAttend!', `Organisation "${orgName}" created successfully.`);
        showApp();
      }
    } finally {
      btn.disabled = false;
      spinner.classList.add('hidden');
      btnText.textContent = 'Create Organisation';
    }
  }

  function showRegister() {
    _hideAllAuthPages();
    document.getElementById('auth-root').style.display      = 'block';
    document.getElementById('app-root').style.display       = 'none';
    document.getElementById('employee-root').style.display  = 'none';
    document.getElementById('page-register').style.display  = 'flex';
    setTimeout(() => safeIcons(), 50);
  }

  // ── Navigation helpers ──────────────────────────────────────────────────

  function _hideAllAuthPages() {
    ['page-login', 'page-register', 'page-reset-password', 'page-forgot-password'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  }

  function showLogin() {
    _hideAllAuthPages();
    document.getElementById('auth-root').style.display           = 'block';
    document.getElementById('app-root').style.display            = 'none';
    document.getElementById('employee-root').style.display       = 'none';
    const saRoot = document.getElementById('super-admin-root');
    if (saRoot) saRoot.style.display = 'none';
    document.getElementById('page-login').style.display          = 'flex';
    setTimeout(() => safeIcons(), 50);
  }

  function showPasswordReset() {
    _hideAllAuthPages();
    document.getElementById('auth-root').style.display      = 'block';
    document.getElementById('app-root').style.display       = 'none';
    document.getElementById('employee-root').style.display  = 'none';
    document.getElementById('page-reset-password').style.display = 'flex';
    setTimeout(() => safeIcons(), 50);
  }

  function showApp() {
    document.getElementById('auth-root').style.display = 'none';

    const user = getUser();

    // Guard: if the flag is still set (e.g. page refresh), re-show reset screen
    if (user?.must_reset_password) {
      showPasswordReset();
      return;
    }

    if (user?.role === 'super_admin') {
      // ── Super Admin platform panel ──
      document.getElementById('app-root').style.display          = 'none';
      document.getElementById('employee-root').style.display     = 'none';
      document.getElementById('super-admin-root').style.display  = 'block';
      const emailEl = document.getElementById('sa-user-email');
      if (emailEl) emailEl.textContent = user.email;
      SuperAdmin.init(user);
    } else if (user?.role === 'employee') {
      // ── Employee portal (self-service clock-in interface) ──
      document.getElementById('app-root').style.display          = 'none';
      document.getElementById('super-admin-root').style.display  = 'none';
      document.getElementById('employee-root').style.display     = 'block';
      EmployeePortal.init(user);
    } else {
      // ── Admin / HR / Supervisor dashboard ──
      document.getElementById('employee-root').style.display     = 'none';
      document.getElementById('super-admin-root').style.display  = 'none';
      document.getElementById('app-root').style.display          = 'flex';
      App.init();
    }
  }

  // ── Toggle password visibility helpers ─────────────────────────────────

  function togglePassword() {
    const input = document.getElementById('login-password');
    const icon  = document.getElementById('pwd-eye');
    if (input.type === 'password') {
      input.type = 'text';
      icon.setAttribute('data-lucide', 'eye-off');
    } else {
      input.type = 'password';
      icon.setAttribute('data-lucide', 'eye');
    }
    safeIcons();
  }

  function toggleResetPassword(inputId, iconId) {
    const input = document.getElementById(inputId);
    const icon  = document.getElementById(iconId);
    if (!input || !icon) return;
    if (input.type === 'password') {
      input.type = 'text';
      icon.setAttribute('data-lucide', 'eye-off');
    } else {
      input.type = 'password';
      icon.setAttribute('data-lucide', 'eye');
    }
    safeIcons();
  }

  // ── Boot ────────────────────────────────────────────────────────────────

  async function boot() {
    if (!isLoggedIn()) {
      showLogin();
      return;
    }

    // Verify the stored token is still valid — don't show the dashboard
    // with a stale/expired session that will just 401 on every API call.
    try {
      const res = await API.get('/auth/me');
      if (res?.success) {
        // Token is valid — update the cached user data (in case profile changed)
        setUser({ ...res.data.user, employee: res.data.employee });
        showApp();
      } else {
        // Token expired or invalid — clear and show login
        API.clearTokens();
        _safeStore('set', 'sa_user', null);
        showLogin();
      }
    } catch (_) {
      // Network error or server down — clear stale session, show login
      API.clearTokens();
      _safeStore('set', 'sa_user', null);
      showLogin();
    }
  }

  return {
    handleLogin,
    handleRegister,
    handlePasswordReset,
    handleForgotPassword,
    logout,
    logoutDueToInactivity,
    applyRemoteLogout,
    showLogin,
    showRegister,
    showPasswordReset,
    showForgotPassword,
    showApp,
    getUser,
    isLoggedIn,
    togglePassword,
    toggleResetPassword,
    boot,
  };
})();

// Boot when DOM is ready AND lucide has loaded (it's async — wait for it)
document.addEventListener('DOMContentLoaded', async () => {
  await waitForLucide();
  AuthModule.boot();
});
