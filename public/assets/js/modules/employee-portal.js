/* ============================================================
   SmartAttend — Employee Portal
   Full responsive web interface for role = employee.
   Mirrors the admin shell (sidebar + header + page-content)
   but exposes only employee-relevant sections.
============================================================ */

const EmployeePortal = (() => {

  /* ── state ─────────────────────────────────────────────── */
  let _user        = null;   // JWT user object from localStorage
  let _employee    = null;   // employee profile row from API
  let _todayLog    = null;   // today's attendance record or null
  let _onLeaveToday = null;  // approved leave covering today, or null (blocks clocking)
  let _page        = 'dashboard';
  let _holidays    = [];     // org holidays for working-day calculation
  let _holidayYear = 0;      // year the holiday cache was populated for
  let _clockTimer  = null;   // live clock interval on dashboard
  let _leaveMap    = {};     // leave rows keyed by id (for Revise flow)
  let _teamPending = [];     // subordinates' pending_supervisor leave requests

  /* ================================================================
     PUBLIC ENTRY POINT
  ================================================================ */
  function init(user) {
    _user = user;
    _renderShell();
    _boot();
  }

  /* ================================================================
     SHELL  —  admin-mirror layout injected into #employee-root
  ================================================================ */
  function _renderShell() {
    const root = document.getElementById('employee-root');
    root.style.cssText = 'display:block;height:100vh;overflow:hidden';

    root.innerHTML = `
      <div class="app-layout" id="ep-layout">

        <!-- ══ SIDEBAR ══ -->
        <aside class="sidebar" id="ep-sidebar">
          <div class="sidebar-logo">
            <div class="sidebar-logo-icon">
              <svg width="20" height="20" viewBox="0 0 32 32" fill="none">
                <path d="M16 4L28 10V22L16 28L4 22V10L16 4Z" fill="rgba(255,255,255,0.9)"/>
              </svg>
            </div>
            <div class="sidebar-logo-text">
              <div class="app-name">SmartAttend</div>
              <div class="app-tagline">Employee Portal</div>
            </div>
          </div>

          <nav class="sidebar-nav">
            <div class="nav-section-label">My Workspace</div>

            <button class="nav-item active" data-ep-page="dashboard">
              <span class="nav-icon"><i data-lucide="layout-dashboard" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Dashboard</span>
            </button>

            <button class="nav-item" data-ep-page="attendance">
              <span class="nav-icon"><i data-lucide="clock" style="width:18px;height:18px"></i></span>
              <span class="nav-label">My Attendance</span>
            </button>

            <button class="nav-item" data-ep-page="leaves">
              <span class="nav-icon"><i data-lucide="calendar-off" style="width:18px;height:18px"></i></span>
              <span class="nav-label">My Leaves</span>
              <span class="nav-badge" id="ep-leave-badge" style="display:none">0</span>
            </button>

            <button class="nav-item" data-ep-page="corrections">
              <span class="nav-icon"><i data-lucide="file-edit" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Corrections</span>
              <span class="nav-badge" id="ep-corr-badge" style="display:none">0</span>
            </button>

            <button class="nav-item" data-ep-page="field">
              <span class="nav-icon"><i data-lucide="map-pin" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Field Work</span>
            </button>

            <button class="nav-item" data-ep-page="early-checkout">
              <span class="nav-icon"><i data-lucide="log-out" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Early Clock-Out</span>
            </button>

            <button class="nav-item" data-ep-page="team-approvals" id="ep-team-nav" style="display:none">
              <span class="nav-icon"><i data-lucide="users" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Team Approvals</span>
              <span class="nav-badge" id="ep-team-badge" style="display:none">0</span>
            </button>

            <div class="nav-section-label" style="margin-top:8px">Updates</div>

            <button class="nav-item" data-ep-page="announcements">
              <span class="nav-icon"><i data-lucide="megaphone" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Announcements</span>
              <span class="nav-badge" id="ep-ann-badge" style="display:none">0</span>
            </button>

            <button class="nav-item" data-ep-page="payslips">
              <span class="nav-icon"><i data-lucide="file-text" style="width:18px;height:18px"></i></span>
              <span class="nav-label">Payslips</span>
            </button>

            <div class="nav-section-label" style="margin-top:8px">Account</div>

            <button class="nav-item" data-ep-page="profile">
              <span class="nav-icon"><i data-lucide="user-circle" style="width:18px;height:18px"></i></span>
              <span class="nav-label">My Profile</span>
            </button>
          </nav>

        </aside>

        <!-- Mobile sidebar overlay -->
        <div id="ep-overlay" class="hidden" onclick="EmployeePortal.closeMobileSidebar()"
          style="position:fixed;inset:0;background:rgba(0,0,0,0.4);z-index:99"></div>

        <!-- ══ MAIN CONTENT ══ -->
        <div class="main-content" id="ep-main">

          <!-- Header -->
          <header class="header">
            <button class="header-icon-btn header-collapse-btn" id="ep-collapse-btn" onclick="EmployeePortal.toggleSidebar()" title="Collapse menu" aria-label="Toggle menu">
              <i data-lucide="menu" id="ep-collapse-icon" style="width:20px;height:20px"></i>
            </button>
            <button class="header-icon-btn" id="ep-mobile-menu-btn"
              onclick="EmployeePortal.openMobileSidebar()" style="display:none">
              <i data-lucide="menu" style="width:18px;height:18px"></i>
            </button>

            <div class="header-breadcrumb" id="ep-breadcrumb">
              <i data-lucide="home" style="width:14px;height:14px"></i>
              <span class="breadcrumb-sep">/</span>
              <span class="current" id="ep-page-title">Dashboard</span>
            </div>

            <div class="header-actions">
              <div class="header-date" id="ep-header-date"></div>

              <button class="header-icon-btn" onclick="EmployeePortal.showNotifications()">
                <i data-lucide="bell" style="width:18px;height:18px"></i>
                <span class="badge" id="ep-notif-badge" style="display:none">0</span>
              </button>

              <div class="dropdown">
                <div class="header-user" onclick="EmployeePortal.toggleUserMenu()">
                  <div class="header-user-avatar" id="ep-user-avatar">--</div>
                  <div class="header-user-info">
                    <div class="user-name" id="ep-user-name">Employee</div>
                    <div class="user-role" id="ep-user-role">Staff</div>
                  </div>
                  <i data-lucide="chevron-down" style="width:14px;height:14px;color:var(--text-muted)"></i>
                </div>
                <div class="dropdown-menu" id="ep-user-menu">
                  <div class="dropdown-item" onclick="EmployeePortal.navigate('profile')">
                    <i data-lucide="user-circle" style="width:16px;height:16px"></i> My Profile
                  </div>
                  <div class="dropdown-divider"></div>
                  <div class="dropdown-item danger" onclick="AuthModule.logout()">
                    <i data-lucide="log-out" style="width:16px;height:16px"></i> Sign Out
                  </div>
                </div>
              </div>
            </div>
          </header>

          <!-- Page content -->
          <main class="page-content" id="ep-content">
            <div style="display:flex;align-items:center;justify-content:center;height:240px">
              <div class="spinner"></div>
            </div>
          </main>
        </div>
      </div>`;

    /* nav click handlers */
    root.querySelectorAll('.nav-item[data-ep-page]').forEach(btn =>
      btn.addEventListener('click', () => navigate(btn.dataset.epPage))
    );

    /* header date ticker */
    _tickDate();
    setInterval(_tickDate, 60000);

    /* responsive mobile button */
    _checkMobile();
    window.addEventListener('resize', _checkMobile);

    /* close user dropdown on outside click */
    document.addEventListener('click', e => {
      if (!e.target.closest('#ep-user-menu') && !e.target.closest('.header-user')) {
        document.getElementById('ep-user-menu')?.classList.remove('show');
      }
    });

    safeIcons();
  }

  /* ── helpers ──────────────────────────────────────────────── */
  function _tickDate() {
    const el = document.getElementById('ep-header-date');
    if (el) el.textContent = new Date().toLocaleDateString('en-NG', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    });
  }

  function _checkMobile() {
    const btn = document.getElementById('ep-mobile-menu-btn');
    if (btn) btn.style.display = window.innerWidth < 768 ? '' : 'none';
  }

  /* ── sidebar controls ─────────────────────────────────────── */
  function toggleSidebar() {
    const sidebar   = document.getElementById('ep-sidebar');
    const main      = document.getElementById('ep-main');
    const icon      = document.getElementById('ep-collapse-icon');
    if (!sidebar) return;
    const collapsed = sidebar.classList.toggle('collapsed');
    main?.classList.toggle('sidebar-collapsed', collapsed);
    icon?.setAttribute('data-lucide', collapsed ? 'menu' : 'menu');
    safeIcons();
  }

  function openMobileSidebar() {
    document.getElementById('ep-sidebar')?.classList.add('mobile-open');
    document.getElementById('ep-overlay')?.classList.remove('hidden');
  }

  function closeMobileSidebar() {
    document.getElementById('ep-sidebar')?.classList.remove('mobile-open');
    document.getElementById('ep-overlay')?.classList.add('hidden');
  }

  function toggleUserMenu() {
    document.getElementById('ep-user-menu')?.classList.toggle('show');
  }

  /* ================================================================
     BOOT — load profile then render
  ================================================================ */
  async function _boot() {
    // Pre-warm face recognition models in the background so clock-in is instant
    (window.requestIdleCallback || (cb => setTimeout(cb, 800)))(
      () => FaceRecognition.loadModels()
    );
    await _loadEmployee();
    await _loadTodayLog();
    // Support ?action= deep-links from PWA shortcuts
    const pwaAction = new URLSearchParams(window.location.search).get('action');
    const epPages   = ['dashboard', 'attendance', 'leaves', 'corrections', 'profile'];
    navigate(epPages.includes(pwaAction) ? pwaAction : 'dashboard');
    _loadNotifBadge();
    _loadTeamQueue();
    _loadAnnouncementBadge();
    _startPresenceMonitor();   // mid-shift presence checks + geofence pings
    PushAlerts.sync();         // keep this browser's alert subscription current
  }

  /* Detect whether this employee supervises a team; reveal Team Approvals. */
  async function _loadTeamQueue() {
    const res = await API.get('/leaves/team-queue').catch(() => null);
    if (!res?.success) return;
    _teamPending = Array.isArray(res.data?.pending) ? res.data.pending : [];
    const nav   = document.getElementById('ep-team-nav');
    const badge = document.getElementById('ep-team-badge');
    if (res.data?.is_supervisor) {
      if (nav) nav.style.display = '';
      if (badge) {
        const n = res.data.pending_count || 0;
        badge.textContent = n;
        badge.style.display = n > 0 ? '' : 'none';
      }
    } else if (nav) {
      nav.style.display = 'none';
    }
  }

  async function _loadEmployee() {
    const res = await API.get('/auth/me');
    if (res?.success) {
      _employee = res.data.employee || null;
      _updateHeaderUser();
    }
  }

  function _updateHeaderUser() {
    const emp  = _employee;
    const name = emp
      ? `${emp.first_name || ''} ${emp.last_name || ''}`.trim()
      : (_user?.email || 'Employee');
    const initials  = Utils.getInitials(name);
    const jobTitle  = emp?.position || emp?.job_title || (_user?.role?.replace(/_/g,' ') || 'Employee');
    const firstName = name.split(' ')[0];

    const avatarEl = document.getElementById('ep-user-avatar');
    if (avatarEl) {
      if (emp?.photo) {
        avatarEl.outerHTML = `<img id="ep-user-avatar" src="/Attendance/${emp.photo}"
          style="width:32px;height:32px;border-radius:50%;object-fit:cover"
          onerror="this.outerHTML='<div class=header-user-avatar id=ep-user-avatar>${initials}</div>'">`;
      } else {
        avatarEl.textContent = initials;
      }
    }
    const nameEl = document.getElementById('ep-user-name');
    const roleEl = document.getElementById('ep-user-role');
    if (nameEl) nameEl.textContent = firstName;
    if (roleEl) roleEl.textContent = jobTitle;
  }

  let _yesterdayLog = null;

  // Org break window for the button label (null = any time). Fetched once;
  // the server enforces it whatever this says.
  let _breakWindow;   // undefined = not loaded yet
  async function _loadBreakWindow() {
    if (_breakWindow !== undefined) return;
    const r = await API.get('/attendance/break/window').catch(() => null);
    _breakWindow = r?.success ? (r.data || null) : null;
  }

  async function _loadTodayLog() {
    if (!_employee?.id) { _todayLog = null; _yesterdayLog = null; return; }
    await _loadBreakWindow();
    const today     = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const [todayRes, yestRes] = await Promise.all([
      API.getWithParams(`/attendance/employee/${_employee.id}`, { from: today, to: today, limit: 1 }),
      API.getWithParams(`/attendance/employee/${_employee.id}`, { from: yesterday, to: yesterday, limit: 1 }),
    ]);
    _todayLog    = todayRes?.success && todayRes.data?.length ? todayRes.data[0] : null;
    _yesterdayLog = yestRes?.success && yestRes.data?.length  ? yestRes.data[0] : null;
    await _loadLeaveToday();
  }

  // Detect an approved leave covering today — used to block & indicate "On Leave".
  async function _loadLeaveToday() {
    _onLeaveToday = null;
    if (!_employee?.id) return;
    const today = new Date().toISOString().slice(0, 10);
    const res = await API.get('/leaves?status=approved&per_page=50').catch(() => null);
    const rows = res?.success ? (res.data || []) : [];
    _onLeaveToday = rows.find(l =>
      String(l.status).toLowerCase() === 'approved' &&
      l.start_date <= today && today <= l.end_date
    ) || null;
  }

  async function _loadNotifBadge() {
    const res   = await API.get('/notifications?unread=1&per_page=1');
    const count = res?.unread_count || 0;
    const badge = document.getElementById('ep-notif-badge');
    if (badge) { badge.textContent = count; badge.style.display = count > 0 ? '' : 'none'; }
  }

  /* ================================================================
     ROUTER
  ================================================================ */
  function navigate(page) {
    _page = page;

    /* active nav highlight */
    document.querySelectorAll('#ep-sidebar .nav-item[data-ep-page]').forEach(btn =>
      btn.classList.toggle('active', btn.dataset.epPage === page)
    );

    /* breadcrumb title */
    const titles = {
      dashboard:   'Dashboard',
      attendance:  'My Attendance',
      leaves:      'My Leaves',
      corrections:    'Attendance Corrections',
      field:          'Field Work',
      'early-checkout': 'Early Clock-Out',
      'team-approvals': 'Team Approvals',
      announcements:  'Announcements',
      payslips:       'Payslips',
      profile:        'My Profile',
    };
    const titleEl = document.getElementById('ep-page-title');
    if (titleEl) titleEl.textContent = titles[page] || page;

    closeMobileSidebar();

    // Stop live clock when leaving dashboard
    if (page !== 'dashboard' && _clockTimer) {
      clearInterval(_clockTimer);
      _clockTimer = null;
    }

    switch (page) {
      case 'dashboard':   _renderDashboard();   break;
      case 'attendance':  _renderAttendance();  break;
      case 'leaves':      _renderLeaves();      break;
      case 'corrections':    _renderCorrections();    break;
      case 'field':          _renderField();          break;
      case 'early-checkout': _renderEarlyCheckout();  break;
      case 'team-approvals': _renderTeamApprovals();  break;
      case 'announcements':  _renderAnnouncements();  break;
      case 'payslips':       _renderPayslips();       break;
      case 'profile':        _renderProfile();        break;
    }
  }

  /* ================================================================
     DASHBOARD PAGE  — redesigned for mobile
  ================================================================ */
  async function _renderDashboard() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    const emp       = _employee;
    const now       = new Date();
    const hour      = now.getHours();
    const firstName = emp
      ? (emp.first_name || 'there')
      : (_user?.email?.split('@')[0] || 'there');
    const greeting  = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
    const dateStr   = now.toLocaleDateString('en-NG', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });

    /* ── hero card & action button ─────────────────────────── */
    let heroVariant = 'idle';
    let heroIcon    = '⏰';
    let heroTitle   = 'Not Yet Clocked In';
    let heroSub     = dateStr;
    let heroBadge   = '';
    let actionBtn   = '';

    if (!emp) {
      heroVariant = 'warn';
      heroIcon    = '⚠️';
      heroTitle   = 'Profile Not Linked';
      heroSub     = 'Contact HR to complete your employee profile';
    } else if (_onLeaveToday) {
      // On approved leave today → no clocking allowed.
      const lt = String(_onLeaveToday.leave_type || 'leave').replace(/_/g, ' ');
      heroVariant = 'leave';
      heroIcon    = '🌴';
      heroTitle   = 'On Leave Today';
      heroSub     = `Approved ${lt} leave · ${_onLeaveToday.start_date} → ${_onLeaveToday.end_date}`;
      heroBadge   = '<span class="ep-hero-badge-ontime" style="background:#3B82F6">On Leave</span>';
      actionBtn   = `
        <button class="ep-action-btn ep-action-done" disabled style="opacity:.85">
          <div class="ep-action-inner">
            <i data-lucide="palmtree" style="width:26px;height:26px"></i>
            <div>
              <div class="ep-action-label">ON LEAVE</div>
              <div class="ep-action-sub">Clock-in is disabled while you're on approved leave</div>
            </div>
          </div>
        </button>`;
    } else if (!_todayLog || !_todayLog.check_in) {
      actionBtn = `
        <button class="ep-action-btn ep-action-in" onclick="EmployeePortal.startCheckIn()">
          <div class="ep-action-pulse"></div>
          <div class="ep-action-inner">
            <i data-lucide="log-in" style="width:26px;height:26px"></i>
            <div>
              <div class="ep-action-label">CLOCK IN</div>
              <div class="ep-action-sub">Tap to start face verification</div>
            </div>
          </div>
        </button>`;
    } else if (_todayLog.check_in && !_todayLog.check_out && _todayLog.break_started_at) {
      // On an (optional) break — the main action is to come back.
      heroVariant   = 'active';
      heroIcon      = '☕';
      heroTitle     = 'On Break';
      heroSub       = `Since ${Utils.formatTime(_todayLog.break_started_at)} · ${_elapsed(_todayLog.break_started_at)}`;
      heroBadge     = '<span class="ep-hero-badge-late">Break</span>';
      actionBtn = `
        <button class="ep-action-btn ep-action-break" onclick="EmployeePortal.endBreak()">
          <div class="ep-action-inner">
            <i data-lucide="coffee" style="width:26px;height:26px"></i>
            <div>
              <div class="ep-action-label">END BREAK</div>
              <div class="ep-action-sub">Tap when you are back at work</div>
            </div>
          </div>
        </button>
        <button class="ep-break-link" onclick="EmployeePortal.startCheckOut()">Clock out instead</button>`;
    } else if (_todayLog.check_in && !_todayLog.check_out) {
      const since   = Utils.formatTime(_todayLog.check_in);
      const elapsed = _elapsed(_todayLog.check_in);
      const brk     = +_todayLog.break_minutes || 0;
      heroVariant   = 'active';
      heroIcon      = '✅';
      heroTitle     = 'Currently Clocked In';
      heroSub       = `Since ${since} · ${elapsed} elapsed${brk ? ` · ${brk} min break` : ''}`;
      heroBadge     = _todayLog.is_late
        ? '<span class="ep-hero-badge-late">Late</span>'
        : '<span class="ep-hero-badge-ontime">On Time</span>';
      // Breaks are optional — a quiet secondary link, never in the way of clocking out.
      actionBtn = `
        <button class="ep-action-btn ep-action-out" onclick="EmployeePortal.startCheckOut()">
          <div class="ep-action-pulse ep-action-pulse-out"></div>
          <div class="ep-action-inner">
            <i data-lucide="log-out" style="width:26px;height:26px"></i>
            <div>
              <div class="ep-action-label">CLOCK OUT</div>
              <div class="ep-action-sub">Tap to end your shift</div>
            </div>
          </div>
        </button>
        <button class="ep-break-link" onclick="EmployeePortal.startBreak()">
          <i data-lucide="coffee" style="width:14px;height:14px"></i> Take a break ${_breakWindow
            ? '(' + Utils.esc(_breakWindow.start) + '–' + Utils.esc(_breakWindow.end) + ')'
            : '(optional)'}</button>`;
    } else {
      const hrs   = parseFloat(_todayLog.work_hours || _todayLog.working_hours || 0).toFixed(1);
      const brkDone = +_todayLog.break_minutes || 0;
      heroVariant = 'done';
      heroIcon    = '🏁';
      heroTitle   = 'Shift Complete';
      heroSub     = `${Utils.formatTime(_todayLog.check_in)} → ${Utils.formatTime(_todayLog.check_out)} · ${hrs}h worked${brkDone ? ` (after ${brkDone} min break)` : ""}`;
      actionBtn   = `
        <button class="ep-action-btn ep-action-done" disabled>
          <div class="ep-action-inner">
            <i data-lucide="check-circle-2" style="width:26px;height:26px"></i>
            <div>
              <div class="ep-action-label">SHIFT COMPLETE</div>
              <div class="ep-action-sub">You've clocked out for today</div>
            </div>
          </div>
        </button>`;
    }

    /* ── shift strip inside hero ────────────────────────────── */
    let shiftStrip = '';
    if (emp) {
      const items = [];
      items.push(`<div class="ep-shift-item">
        <i data-lucide="clock-4" style="width:13px;height:13px"></i>
        <span>${emp.shift_name || 'No shift assigned'}</span>
      </div>`);
      if (emp.start_time && emp.end_time) {
        items.push(`<div class="ep-shift-item">
          <i data-lucide="timer" style="width:13px;height:13px"></i>
          <span>${emp.start_time.slice(0,5)} – ${emp.end_time.slice(0,5)}</span>
        </div>`);
      }
      if (emp.dept_name || emp.department_name) {
        items.push(`<div class="ep-shift-item">
          <i data-lucide="layers" style="width:13px;height:13px"></i>
          <span>${emp.dept_name || emp.department_name}</span>
        </div>`);
      }
      if (emp.branch_name) {
        items.push(`<div class="ep-shift-item">
          <i data-lucide="building-2" style="width:13px;height:13px"></i>
          <span>${emp.branch_name}</span>
        </div>`);
      }
      shiftStrip = `<div class="ep-shift-strip">${items.join('')}</div>`;
    }

    /* ── yesterday incomplete warning ────────────────────── */
    let yesterdayWarning = '';
    if (_yesterdayLog && _yesterdayLog.check_in && !_yesterdayLog.check_out) {
      const yDate = Utils.formatDate(_yesterdayLog.date);
      const yTime = Utils.formatTime(_yesterdayLog.check_in);
      yesterdayWarning = `
        <div style="background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.3);
          border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:16px;display:flex;gap:12px;align-items:center">
          <i data-lucide="alert-triangle" style="width:20px;height:20px;color:#d97706;flex-shrink:0"></i>
          <div style="font-size:0.875rem;line-height:1.5">
            <strong>Missing clock-out yesterday (${yDate})</strong><br>
            You clocked in at ${yTime} but did not clock out.
            <a href="#" onclick="EmployeePortal.navigate('corrections');return false"
              style="color:var(--primary);font-weight:600;margin-left:4px">Submit a correction request &rarr;</a>
          </div>
        </div>`;
    }

    /* ── render shell ─────────────────────────────────────── */
    content.innerHTML = `
      <div class="ep-dash-wrap">

        <!-- Greeting — full width on both desktop and mobile -->
        <div class="ep-greeting">
          <div class="ep-greeting-text">${greeting}, <strong>${firstName}</strong> 👋</div>
          <div class="ep-greeting-date">${dateStr}</div>
        </div>

        ${yesterdayWarning}

        <div id="ep-alerts-card"></div>

        <!-- Two-column on desktop, single column on mobile -->
        <div class="ep-dash-cols">

          <!-- LEFT: hero card + clock action + hints -->
          <div class="ep-dash-left">

            <div class="ep-hero ep-hero-${heroVariant}">
              <div class="ep-hero-top">
                <div class="ep-hero-icon">${heroIcon}</div>
                <div class="ep-hero-info">
                  <div class="ep-hero-title">${heroTitle} ${heroBadge}</div>
                  <div class="ep-hero-sub">${heroSub}</div>
                </div>
                <div class="ep-hero-clock" id="ep-live-clock"></div>
              </div>
              ${shiftStrip}
            </div>

            ${actionBtn}

            ${emp ? `
              <div class="ep-hints">
                <span class="ep-hint"><span>📍</span>&nbsp;GPS recorded</span>
                <span class="ep-hint"><span>📸</span>&nbsp;Face required</span>
                ${emp.is_field_worker ? '<span class="ep-hint" style="color:var(--primary)"><span>🗺️</span>&nbsp;Field Worker — location tracked</span>' : ''}
              </div>` : ''}

          </div>

          <!-- RIGHT: month stats + recent attendance -->
          <div class="ep-dash-right">

            <div class="card" style="overflow:hidden">
              <div class="ep-stats-header">
                <span class="ep-stats-title">This Month</span>
                <span class="ep-stats-month">${now.toLocaleString('default',{month:'long',year:'numeric'})}</span>
              </div>
              <div class="ep-stats-4" id="ep-month-stats">
                <div class="ep-stat ep-stat-green">
                  <div class="ep-stat-n">—</div><div class="ep-stat-l">Present</div>
                </div>
                <div class="ep-stat ep-stat-yellow">
                  <div class="ep-stat-n">—</div><div class="ep-stat-l">Late</div>
                </div>
                <div class="ep-stat ep-stat-red">
                  <div class="ep-stat-n">—</div><div class="ep-stat-l">Absent</div>
                </div>
                <div class="ep-stat ep-stat-blue">
                  <div class="ep-stat-n">—</div><div class="ep-stat-l">Hours</div>
                </div>
              </div>
            </div>

            <div class="card" style="overflow:hidden">
              <div class="ep-recent-header">
                <span class="ep-stats-title">Recent Attendance</span>
                <button class="btn btn-ghost btn-sm"
                  onclick="EmployeePortal.navigate('attendance')">View All →</button>
              </div>
              <div id="ep-recent-list" class="ep-recent-loading">
                <div class="spinner" style="margin:0 auto"></div>
              </div>
            </div>

          </div>

        </div><!-- /ep-dash-cols -->
      </div>`;

    safeIcons();
    _startLiveClock();
    _renderAlertsCard();

    /* ── async: fetch month data ──────────────────────────── */
    if (!_employee?.id) return;

    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');

    const monthRes = await API.getWithParams(`/attendance/employee/${_employee.id}`, {
      from: `${y}-${m}-01`, to: `${y}-${m}-31`, limit: 100,
    }).catch(() => null);

    const logs    = monthRes?.data || [];
    const present = logs.filter(l => ['present','late'].includes(l.status)).length;
    const late    = logs.filter(l => l.status === 'late').length;
    const absent  = logs.filter(l => l.status === 'absent').length;
    const hours   = logs.reduce((s, l) => s + parseFloat(l.work_hours || l.working_hours || 0), 0).toFixed(1);

    const statsEl = document.getElementById('ep-month-stats');
    if (statsEl) statsEl.innerHTML = `
      <div class="ep-stat ep-stat-green">
        <div class="ep-stat-n">${present}</div><div class="ep-stat-l">Present</div>
      </div>
      <div class="ep-stat ep-stat-yellow">
        <div class="ep-stat-n">${late}</div><div class="ep-stat-l">Late</div>
      </div>
      <div class="ep-stat ep-stat-red">
        <div class="ep-stat-n">${absent}</div><div class="ep-stat-l">Absent</div>
      </div>
      <div class="ep-stat ep-stat-blue">
        <div class="ep-stat-n">${hours}</div><div class="ep-stat-l">Hours</div>
      </div>`;

    /* ── recent: last 5 rows from month data (already fetched) ── */
    const recent = [...logs].reverse().slice(0, 5);
    const listEl = document.getElementById('ep-recent-list');
    if (!listEl) return;

    listEl.classList.remove('ep-recent-loading');

    if (!recent.length) {
      listEl.innerHTML = `<div class="ep-recent-empty">No records this month</div>`;
      return;
    }

    const statusStyle = {
      present:  { bg: '#ECFDF5', color: '#065F46', dot: '#10B981' },
      late:     { bg: '#FFFBEB', color: '#92400E', dot: '#F59E0B' },
      absent:   { bg: '#FEF2F2', color: '#991B1B', dot: '#EF4444' },
      on_leave: { bg: '#EFF6FF', color: '#1E40AF', dot: '#3B82F6' },
    };

    listEl.innerHTML = recent.map(r => {
      const d   = new Date((r.date || r.check_in || '').replace(' ', 'T'));
      const sc  = statusStyle[r.status] || { bg:'#F9FAFB', color:'#374151', dot:'#9CA3AF' };
      const lbl = (r.status || '').replace('_', ' ');
      return `
        <div class="ep-recent-row">
          <div class="ep-recent-date-block">
            <div class="ep-recent-day">${d.getDate()}</div>
            <div class="ep-recent-mon">${d.toLocaleString('en', {month:'short'})}</div>
          </div>
          <div class="ep-recent-mid">
            <div class="ep-recent-dow">${d.toLocaleString('en', {weekday:'long'})}</div>
            <div class="ep-recent-times">
              ${r.check_in  ? Utils.formatTime(r.check_in) : '—'}${r.check_out
                ? ' → ' + Utils.formatTime(r.check_out)
                : r.check_in ? ' <span style="opacity:.6">(active)</span>' : ''}
              ${r.work_hours || r.working_hours
                ? ' · ' + parseFloat(r.work_hours || r.working_hours).toFixed(1) + 'h' : ''}
            </div>
          </div>
          <div class="ep-recent-badge"
            style="background:${sc.bg};color:${sc.color}">
            <div style="width:7px;height:7px;border-radius:50%;
              background:${sc.dot};flex-shrink:0"></div>
            ${lbl}
          </div>
        </div>`;
    }).join('');
  }

  /* ── live clock helper ────────────────────────────────────── */
  function _startLiveClock() {
    if (_clockTimer) { clearInterval(_clockTimer); _clockTimer = null; }
    const tick = () => {
      const el = document.getElementById('ep-live-clock');
      if (!el) { clearInterval(_clockTimer); _clockTimer = null; return; }
      el.textContent = new Date().toLocaleTimeString('en-NG', {
        hour: '2-digit', minute: '2-digit', hour12: true,
      });
    };
    tick();
    _clockTimer = setInterval(tick, 1000);
  }

  /* elapsed helper */
  function _elapsed(from) {
    const ms = Date.now() - new Date(from).getTime();
    const h  = Math.floor(ms / 3600000);
    const m  = Math.floor((ms % 3600000) / 60000);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
  }

  /* ================================================================
     ATTENDANCE PAGE
  ================================================================ */
  async function _renderAttendance(page = 1) {
    const content = document.getElementById('ep-content');
    if (!content) return;

    if (!_employee?.id) {
      content.innerHTML = `<div class="page-header"><h1 class="page-title">My Attendance</h1></div>
        <div class="card"><div class="card-body" style="padding:32px;text-align:center;color:var(--text-muted)">
          ⚠️ No employee profile linked. Contact HR.
        </div></div>`;
      return;
    }

    const today = new Date();
    const y     = today.getFullYear();
    const m     = String(today.getMonth() + 1).padStart(2, '0');

    /* inject shell only once */
    if (!content.querySelector('#ep-att-body')) {
      const startVal  = `${y}-${m}-01`;
      const endVal    = `${y}-${m}-31`;

      content.innerHTML = `
        <div class="page-header">
          <div>
            <h1 class="page-title">My Attendance</h1>
            <p class="page-subtitle">Your personal attendance record</p>
          </div>
          <button class="btn btn-secondary btn-sm" onclick="EmployeePortal.exportAttendance()">
            <i data-lucide="download" style="width:14px;height:14px"></i> Export CSV
          </button>
        </div>

        <!-- Filters -->
        <div class="card" style="margin-bottom:16px">
          <div class="card-body" style="padding:12px 16px">
            <div style="display:flex;gap:12px;flex-wrap:wrap;align-items:flex-end">
              <div class="form-group" style="margin:0;min-width:150px">
                <label class="form-label">From</label>
                <input type="date" id="ep-att-start" class="form-control" value="${startVal}">
              </div>
              <div class="form-group" style="margin:0;min-width:150px">
                <label class="form-label">To</label>
                <input type="date" id="ep-att-end" class="form-control" value="${endVal}">
              </div>
              <div class="form-group" style="margin:0;min-width:140px">
                <label class="form-label">Status</label>
                <select id="ep-att-status" class="form-control">
                  <option value="">All Status</option>
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="absent">Absent</option>
                  <option value="on_leave">On Leave</option>
                </select>
              </div>
              <button class="btn btn-primary btn-sm" style="align-self:flex-end"
                onclick="EmployeePortal._renderAttendance(1)">
                <i data-lucide="search" style="width:14px;height:14px"></i> Filter
              </button>
            </div>
          </div>
        </div>

        <!-- Table -->
        <div class="card">
          <div class="table-wrapper">
            <table class="table">
              <thead>
                <tr>
                  <th>Date</th><th>Day</th><th>Status</th>
                  <th>Check In</th><th>Check Out</th><th>Hours</th><th>Note</th>
                </tr>
              </thead>
              <tbody id="ep-att-body">
                <tr><td colspan="7" class="text-center" style="padding:32px">
                  <div class="spinner" style="margin:0 auto"></div>
                </td></tr>
              </tbody>
            </table>
          </div>
          <div id="ep-att-pagination" style="padding:12px 16px"></div>
        </div>`;

      safeIcons();
    }

    /* fetch using employee-specific endpoint */
    const start  = document.getElementById('ep-att-start')?.value  || `${y}-${m}-01`;
    const end    = document.getElementById('ep-att-end')?.value    || `${y}-${m}-31`;
    const status = document.getElementById('ep-att-status')?.value || '';

    const data = await API.getWithParams(`/attendance/employee/${_employee.id}`, {
      from: start, to: end, limit: 100,
    });

    let rows = data?.data || [];
    if (status) rows = rows.filter(r => r.status === status);

    /* simple client-side pagination */
    const perPage = 15;
    const total   = rows.length;
    const last    = Math.ceil(total / perPage) || 1;
    const pg      = { current_page: page, last_page: last, total, per_page: perPage };
    rows = rows.slice((page - 1) * perPage, page * perPage);

    const tbody = document.getElementById('ep-att-body');
    if (!tbody) return;

    tbody.innerHTML = rows.length
      ? rows.map(r => {
          const d = new Date(r.date || r.check_in);
          return `<tr>
            <td>${Utils.formatDate(r.date || r.check_in)}</td>
            <td style="color:var(--text-muted)">${d.toLocaleDateString('en-NG',{weekday:'short'})}</td>
            <td>${Utils.statusBadge(r.status)}</td>
            <td>${r.check_in  ? Utils.formatTime(r.check_in)  : '—'}</td>
            <td>${r.check_out ? Utils.formatTime(r.check_out) : '—'}</td>
            <td>${r.work_hours || r.working_hours ? parseFloat(r.work_hours || r.working_hours).toFixed(1)+'h' : '—'}</td>
            <td style="color:var(--text-muted);font-size:0.8rem;max-width:160px;
                white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.notes || ''}</td>
          </tr>`;
        }).join('')
      : `<tr><td colspan="7" class="text-center text-muted" style="padding:32px">No records found</td></tr>`;

    const pgEl = document.getElementById('ep-att-pagination');
    if (pgEl) pgEl.innerHTML = pg.last_page > 1
      ? Utils.pagination(pg.current_page, pg.last_page, pg.total, pg.per_page,
          `function(p){EmployeePortal._renderAttendance(p)}`)
      : '';
  }

  async function exportAttendance() {
    if (!_employee?.id) return Toast.warning('No profile', 'Employee profile not found');
    const start  = document.getElementById('ep-att-start')?.value  || '';
    const end    = document.getElementById('ep-att-end')?.value    || '';
    const status = document.getElementById('ep-att-status')?.value || '';

    const params = { limit: 500 };
    if (start) params.from = start;
    if (end)   params.to   = end;

    let data = await API.getWithParams(`/attendance/employee/${_employee.id}`, params);
    if (status && data?.data) data.data = data.data.filter(r => r.status === status);
    if (data?.data?.length) {
      Utils.exportCSV(data.data.map(r => ({
        Date:       r.date || r.check_in?.slice(0,10) || '',
        Status:     r.status,
        'Check In': r.check_in  ? Utils.formatTime(r.check_in)  : '',
        'Check Out':r.check_out ? Utils.formatTime(r.check_out) : '',
        Hours:      r.work_hours || r.working_hours || '',
        Notes:      r.notes || '',
      })), 'my-attendance');
    }
  }

  /* ================================================================
     LEAVES PAGE
  ================================================================ */
  async function _renderLeaves() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    /* show skeleton */
    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">My Leaves</h1>
          <p class="page-subtitle">View your leave balances and submit requests</p>
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:center;height:180px">
        <div class="spinner"></div>
      </div>`;

    /* fetch balance, history, and (if needed) holidays in parallel */
    const balanceUrl = _employee?.id ? `/leaves/balance/${_employee.id}` : '/leaves/balance';
    const now        = new Date();
    const year       = now.getFullYear();
    // Only re-fetch holidays when the cache is stale; in December pre-fetch next year too
    const needsHolidayFetch = _holidays.length === 0 || _holidayYear !== year;
    const holidayFetch = needsHolidayFetch
      ? (() => {
          const years = now.getMonth() === 11 ? [year, year + 1] : [year];
          return Promise.all(
            years.map(y => API.getWithParams('/holidays', { year: y }).catch(() => null))
          );
        })()
      : Promise.resolve(null);

    const [balRes, leavesRes, holResults] = await Promise.all([
      API.get(balanceUrl).catch(() => null),
      API.get('/leaves?per_page=50').catch(() => null),
      holidayFetch,
    ]);

    if (needsHolidayFetch && holResults) {
      _holidayYear = year;
      _holidays = holResults.flatMap(r => r?.success ? (r.data || []) : []);
    }

    const leaves = Array.isArray(leavesRes?.data) ? leavesRes.data : [];

    /* ── normalise balance data ─────────────────────────────── */
    const balRaw   = balRes?.data;
    let   balances = [];

    if (Array.isArray(balRaw) && balRaw.length) {
      balances = balRaw;
    } else if (balRaw && typeof balRaw === 'object') {
      /* flat object: { annual_remaining, annual_used, annual_total, ... } */
      ['annual','sick','casual','emergency','unpaid'].forEach(t => {
        // unpaid has no total cap — show used days only
        if (t === 'unpaid' && balRaw['unpaid_used'] !== undefined) {
          balances.push({
            name:      'Unpaid Leave',
            remaining: null,
            used:      balRaw['unpaid_used'] ?? 0,
            total:     null,
          });
        } else if (balRaw[`${t}_total`] !== undefined) {
          balances.push({
            name:      t.charAt(0).toUpperCase() + t.slice(1) + ' Leave',
            remaining: balRaw[`${t}_remaining`] ?? 0,
            used:      balRaw[`${t}_used`]      ?? 0,
            total:     balRaw[`${t}_total`]     ?? 0,
          });
        }
      });
    }

    /* ── balance band ───────────────────────────────────────── */
    const balColors = ['#2563eb','#16a34a','#d97706','#7c3aed','#6366f1'];
    const balBand = balances.length
      ? balances.map((b, i) => {
          const color  = balColors[i % balColors.length];
          const hasCap = b.total !== null && b.total > 0;
          const pct    = hasCap ? Math.round((b.used / b.total) * 100) : 0;

          // Unpaid leave: no cap — just show days used
          if (!hasCap) {
            return `
              <div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);
                          border-radius:var(--radius-lg);padding:16px 18px;">
                <div style="display:flex;align-items:baseline;gap:6px;margin-bottom:4px">
                  <span style="font-size:2rem;font-weight:800;color:${color};line-height:1">${b.used || 0}</span>
                  <span style="font-size:0.78rem;color:var(--text-muted)">days taken</span>
                </div>
                <div style="font-size:0.85rem;font-weight:600;color:var(--text-secondary);margin-bottom:8px">
                  ${b.leave_type_name || b.name || 'Leave'}
                </div>
                <div style="font-size:0.72rem;color:var(--text-muted);margin-top:5px">
                  No limit — tracked for records
                </div>
              </div>`;
          }

          return `
            <div style="flex:1;min-width:140px;background:var(--surface);border:1px solid var(--border);
                        border-radius:var(--radius-lg);padding:16px 18px;">
              <div style="display:flex;align-items:baseline;gap:6px;margin-bottom:4px">
                <span style="font-size:2rem;font-weight:800;color:${color};line-height:1">${b.remaining ?? 0}</span>
                <span style="font-size:0.78rem;color:var(--text-muted)">days left</span>
              </div>
              <div style="font-size:0.85rem;font-weight:600;color:var(--text-secondary);margin-bottom:8px">
                ${b.leave_type_name || b.name || 'Leave'}
              </div>
              <div style="height:4px;background:var(--border);border-radius:2px;overflow:hidden">
                <div style="height:100%;width:${pct}%;background:${color};border-radius:2px"></div>
              </div>
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:5px">
                ${b.used || 0} used of ${b.total || 0}
              </div>
            </div>`;
        }).join('')
      : `<div style="color:var(--text-muted);font-size:0.875rem">No leave balance configured yet.</div>`;

    /* ── leave type options (hardcoded — no API needed) ─────── */
    const typeOpts = `
      <option value="annual">Annual Leave</option>
      <option value="sick">Sick Leave</option>
      <option value="casual">Casual Leave</option>
      <option value="maternity">Maternity Leave</option>
      <option value="paternity">Paternity Leave</option>
      <option value="emergency">Emergency Leave</option>
      <option value="unpaid">Unpaid Leave</option>
      <option value="other">Other</option>`;

    /* ── history rows ───────────────────────────────────────── */
    // Keep a map so the Revise flow can read the original request safely
    _leaveMap = {};
    leaves.forEach(l => { _leaveMap[l.id] = l; });

    const leaveRows = leaves.length
      ? leaves.map(l => `
          <tr>
            <td style="white-space:nowrap;font-weight:500">
              ${(l.leave_type_name || l.leave_type || '').replace(/_/g,' ') || '—'}
            </td>
            <td style="white-space:nowrap;color:var(--text-muted);font-size:0.82rem">
              ${Utils.formatDate(l.start_date)}<br>${Utils.formatDate(l.end_date)}
            </td>
            <td style="text-align:center;font-weight:600">${l.days || '—'}</td>
            <td>
              ${Utils.statusBadge(l.status)}
              ${l.status === 'returned' && (l.supervisor_note || l.review_note) ? `
                <div style="font-size:0.72rem;color:var(--danger);margin-top:3px;max-width:160px;white-space:normal"
                  title="${Utils.esc ? Utils.esc(l.supervisor_note || l.review_note) : (l.supervisor_note || l.review_note)}">
                  ${(l.supervisor_note || l.review_note)}
                </div>` : ''}
            </td>
            <td style="color:var(--text-muted);font-size:0.8rem;max-width:160px;
                white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${l.reason || ''}">
              ${l.reason || '—'}
            </td>
            <td>
              ${l.status === 'pending' || l.status === 'pending_supervisor' ? `
                <button class="btn btn-ghost btn-sm" style="color:var(--danger);white-space:nowrap;padding:2px 8px"
                  onclick="EmployeePortal.cancelLeave(${l.id})">Cancel</button>` : ''}
              ${l.status === 'returned' ? `
                <button class="btn btn-primary btn-sm" style="white-space:nowrap;padding:2px 8px"
                  onclick="EmployeePortal.openReviseLeave(${l.id})">Revise</button>` : ''}
            </td>
          </tr>`).join('')
      : `<tr><td colspan="6" style="text-align:center;padding:40px 16px;color:var(--text-muted)">
           <div style="font-size:2rem;margin-bottom:8px">🏖️</div>
           No leave requests yet
         </td></tr>`;

    /* ── render ─────────────────────────────────────────────── */
    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">My Leaves</h1>
          <p class="page-subtitle">View your leave balances and submit requests</p>
        </div>
      </div>

      <!-- Balance band -->
      <div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">
        ${balBand}
      </div>

      <!-- My request summary -->
      <div style="display:flex;gap:18px;flex-wrap:wrap;margin-bottom:20px;padding:10px 16px;
           background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg)">
        <span class="text-sm"><strong>${(balRaw && balRaw.pending_count) || 0}</strong>
          <span class="text-muted">pending</span></span>
        <span class="text-sm"><strong>${(balRaw && balRaw.approved_count) || 0}</strong>
          <span class="text-muted">approved</span></span>
        <span class="text-sm"><strong>${(balRaw && balRaw.rejected_count) || 0}</strong>
          <span class="text-muted">rejected</span></span>
        <span class="text-sm text-muted" style="margin-left:auto">this year</span>
      </div>

      <!-- Two-column: history left, form right -->
      <div class="ep-leave-grid">

        <!-- Leave history -->
        <div class="card">
          <div class="card-header">
            <div class="card-title">Leave History</div>
            <span style="font-size:0.8rem;color:var(--text-muted)">${leaves.length} request${leaves.length !== 1 ? 's' : ''}</span>
          </div>
          <div class="table-wrapper">
            <table class="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Dates</th>
                  <th style="text-align:center">Days</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>${leaveRows}</tbody>
            </table>
          </div>
        </div>

        <!-- Apply form -->
        <div class="card" style="align-self:start">
          <div class="card-header">
            <div class="card-title">Apply for Leave</div>
          </div>
          <div class="card-body" style="padding:20px">
            <div class="form-group">
              <label class="form-label">Leave Type <span class="required">*</span></label>
              <select id="ep-lv-type" class="form-control">
                <option value="">Select type…</option>
                ${typeOpts}
              </select>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Start Date <span class="required">*</span></label>
                <input type="date" id="ep-lv-start" class="form-control"
                  oninput="EmployeePortal.updateLeaveEndDate()">
              </div>
              <div class="form-group">
                <label class="form-label">End Date <span class="required">*</span></label>
                <input type="date" id="ep-lv-end" class="form-control"
                  oninput="EmployeePortal.updateLeaveEndDate()">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" style="display:flex;align-items:center;gap:6px">
                Chargeable Days
                <span style="font-size:0.75rem;color:var(--text-muted);font-weight:400">(weekends &amp; holidays excluded)</span>
              </label>
              <div id="ep-lv-end-display" class="form-control"
                style="background:var(--bg);color:var(--text-secondary);cursor:default;user-select:none">
                —
              </div>
              <input type="hidden" id="ep-lv-days">
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="ep-lv-reason" class="form-control" rows="4"
                placeholder="Briefly describe your reason (at least 10 characters)…" style="resize:vertical"></textarea>
            </div>
            <div class="form-group">
              <label class="form-label">Supporting Document <span style="color:var(--text-muted);font-weight:400">(optional)</span></label>
              <input type="file" id="ep-lv-attachment" class="form-control" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx">
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:4px">PDF, JPG, PNG, DOC, DOCX (max 5MB)</div>
            </div>
            <button class="btn btn-primary btn-block" onclick="EmployeePortal.submitLeave()">
              <i data-lucide="send" style="width:14px;height:14px"></i> Submit Request
            </button>
          </div>
        </div>

      </div>`;

    safeIcons();
  }

  async function submitLeave() {
    const type   = document.getElementById('ep-lv-type')?.value;
    const start  = document.getElementById('ep-lv-start')?.value;
    const end    = document.getElementById('ep-lv-end')?.value;
    const days   = parseInt(document.getElementById('ep-lv-days')?.value);
    const reason = document.getElementById('ep-lv-reason')?.value?.trim();

    if (!type)  return Toast.warning('Missing field', 'Please select a leave type');
    if (!start) return Toast.warning('Missing field', 'Please select a start date');
    if (!end)   return Toast.warning('Missing field', 'Please select an end date');
    if (end < start) return Toast.warning('Invalid range', 'End date cannot be before the start date');
    if (!Utils.isWorkingDay(start, _holidays)) {
      const dow = new Date(start + 'T00:00:00').getDay();
      return Toast.warning('Invalid start date',
        (dow === 0 || dow === 6)
          ? 'Start date falls on a weekend. Please choose a working day.'
          : 'Start date falls on a public holiday. Please choose a working day.');
    }
    if (!days || days < 1)             return Toast.warning('No working days', 'The selected range has only weekends/holidays.');
    if (!reason || reason.length < 10) return Toast.warning('Missing field', 'Please enter a reason (at least 10 characters)');

    const fd = new FormData();
    fd.append('leave_type', type);
    fd.append('start_date', start);
    fd.append('end_date', end);
    fd.append('num_days', days);
    fd.append('reason', reason);
    const fileInput = document.getElementById('ep-lv-attachment');
    if (fileInput?.files?.[0]) {
      if (fileInput.files[0].size > 5 * 1024 * 1024) return Toast.warning('File too large', 'Attachment must be under 5 MB');
      fd.append('attachment', fileInput.files[0]);
    }
    const data = await API.upload('/leaves', fd);
    if (data?.success) {
      Toast.success('Request submitted', 'Your leave request is pending approval');
      _renderLeaves();
    }
  }

  /* ── Revise & resubmit a returned leave ──────────────────── */
  function openReviseLeave(id) {
    const l = _leaveMap[id];
    if (!l) return;
    const note = l.supervisor_note || l.review_note || '';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'ep-revise-modal';
    overlay.innerHTML = `
      <div class="modal modal-sm">
        <div class="modal-header">
          <span class="modal-title">Revise Leave Request</span>
          <button class="modal-close" onclick="EmployeePortal.closeReviseLeave()">✕</button>
        </div>
        <div class="modal-body">
          ${note ? `<div class="card" style="background:rgba(245,158,11,0.1);border:1px solid var(--warning,#f59e0b);margin-bottom:14px">
            <div class="card-body" style="padding:12px">
              <strong style="font-size:0.8rem">Returned for correction:</strong>
              <div class="text-sm" style="margin-top:4px">${Utils.esc ? Utils.esc(note) : note}</div>
            </div></div>` : ''}
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Start Date</label>
              <input type="date" id="ep-rv-start" class="form-control" value="${l.start_date || ''}"
                oninput="EmployeePortal.updateReviseDays()">
            </div>
            <div class="form-group">
              <label class="form-label">End Date</label>
              <input type="date" id="ep-rv-end" class="form-control" value="${l.end_date || ''}"
                oninput="EmployeePortal.updateReviseDays()">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" style="font-size:0.78rem;color:var(--text-muted)">Chargeable Days (weekends &amp; holidays excluded)</label>
            <div id="ep-rv-days-display" class="form-control"
              style="background:var(--bg);color:var(--text-secondary);cursor:default;user-select:none">—</div>
            <input type="hidden" id="ep-rv-days" value="${l.days || ''}">
          </div>
          <div class="form-group">
            <label class="form-label">Reason <span class="required">*</span></label>
            <textarea id="ep-rv-reason" class="form-control" rows="4" style="resize:vertical">${l.reason || ''}</textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="EmployeePortal.closeReviseLeave()">Cancel</button>
          <button class="btn btn-primary" onclick="EmployeePortal.submitReviseLeave(${id})">Resubmit</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    updateReviseDays();
  }

  function closeReviseLeave() {
    document.getElementById('ep-revise-modal')?.remove();
  }

  function updateReviseDays() {
    const start = document.getElementById('ep-rv-start')?.value;
    const end   = document.getElementById('ep-rv-end')?.value;
    const disp  = document.getElementById('ep-rv-days-display');
    const hidden= document.getElementById('ep-rv-days');
    if (!disp) return;
    if (!start || !end) { disp.textContent = '—'; disp.style.color = ''; if (hidden) hidden.value = ''; return; }
    if (end < start) {
      disp.textContent = '⚠ End date is before start date';
      disp.style.color = 'var(--danger, #ef4444)';
      if (hidden) hidden.value = '';
      return;
    }
    const days = Utils.calcWorkingDays(start, end, _holidays);
    if (hidden) hidden.value = days;
    disp.style.color = days ? '' : 'var(--danger, #ef4444)';
    disp.textContent = days ? `${days} working day${days > 1 ? 's' : ''}`
                            : '⚠ No working days in this range';
  }

  async function submitReviseLeave(id) {
    const start  = document.getElementById('ep-rv-start')?.value;
    const end    = document.getElementById('ep-rv-end')?.value;
    const days   = parseInt(document.getElementById('ep-rv-days')?.value);
    const reason = document.getElementById('ep-rv-reason')?.value?.trim();
    if (!reason || reason.length < 10) return Toast.warning('Missing field', 'Reason must be at least 10 characters');
    if (start && !Utils.isWorkingDay(start, _holidays)) {
      const dow = new Date(start + 'T00:00:00').getDay();
      return Toast.warning('Invalid start date',
        (dow === 0 || dow === 6)
          ? 'Start date falls on a weekend. Please choose a working day.'
          : 'Start date falls on a public holiday. Please choose a working day.');
    }
    if (start && end && end < start) return Toast.warning('Invalid range', 'End date cannot be before the start date');
    const res = await API.patch(`/leaves/${id}/resubmit`, {
      reason,
      start_date: start || undefined,
      end_date:   end || undefined,
      num_days:   days || undefined,
    });
    if (res?.success) {
      Toast.success('Resubmitted', 'Your revised leave request has been resubmitted');
      closeReviseLeave();
      _renderLeaves();
    }
  }

  /* ================================================================
     TEAM APPROVALS PAGE — for employee-role supervisors (HoDs)
  ================================================================ */
  let _teamReviewMap = {};
  async function _renderTeamApprovals() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Team Approvals</h1>
          <p class="page-subtitle">Review leave requests from staff who report to you</p>
        </div>
      </div>
      <div style="display:flex;align-items:center;justify-content:center;height:160px">
        <div class="spinner"></div>
      </div>`;

    const res = await API.get('/leaves/team-queue').catch(() => null);
    if (!res?.success) {
      content.querySelector('div[style*="height:160px"]').innerHTML =
        '<p class="text-muted">Failed to load team requests.</p>';
      return;
    }
    _teamPending = Array.isArray(res.data?.pending) ? res.data.pending : [];
    _teamReviewMap = {};
    _teamPending.forEach(l => { _teamReviewMap[l.id] = l; });

    const rows = _teamPending.length
      ? _teamPending.map(l => {
          const name = `${Utils.esc(l.first_name)} ${Utils.esc(l.last_name)}`;
          const type = Utils.esc((l.leave_type || '').replace(/_/g, ' '));
          return `
            <div class="card" style="margin-bottom:12px">
              <div class="card-body" style="padding:16px">
                <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;align-items:flex-start">
                  <div>
                    <div style="font-weight:700">${name} <span class="text-muted" style="font-weight:400;font-size:0.8rem">${Utils.esc(l.staff_id || '')}</span></div>
                    <div class="text-sm" style="margin-top:4px">
                      <span class="badge badge-leave">${type}</span>
                      <strong style="margin-left:6px">${l.days} day${l.days > 1 ? 's' : ''}</strong>
                    </div>
                    <div class="text-sm text-muted" style="margin-top:6px">
                      ${Utils.formatDate(l.start_date)} → ${Utils.formatDate(l.end_date)}
                    </div>
                    <div class="text-sm" style="margin-top:6px;max-width:480px">${Utils.esc(l.reason || '')}</div>
                    ${l.attachment ? `<a href="/Attendance/${Utils.esc(l.attachment)}" target="_blank" class="text-sm"
                      style="display:inline-block;margin-top:6px;color:var(--primary)">
                      <i data-lucide="paperclip" style="width:13px;height:13px;vertical-align:-2px"></i> View attachment</a>` : ''}
                  </div>
                  <div style="display:flex;flex-direction:column;gap:6px;min-width:150px">
                    <button class="btn btn-primary btn-sm" onclick="EmployeePortal.openTeamReview(${l.id},'approved')">Approve</button>
                    <button class="btn btn-warning btn-sm" onclick="EmployeePortal.openTeamReview(${l.id},'returned')">Return for Correction</button>
                    <button class="btn btn-danger btn-sm" onclick="EmployeePortal.openTeamReview(${l.id},'rejected')">Reject</button>
                  </div>
                </div>
              </div>
            </div>`;
        }).join('')
      : `<div class="card"><div class="card-body">
          <div class="empty-state"><div class="empty-state-icon">✅</div>
          <h3>No pending requests</h3>
          <p class="text-muted">Leave requests from your team awaiting review will appear here.</p></div>
        </div></div>`;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Team Approvals</h1>
          <p class="page-subtitle">Review leave requests from staff who report to you</p>
        </div>
      </div>
      ${rows}`;
    safeIcons();
  }

  function openTeamReview(id, status) {
    const l = _teamReviewMap[id];
    if (!l) return;
    // Approve needs no comment — act immediately
    if (status === 'approved') { _submitTeamReview(id, 'approved', ''); return; }

    const verb = status === 'returned' ? 'Return for Correction' : 'Reject';
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'ep-team-review-modal';
    overlay.innerHTML = `
      <div class="modal modal-sm">
        <div class="modal-header">
          <span class="modal-title">${verb}</span>
          <button class="modal-close" onclick="EmployeePortal.closeTeamReview()">✕</button>
        </div>
        <div class="modal-body">
          <p class="text-sm" style="margin-bottom:10px">
            ${Utils.esc(l.first_name)} ${Utils.esc(l.last_name)} — ${l.days} day${l.days > 1 ? 's' : ''}
          </p>
          <div class="form-group">
            <label class="form-label">Comment <span class="required">*</span></label>
            <textarea id="ep-team-note" class="form-control" rows="3"
              placeholder="Explain why (required)…" style="resize:vertical"></textarea>
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="EmployeePortal.closeTeamReview()">Cancel</button>
          <button class="btn ${status === 'returned' ? 'btn-warning' : 'btn-danger'}"
            onclick="EmployeePortal.confirmTeamReview(${id},'${status}')">${verb}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  }

  function closeTeamReview() { document.getElementById('ep-team-review-modal')?.remove(); }

  function confirmTeamReview(id, status) {
    const note = document.getElementById('ep-team-note')?.value?.trim() || '';
    if (!note) return Toast.warning('Comment required', 'Please add a comment');
    _submitTeamReview(id, status, note);
  }

  async function _submitTeamReview(id, status, note) {
    const res = await API.patch(`/leaves/${id}/supervisor-review`, { status, note });
    if (res?.success) {
      const verb = status === 'approved' ? 'approved' : status === 'returned' ? 'returned for correction' : 'rejected';
      Toast.success('Done', `Leave request ${verb}`);
      closeTeamReview();
      _renderTeamApprovals();
      _loadTeamQueue();
    }
  }

  function updateLeaveEndDate() {
    const start = document.getElementById('ep-lv-start')?.value;
    const end   = document.getElementById('ep-lv-end')?.value;
    const disp  = document.getElementById('ep-lv-end-display');
    const hidden= document.getElementById('ep-lv-days');
    if (!disp) return;
    if (hidden) hidden.value = '';

    if (!start || !end) { disp.textContent = '—'; disp.style.color = ''; return; }

    if (end < start) {
      disp.textContent = '⚠ End date is before start date';
      disp.style.color = 'var(--danger, #ef4444)';
      return;
    }

    const days = Utils.calcWorkingDays(start, end, _holidays);
    if (hidden) hidden.value = days;
    if (!days) {
      disp.textContent = '⚠ No working days in this range (weekends/holidays only)';
      disp.style.color = 'var(--danger, #ef4444)';
      return;
    }
    disp.style.color = '';
    disp.textContent = `${days} working day${days > 1 ? 's' : ''}`;
  }

  async function cancelLeave(id) {
    if (!confirm('Cancel this leave request?')) return;
    const data = await API.patch(`/leaves/${id}/cancel`, {});
    if (data?.success) {
      Toast.success('Cancelled', 'Leave request cancelled');
      _renderLeaves();
    }
  }

  /* ================================================================
     CORRECTIONS PAGE  — employee submits & tracks their own requests
  ================================================================ */
  async function _renderCorrections() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Attendance Corrections</h1>
          <p class="page-subtitle">Request a fix for a missed or incorrect clock-in/out</p>
        </div>
        <button class="btn btn-primary" onclick="EmployeePortal.openCorrModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> New Request
        </button>
      </div>

      <!-- How it works info box -->
      <div style="background:rgba(79,108,247,0.07);border:1px solid rgba(79,108,247,0.2);
        border-radius:10px;padding:14px 16px;margin-bottom:20px;display:flex;gap:12px;align-items:flex-start">
        <i data-lucide="info" style="width:18px;height:18px;color:var(--primary);flex-shrink:0;margin-top:1px"></i>
        <div style="font-size:0.875rem">
          <strong>How it works:</strong> Submit a correction if you were present but your attendance wasn't recorded,
          or if the check-in/out time is wrong. HR will review and update your record within 1–2 working days.
        </div>
      </div>

      <!-- Status filter tabs -->
      <div class="tabs" style="margin-bottom:16px">
        <button class="tab-btn active" onclick="EmployeePortal.setCorrFilter('all',this)">All</button>
        <button class="tab-btn" onclick="EmployeePortal.setCorrFilter('pending',this)">Pending</button>
        <button class="tab-btn" onclick="EmployeePortal.setCorrFilter('approved',this)">Approved</button>
        <button class="tab-btn" onclick="EmployeePortal.setCorrFilter('rejected',this)">Rejected</button>
      </div>

      <div class="card" id="ep-corr-card">
        <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
      </div>

      <!-- New Request Modal -->
      <div class="modal-overlay" id="ep-corr-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Request Attendance Correction</span>
            <button class="modal-close" onclick="EmployeePortal.closeCorrModal()">✕</button>
          </div>
          <div class="modal-body">
            <div style="background:rgba(245,158,11,0.08);border-radius:8px;padding:10px 14px;
              margin-bottom:16px;font-size:0.82rem;color:var(--warning-dark,#92400e)">
              ⚠️ Only submit if you were genuinely present. False requests may affect your record.
            </div>
            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" id="ep-corr-date" class="form-control"
                max="${new Date().toISOString().split('T')[0]}"
                onchange="EmployeePortal.checkCorrDate(this.value)">
              <!-- Live attendance status for selected date -->
              <div id="ep-corr-date-status" style="margin-top:8px;display:none"></div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Correct Check-in Time</label>
                <input type="time" id="ep-corr-in" class="form-control">
                <div class="form-hint">Leave blank if not changing</div>
              </div>
              <div class="form-group">
                <label class="form-label">Correct Check-out Time</label>
                <input type="time" id="ep-corr-out" class="form-control">
                <div class="form-hint">Leave blank if not changing</div>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="ep-corr-reason" class="form-control" rows="3"
                placeholder="e.g. Device was offline. I swiped in at 08:45 as confirmed by the security log."></textarea>
              <div class="form-hint" style="text-align:right;font-size:0.75rem">min. 10 characters</div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeePortal.closeCorrModal()">Cancel</button>
            <button class="btn btn-primary" id="ep-corr-submit-btn" onclick="EmployeePortal.submitCorr()">
              Submit Request
            </button>
          </div>
        </div>
      </div>`;

    safeIcons();
    _epCorrFilter = 'all';
    await _loadCorrTable();
  }

  let _epCorrFilter = 'all';

  async function _loadCorrTable() {
    const params = { limit: 30 };
    if (_epCorrFilter !== 'all') params.status = _epCorrFilter;
    const res  = await API.getWithParams('/corrections', params);
    const card = document.getElementById('ep-corr-card');
    if (!card) return;

    if (!res?.success || !res.data.length) {
      const emptyMsg = {
        all:      'You have no correction requests yet.',
        pending:  'No pending correction requests.',
        approved: 'No approved corrections.',
        rejected: 'No rejected corrections.',
      };
      card.innerHTML = `
        <div class="empty-state" style="padding:40px">
          <div class="empty-state-icon">📋</div>
          <h3>${emptyMsg[_epCorrFilter] || 'No requests found'}</h3>
          <p class="text-muted text-sm">Use the "New Request" button to submit one</p>
        </div>`;
      return;
    }

    const statusBadge = s => ({
      pending:  '<span class="badge badge-leave">⏳ Pending</span>',
      approved: '<span class="badge badge-present">✅ Approved</span>',
      rejected: '<span class="badge badge-absent">❌ Rejected</span>',
    })[s] || s;

    card.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:0">
        ${res.data.map(c => `
          <div style="padding:14px 18px;border-bottom:1px solid var(--border-light);
            display:flex;gap:14px;align-items:flex-start">
            <!-- Date pill -->
            <div style="flex-shrink:0;text-align:center;background:var(--bg);border-radius:8px;
              padding:6px 10px;min-width:52px">
              <div style="font-size:1rem;font-weight:800;line-height:1;color:var(--primary)">
                ${new Date(c.correction_date + 'T00:00').getDate()}
              </div>
              <div style="font-size:0.68rem;color:var(--text-muted);text-transform:uppercase">
                ${new Date(c.correction_date + 'T00:00').toLocaleString('en',{month:'short'})}
              </div>
            </div>
            <!-- Content -->
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px">
                ${statusBadge(c.status)}
                ${c.requested_check_in  ? `<span class="text-muted text-xs">🕐 In: ${Utils.formatTime(c.requested_check_in)}</span>` : ''}
                ${c.requested_check_out ? `<span class="text-muted text-xs">🕐 Out: ${Utils.formatTime(c.requested_check_out)}</span>` : ''}
              </div>
              <div class="text-sm" style="color:var(--text-secondary);margin-bottom:4px;
                overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                ${Utils.esc(c.reason)}
              </div>
              ${c.review_note ? `
                <div style="font-size:0.78rem;background:${c.status==='approved'?'rgba(34,197,94,0.08)':'rgba(239,68,68,0.08)'};
                  border-radius:6px;padding:6px 10px;margin-top:4px;color:var(--text-secondary)">
                  💬 HR: ${Utils.esc(c.review_note)}
                </div>` : ''}
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:4px">
                Submitted ${Utils.timeAgo(c.created_at)}
                ${c.reviewed_at ? ` • Reviewed ${Utils.timeAgo(c.reviewed_at)}` : ''}
              </div>
            </div>
          </div>`).join('')}
      </div>`;
  }

  /* ================================================================
     EARLY CLOCK-OUT PAGE
  ================================================================ */
  async function _renderEarlyCheckout() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    const todayStr = new Date().toISOString().slice(0, 10);
    const res = await API.getWithParams('/early-checkout', { limit: 20 });
    const requests = res?.success ? (res.data || []) : [];

    const historyRows = requests.length
      ? requests.map(r => {
          const name = `${Utils.esc(r.first_name || '')} ${Utils.esc(r.last_name || '')}`.trim();
          return `<tr>
            <td>${Utils.formatDate(r.request_date)}</td>
            <td>${r.desired_time ? r.desired_time.slice(0, 5) : '—'}</td>
            <td style="max-width:200px;white-space:normal">${Utils.esc(r.reason)}</td>
            <td>${Utils.statusBadge(r.status)}</td>
            <td>${r.review_note ? Utils.esc(r.review_note) : '—'}</td>
            <td>${r.status === 'pending' ? `<button class="btn btn-ghost btn-sm" style="color:var(--danger)" onclick="EmployeePortal.cancelEarlyCheckout(${r.id})">Cancel</button>` : ''}</td>
          </tr>`;
        }).join('')
      : `<tr><td colspan="6" style="text-align:center;padding:30px;color:var(--text-muted)">No requests yet</td></tr>`;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Early Clock-Out</h1>
          <p class="text-muted text-sm">Request permission to leave before the scheduled clock-out time</p>
        </div>
      </div>

      <div class="ep-leave-grid">
        <div class="card" style="overflow:hidden">
          <div class="card-header"><div class="card-title">My Requests</div></div>
          <div class="table-responsive">
            <table class="table">
              <thead><tr>
                <th>Date</th><th>Leave Time</th><th>Reason</th><th>Status</th><th>Review Note</th><th></th>
              </tr></thead>
              <tbody>${historyRows}</tbody>
            </table>
          </div>
        </div>

        <div class="card" style="align-self:start">
          <div class="card-header"><div class="card-title">Request Early Clock-Out</div></div>
          <div class="card-body" style="padding:20px">
            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" id="ep-eco-date" class="form-control" min="${todayStr}" value="${todayStr}">
            </div>
            <div class="form-group">
              <label class="form-label">Desired Leave Time <span class="required">*</span></label>
              <input type="time" id="ep-eco-time" class="form-control">
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="ep-eco-reason" class="form-control" rows="3"
                placeholder="Briefly explain why you need to leave early (min 5 characters)"></textarea>
            </div>
            <button class="btn btn-primary" style="width:100%" onclick="EmployeePortal.submitEarlyCheckout()">
              Submit Request
            </button>
          </div>
        </div>
      </div>`;
    safeIcons();
  }

  async function _submitEarlyCheckout() {
    const date   = document.getElementById('ep-eco-date')?.value;
    const time   = document.getElementById('ep-eco-time')?.value;
    const reason = (document.getElementById('ep-eco-reason')?.value || '').trim();
    if (!date)              return Toast.warning('Required', 'Select a date');
    if (!time)              return Toast.warning('Required', 'Select a desired leave time');
    if (reason.length < 5)  return Toast.warning('Required', 'Reason must be at least 5 characters');
    const res = await API.post('/early-checkout', { request_date: date, desired_time: time, reason });
    if (res?.success) {
      Toast.success('Submitted', 'Your early clock-out request has been sent for review');
      _renderEarlyCheckout();
    } else {
      Toast.error('Error', res?.message || 'Failed to submit request');
    }
  }

  async function _cancelEarlyCheckout(id) {
    if (!confirm('Cancel this early clock-out request?')) return;
    const res = await API.patch(`/early-checkout/${id}/cancel`, {});
    if (res?.success) {
      Toast.success('Cancelled', 'Request cancelled');
      _renderEarlyCheckout();
    } else {
      Toast.error('Error', res?.message || 'Failed to cancel');
    }
  }

  /* ================================================================
     PROFILE PAGE
  ================================================================ */
  async function _renderProfile() {
    const content = document.getElementById('ep-content');
    if (!content) return;

    const emp  = _employee;
    const user = _user;

    const photoHTML = emp?.photo
      ? `<img src="/Attendance/${emp.photo}"
            style="width:88px;height:88px;border-radius:50%;object-fit:cover;
                   border:3px solid var(--border)">`
      : `<div style="width:88px;height:88px;border-radius:50%;
              background:var(--primary);color:#fff;
              display:flex;align-items:center;justify-content:center;
              font-size:2.2rem;font-weight:700;border:3px solid var(--border)">
            ${Utils.getInitials(emp ? `${emp.first_name} ${emp.last_name}` : user?.email)}
         </div>`;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">My Profile</h1>
          <p class="page-subtitle">Your personal information and account settings</p>
        </div>
      </div>

      <div class="ep-profile-grid">

        <!-- Personal info card -->
        <div class="card">
          <div class="card-header"><div class="card-title">Personal Information</div></div>
          <div class="card-body" style="padding:20px">
            <!-- Avatar row -->
            <div style="display:flex;align-items:center;gap:18px;margin-bottom:24px;
                        padding-bottom:20px;border-bottom:1px solid var(--border)">
              ${photoHTML}
              <div>
                <div style="font-size:1.2rem;font-weight:700">
                  ${emp ? `${emp.first_name||''} ${emp.last_name||''}`.trim() : user?.email}
                </div>
                ${emp?.staff_id ? `<div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px">${emp.staff_id}</div>` : ''}
                <div style="margin-top:6px">${Utils.statusBadge(emp?.status || 'active')}</div>
              </div>
            </div>

            <!-- Info grid -->
            <div class="ep-info-grid">
              ${_infoRow('mail',        'Email',       user?.email      || '—')}
              ${_infoRow('phone',       'Phone',       emp?.phone       || '—')}
              ${_infoRow('briefcase',   'Position',    emp?.position    || emp?.job_title || '—')}
              ${_infoRow('folder-open', 'Department',  emp?.dept_name   || emp?.department_name || '—')}
              ${_infoRow('building-2',  'Branch',      emp?.branch_name || '—')}
              ${_infoRow('timer',       'Shift',       emp?.shift_name  || '—')}
              ${_infoRow('calendar',    'Hire Date',   emp?.date_hired  ? Utils.formatDate(emp.date_hired) : '—')}
              ${_infoRow('user',        'Supervisor',  emp?.supervisor_name || '—')}
              ${_infoRow('scan-face',   'Face Status', emp?.face_registered ? '✅ Registered' : '❌ Not registered')}
            </div>
          </div>
        </div>

        <!-- Right column: change password + sign out -->
        <div style="display:flex;flex-direction:column;gap:16px">

          <div class="card">
            <div class="card-header"><div class="card-title">Change Password</div></div>
            <div class="card-body" style="padding:20px">
              <div class="form-group">
                <label class="form-label">Current Password</label>
                <input type="password" id="ep-pwd-current" class="form-control" placeholder="Current password">
              </div>
              <div class="form-group">
                <label class="form-label">New Password</label>
                <input type="password" id="ep-pwd-new" class="form-control" placeholder="Min. 8 characters">
              </div>
              <div class="form-group">
                <label class="form-label">Confirm New Password</label>
                <input type="password" id="ep-pwd-confirm" class="form-control" placeholder="Repeat new password">
              </div>
              <button class="btn btn-primary" onclick="EmployeePortal.changePassword()">
                <i data-lucide="lock" style="width:14px;height:14px"></i> Update Password
              </button>
            </div>
          </div>

          <div class="card">
            <div class="card-body" style="padding:16px;display:flex;align-items:center;justify-content:space-between;gap:12px">
              <div>
                <div style="font-weight:600">Sign Out</div>
                <div style="font-size:0.8rem;color:var(--text-muted)">${user?.email || ''}</div>
              </div>
              <button class="btn btn-danger btn-sm" onclick="AuthModule.logout()">
                <i data-lucide="log-out" style="width:14px;height:14px"></i> Sign Out
              </button>
            </div>
          </div>

        </div>
      </div>`;

    safeIcons();
  }

  function _infoRow(icon, label, value) {
    return `
      <div class="ep-info-row">
        <div class="ep-info-icon">
          <i data-lucide="${icon}" style="width:14px;height:14px;color:var(--text-muted)"></i>
        </div>
        <div class="ep-info-label">${label}</div>
        <div class="ep-info-value">${value}</div>
      </div>`;
  }

  async function changePassword() {
    const cur  = document.getElementById('ep-pwd-current')?.value;
    const nw   = document.getElementById('ep-pwd-new')?.value;
    const conf = document.getElementById('ep-pwd-confirm')?.value;
    if (!cur || !nw || !conf) return Toast.warning('Missing fields', 'Fill in all password fields');
    if (nw.length < 8)        return Toast.warning('Too short', 'Password must be at least 8 characters');
    if (nw !== conf)          return Toast.error('Mismatch', 'New passwords do not match');

    const data = await API.post('/auth/change-password', { current_password: cur, new_password: nw });
    if (data?.success) {
      Toast.success('Password updated', 'Your password has been changed');
      ['ep-pwd-current','ep-pwd-new','ep-pwd-confirm'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
    }
  }

  /* ================================================================
     CLOCK IN / CLOCK OUT
     Fix #12: shared logic extracted into _doClockAction(type).
     Fix #7:  face descriptor cached on _employee after first fetch.
  ================================================================ */

  /**
   * Shared biometric clock action.
   * @param {'in'|'out'} type
   */
  async function _doClockAction(type) {
    if (!_employee) {
      if (type === 'in') Toast.error('Error', 'Employee profile not found. Contact HR.');
      return;
    }

    const isIn      = type === 'in';
    const btnSel    = isIn ? '.ep-clock-btn.ep-clock-in' : '.ep-clock-btn.ep-clock-out';
    const idleLabel = isIn ? 'CLOCK IN'  : 'CLOCK OUT';
    const busyLabel = isIn ? 'CLOCKING IN…' : 'CLOCKING OUT…';
    const endpoint  = isIn ? '/attendance/check-in' : '/attendance/check-out';
    const scanTitle = isIn ? 'Clock In — Face Scan' : 'Clock Out — Face Scan';

    /* ── Check live that a face is registered (cached flag can be stale).
          Recognition itself runs on the server from the photos. ── */
    if (!_employee._faceRegistered) {
      const descRes = await API.get(`/employees/${_employee.id}/face-descriptor`);
      if (!descRes?.success || !descRes.data?.registered) {
        return Toast.error(
          'Face Not Registered',
          descRes?.message || 'No facial profile found. Please ask HR to register your face before clocking in.'
        );
      }
      _employee._faceRegistered = true;
    }

    /* ── automatic biometric verification ────────────────────── */
    const faceResult = await FaceRecognition.openVerification(scanTitle);

    /* ── map reason codes to human-readable messages ────────── */
    const _failMessages = {
      no_face:        'No face detected. Please position your face properly in front of the camera.',
      no_match:       'Face not recognized. You are not authorized to use this account.',
      multiple_faces: 'Multiple faces detected. Only one person should appear in the camera.',
      poor_quality:   'Image quality is too low. Please improve lighting and try again.',
      liveness_failed:'Liveness verification failed. Please use a live face and try again.',
      timeout:        'Face could not be verified within 30 seconds. Please try again.',
      camera_error:   'Camera access was denied. Please allow camera permission and try again.',
    };

    if (!faceResult) {
      // User dismissed modal — no toast, just unlock button
      const btn0 = document.querySelector(btnSel);
      if (btn0) { btn0.disabled = false; btn0.querySelector('.ep-action-label').textContent = idleLabel; }
      return;
    }

    if (!faceResult.matched) {
      const reason  = faceResult.reason || 'no_match';
      const message = _failMessages[reason] || 'Face verification failed. Please try again.';

      /* Show the appropriate toast */
      if (reason === 'no_match' || reason === 'multiple_faces') {
        Toast.error('Access Denied', message);
      } else if (reason === 'poor_quality' || reason === 'liveness_failed') {
        Toast.warning('Verification Failed', message);
      } else {
        Toast.warning('Verification Failed', message);
      }

      /* Log to server for security audit */
      _logFaceFail(reason, isIn ? 'check_in' : 'check_out');

      /* Clear cached descriptor so next attempt re-fetches from DB.
         This handles the case where HR re-registers the face while the
         employee is still logged in — stale descriptor would keep failing. */
      if (reason === 'no_match' || reason === 'timeout') {
        _employee._faceRegistered = false;
      }

      const btn0 = document.querySelector(btnSel);
      if (btn0) { btn0.disabled = false; btn0.querySelector('.ep-action-label').textContent = idleLabel; }
      return;
    }

    /* ── face matched — get GPS then post attendance ─────────── */
    const btn = document.querySelector(btnSel);
    if (btn) { btn.disabled = true; const _lbl0 = btn.querySelector('.ep-action-label'); if (_lbl0) _lbl0.textContent = busyLabel; }

    const busyTitle = isIn ? 'Clocking you in…' : 'Clocking you out…';
    Busy.show(busyTitle, 'Getting your location — allow GPS if asked');
    try {
    let coords = null;
    let locationAccuracy = null;
    try {
      const pos = await new Promise((res, rej) => {
        navigator.geolocation.getCurrentPosition(res, rej, {
          timeout: 15000, enableHighAccuracy: true, maximumAge: 60000,
        });
      });
      coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      locationAccuracy = pos.coords.accuracy || null;
    } catch (_) { /* ignore */ }

    if (!coords) {
      if (btn) { btn.disabled = false; const _lbl1 = btn.querySelector('.ep-action-label'); if (_lbl1) _lbl1.textContent = idleLabel; }
      return Toast.error('Location required', 'GPS access is required to clock ' + type);
    }

    /* ── Universal location: reverse-geocode the address for EVERY clock event
       (office or field). Field workers additionally get a confirmation prompt. ── */
    let locationAddress = null;
    const isFieldWorker = !!(_employee.is_field_worker);

    Busy.step('Checking your address…');
    try {
      locationAddress = await _reverseGeocode(coords.lat, coords.lng);
    } catch (_) { /* non-critical — coordinates are still captured */ }

    if (isFieldWorker) {
      Busy.hide();   // the confirm dialog needs the screen
      const confirmed = await _showLocationConfirm(coords, locationAddress, locationAccuracy, type);
      if (!confirmed) {
        if (btn) { btn.disabled = false; const _lbl2 = btn.querySelector('.ep-action-label'); if (_lbl2) _lbl2.textContent = idleLabel; }
        return;
      }
    }

    const payload = {
      employee_id: _employee.id,
      latitude:    coords.lat,
      longitude:   coords.lng,
      // The server recognises the face in these photos itself (ArcFace).
      face_photo:  faceResult.photo,
      face_frames: faceResult.frames || [],
      // is_remote is NOT sent — the server determines it from the geofence check
    };

    // Attach location data for ALL employees (universal location tracking).
    if (locationAddress)  payload.location_address  = locationAddress;
    if (locationAccuracy) payload.location_accuracy = locationAccuracy;

    Busy.show(busyTitle, 'Verifying your face and location…');
    const data = await API.post(endpoint, payload, { quiet: true });

    if (data?.success) {
      const at = Utils.formatTime(new Date().toISOString());
      if (isIn) {
        const remote = data.data?.is_remote;
        Busy.success(remote ? 'Remote check-in recorded' : 'Clocked in',
          remote ? `Logged remotely at ${at}` : `Welcome! Logged at ${at}`);
      } else {
        const hrs = parseFloat(data.data?.work_hours || data.data?.working_hours || 0).toFixed(1);
        Busy.success('Clocked out', `${hrs} hours logged today. Great work!`);
      }
      await _loadTodayLog();
      _renderDashboard();
    } else {
      if (btn) { btn.disabled = false; btn.querySelector('.ep-action-label').textContent = idleLabel; }
      // Blocked for clocking out before the cutoff → offer to request approval.
      if (data?.code === 'EARLY_CHECKOUT_NOT_ALLOWED') {
        Busy.hide();   // its own dialog takes the screen
        _promptEarlyCheckout(data.message);
      } else {
        ClockErrors.show(data, isIn);   // red X + reason (zone, face, …)
      }
    }
    } finally {
      Busy.hide();   // never leave the overlay up, whatever path we exit by
    }
  }

  /**
   * Show a small modal letting the employee submit an early clock-out request.
   * Injected dynamically (same approach as the location-confirm modal).
   */
  function _promptEarlyCheckout(message) {
    document.getElementById('ep-early-modal')?.remove();
    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="ep-early-modal" style="z-index:20000">
        <div class="modal modal-sm" style="max-width:440px">
          <div class="modal-header">
            <span class="modal-title" style="display:flex;align-items:center;gap:8px">
              <i data-lucide="clock" style="width:18px;height:18px;color:var(--primary)"></i>
              Request Early Clock-Out
            </span>
            <button class="modal-close" onclick="document.getElementById('ep-early-modal')?.remove()">✕</button>
          </div>
          <div class="modal-body">
            <div style="background:rgba(245,158,11,0.08);border-radius:8px;padding:10px 14px;
              margin-bottom:14px;font-size:0.85rem;color:#92400e">
              ${Utils.esc(message || 'You are trying to clock out before the allowed time.')}
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="ep-early-reason" class="form-control" rows="3"
                placeholder="Why do you need to leave early? (min. 5 characters)"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('ep-early-modal')?.remove()">Cancel</button>
            <button class="btn btn-primary" id="ep-early-submit">Send Request</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal.firstElementChild);
    safeIcons();
    document.getElementById('ep-early-submit').addEventListener('click', async () => {
      const reason = document.getElementById('ep-early-reason').value.trim();
      if (reason.length < 5) return Toast.error('Reason required', 'Please enter at least 5 characters');
      const res = await API.post('/early-checkout', { reason });
      if (res?.success) {
        document.getElementById('ep-early-modal')?.remove();
        Toast.success('Request Sent', 'HR will review your early clock-out request. You can clock out once approved.');
      }
    });
  }

  /* Public wrappers — thin delegates to _doClockAction */
  async function startCheckIn()  {
    if (_onLeaveToday) return Toast.error('On Leave', 'You cannot clock in while on approved leave.');
    return _doClockAction('in');
  }
  async function startCheckOut() {
    if (_onLeaveToday) return Toast.error('On Leave', 'You cannot clock out while on approved leave.');
    return _doClockAction('out');
  }

  /* Optional breaks — no face check; the server only requires being clocked in. */
  async function _breakAction(kind) {
    const res = await API.post(`/attendance/break/${kind}`, {});
    if (!res?.success) return;   // API layer already shows the server's message
    Toast.success(kind === 'start' ? 'Break started ☕' : 'Back to work', res.message || '');
    await _loadTodayLog();
    _renderDashboard();
  }
  function startBreak() { return _breakAction('start'); }
  function endBreak()   { return _breakAction('end'); }

  /**
   * Fire-and-forget: log a failed face-verification attempt to the server
   * so administrators can audit unauthorized access attempts.
   */
  function _logFaceFail(reason, action) {
    if (!_employee?.id) return;
    API.post('/attendance/face-fail', {
      employee_id: _employee.id,
      reason,
      action,
    }).catch(() => { /* non-critical — never block the UI */ });
  }

  /**
   * Reverse geocode coordinates → human-readable address via OpenStreetMap Nominatim.
   * Free, no API key needed, rate-limited to 1 req/sec.
   */
  async function _reverseGeocode(lat, lng) {
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`;
      const res = await fetch(url, {
        headers: {
          'Accept-Language': 'en',
          'User-Agent': 'SmartAttend/1.0 (attendance tracking application)',
        },
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data?.display_name || null;
    } catch (_) {
      return null;
    }
  }

  /* ================================================================
     PRESENCE INTEGRITY  —  mid-shift verification & geofence monitoring
  ================================================================ */
  let _presenceTimer   = null;   // polls /presence/pending
  let _pingTimer       = null;   // foreground geofence ping
  let _presenceBusy    = false;  // a check modal is currently open
  let _pingIntervalMin = 0;

  function _startPresenceMonitor() {
    if (_presenceTimer) return;
    _pollPresence();
    _presenceTimer = setInterval(_pollPresence, 45000); // every 45s
    // Phones pause background pages, so the 45s timer stops while the app is
    // hidden. Check straight away when it comes back, and when a presence
    // notification arrives or is tapped (the service worker tells us).
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') _pollPresence();
    });
    navigator.serviceWorker?.addEventListener('message', e => {
      if (e.data?.type === 'sa-push' || e.data?.type === 'sa-push-open') _pollPresence();
    });
  }

  /* ── Presence alerts card (browser notifications) ─────────── */
  const ALERTS_DISMISS_KEY = 'sa_alerts_card_dismissed';

  async function _renderAlertsCard() {
    const slot = document.getElementById('ep-alerts-card');
    if (!slot || !_employee) return;
    let st;
    try { st = await PushAlerts.state(); } catch (_) { return; }
    if (st === 'on' || st === 'unavailable') { slot.innerHTML = ''; return; }
    if (st === 'off' && sessionStorage.getItem(ALERTS_DISMISS_KEY)) { slot.innerHTML = ''; return; }

    const copy = {
      off: ['Turn on presence alerts',
            'Get a notification on this phone when a presence check is due — even when SmartAttend is closed.'],
      'ios-install': ['Get presence alerts on iPhone',
            'Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>. Open SmartAttend from the new icon and turn alerts on there.'],
      blocked: ['Alerts are blocked',
            'Notifications for this site are blocked in your browser settings. Allow them, then reload this page.'],
      unsupported: ["This browser can't show alerts",
            "Keep SmartAttend open during your shift so you don't miss presence checks."],
    }[st];
    if (!copy) { slot.innerHTML = ''; return; }

    slot.innerHTML = `
      <div class="ep-alerts-card" role="region" aria-label="Presence alerts">
        <i data-lucide="${st === 'off' ? 'bell-ring' : 'bell-off'}" class="ep-alerts-icon"></i>
        <div class="ep-alerts-text">
          <strong>${copy[0]}</strong>
          <span>${copy[1]}</span>
        </div>
        ${st === 'off' ? `
          <div class="ep-alerts-actions">
            <button class="btn btn-primary btn-sm" id="ep-alerts-on">Turn on</button>
            <button class="btn btn-ghost btn-sm" id="ep-alerts-later">Not now</button>
          </div>` : ''}
      </div>`;
    safeIcons();

    document.getElementById('ep-alerts-later')?.addEventListener('click', () => {
      sessionStorage.setItem(ALERTS_DISMISS_KEY, '1');
      slot.innerHTML = '';
    });
    document.getElementById('ep-alerts-on')?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      let result;
      try { result = await PushAlerts.enable(); } catch (_) { result = 'off'; }
      if (result === 'on') {
        Toast.success('Alerts on', "We'll notify this phone when a presence check is due. Sending a test now…");
        PushAlerts.test();
      } else if (result === 'blocked') {
        Toast.warning('Alerts blocked', 'Allow notifications for this site in your browser settings.');
      } else {
        Toast.error('Alerts not turned on', 'Please try again.');
      }
      _renderAlertsCard();
    });
  }

  function _isClockedIn() {
    return !!(_todayLog && _todayLog.check_in && !_todayLog.check_out);
  }

  async function _pollPresence() {
    if (_presenceBusy) return;
    let res;
    try { res = await API.get('/presence/pending'); } catch (_) { return; }
    if (!res?.success) return;

    _pingIntervalMin = res.data.ping_interval || 0;
    _syncPingTimer();

    const checks = res.data.checks || [];
    if (checks.length) await _presentPresenceCheck(checks[0], !!res.data.require_face);
  }

  /* ── Layer 3/9: foreground geofence ping while clocked in ─────── */
  function _syncPingTimer() {
    const shouldPing = _pingIntervalMin > 0 && _isClockedIn();
    if (shouldPing && !_pingTimer) {
      _presencePing();
      _pingTimer = setInterval(_presencePing, _pingIntervalMin * 60000);
    } else if (!shouldPing && _pingTimer) {
      clearInterval(_pingTimer); _pingTimer = null;
    }
  }

  async function _presencePing() {
    if (!_isClockedIn()) { _syncPingTimer(); return; }
    let pos;
    try {
      pos = await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej,
          { timeout: 12000, enableHighAccuracy: true, maximumAge: 0 }));
    } catch (_) { return; }
    try {
      await API.post('/presence/ping', {
        latitude: pos.coords.latitude, longitude: pos.coords.longitude,
        location_accuracy: pos.coords.accuracy || null,
      });
    } catch (_) { /* silent — best-effort */ }
  }

  /* ── Layer 2/6: respond to a due presence check ───────────────── */
  async function _presentPresenceCheck(check, requireFace) {
    if (_presenceBusy) return;
    _presenceBusy = true;
    try {
      const choice = await _showPresenceModal(check);
      if (choice === 'verify')      await _doPresenceVerify(check, requireFace);
      else if (choice === 'defer')  await _doPresenceDefer(check);
      // dismissed/other → leave pending; next poll re-prompts until the window expires.
    } finally {
      _presenceBusy = false;
    }
  }

  function _showPresenceModal(check) {
    return new Promise(resolve => {
      document.getElementById('ep-presence-modal')?.remove();
      const isSpot = check.type === 'supervisor';
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="modal-overlay open" id="ep-presence-modal" style="z-index:21000">
          <div class="modal modal-sm" style="max-width:440px">
            <div class="modal-header">
              <span class="modal-title" style="display:flex;align-items:center;gap:8px">
                <i data-lucide="shield-check" style="width:18px;height:18px;color:var(--warning)"></i>
                Presence verification
              </span>
            </div>
            <div class="modal-body">
              <p style="font-size:0.9rem;margin-bottom:10px">
                ${isSpot
                  ? 'Your supervisor has requested an <strong>immediate</strong> presence check.'
                  : 'A quick presence check is required to confirm you are at work.'}
              </p>
              <p style="font-size:0.82rem;color:var(--text-muted)">
                Verify now. If you are on an approved break, meeting, or official errand, choose
                “On a break”.
              </p>
            </div>
            <div class="modal-footer" style="gap:8px">
              <button class="btn btn-secondary" id="ep-pc-defer">On a break / meeting</button>
              <button class="btn btn-primary" id="ep-pc-verify">
                <i data-lucide="camera" style="width:14px;height:14px"></i> Verify now
              </button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(wrap.firstElementChild);
      safeIcons();
      document.getElementById('ep-pc-verify').addEventListener('click', () => {
        document.getElementById('ep-presence-modal')?.remove(); resolve('verify');
      });
      document.getElementById('ep-pc-defer').addEventListener('click', () => {
        document.getElementById('ep-presence-modal')?.remove(); resolve('defer');
      });
    });
  }

  async function _doPresenceVerify(check, requireFace) {
    let face = null;
    if (requireFace) {
      if (!_employee._faceRegistered) {
        const d = await API.get(`/employees/${_employee.id}/face-descriptor`);
        if (d?.success && d.data?.registered) _employee._faceRegistered = true;
      }
      if (!_employee._faceRegistered) {
        return Toast.error('Face not registered', 'No facial profile found. Contact HR.');
      }
      const fr = await FaceRecognition.openVerification('Presence Verification');
      if (!fr) return;                       // dismissed → re-prompts next poll
      if (!fr.matched) { Toast.error('Verification failed', 'Face scan did not complete — please try again.'); return; }
      face = fr;
    }

    Busy.show('Confirming your presence…', 'Getting your location — allow GPS if asked');
    try {
    let pos = null;
    try {
      pos = await new Promise((res, rej) =>
        navigator.geolocation.getCurrentPosition(res, rej,
          { timeout: 15000, enableHighAccuracy: true, maximumAge: 0 }));
    } catch (_) {}
    if (!pos) { Toast.error('Location required', 'GPS is required to verify presence.'); return; }

    Busy.step('Checking your address…');
    const address = await _reverseGeocode(pos.coords.latitude, pos.coords.longitude).catch(() => null);
    Busy.step(face ? 'Verifying your face and location…' : 'Verifying your location…');
    const res = await API.post(`/presence/${check.id}/respond`, {
      latitude:         pos.coords.latitude,
      longitude:        pos.coords.longitude,
      location_accuracy: pos.coords.accuracy || null,
      location_address: address,
      // The server recognises the face in these photos itself (ArcFace).
      face_photo:       face?.photo || null,
      face_frames:      face?.frames || [],
    });
    if (res?.success) {
      if (res.data.status === 'passed') Toast.success('Verified', 'Presence confirmed — thank you.');
      else Toast.warning('Recorded', 'Response recorded (' + String(res.data.status).replace(/_/g, ' ') + ').');
    }
    } finally {
      Busy.hide();   // never leave the overlay up, whatever path we exit by
    }
  }

  async function _doPresenceDefer(check) {
    const reason = prompt('Briefly state your reason (e.g. lunch break, client meeting, official errand):');
    if (!reason || !reason.trim()) return;  // cancelled → re-prompts next poll
    const res = await API.post(`/presence/${check.id}/defer`, { reason: reason.trim() });
    if (res?.success) Toast.success('Deferred', 'This check was deferred and your supervisor was notified.');
  }

  /**
   * Show a confirmation modal with the captured GPS location and address
   * so the field worker can verify before submitting attendance.
   * Returns a Promise<boolean>.
   */
  function _showLocationConfirm(coords, address, accuracy, type) {
    return new Promise(resolve => {
      // Remove any existing confirmation
      document.getElementById('ep-loc-confirm')?.remove();

      const actionLabel = type === 'in' ? 'Clock In' : 'Clock Out';
      const modal = document.createElement('div');
      modal.innerHTML = `
        <div class="modal-overlay open" id="ep-loc-confirm" style="z-index:20000">
          <div class="modal modal-sm" style="max-width:420px">
            <div class="modal-header">
              <span class="modal-title" style="display:flex;align-items:center;gap:8px">
                <i data-lucide="map-pin" style="width:18px;height:18px;color:var(--primary)"></i>
                Confirm Location
              </span>
            </div>
            <div class="modal-body">
              <div style="background:rgba(59,130,246,0.06);border:1px solid rgba(59,130,246,0.2);
                border-radius:10px;padding:14px;margin-bottom:16px">
                <div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:8px">
                  📍 <strong>Your current location will be recorded with your attendance.</strong>
                </div>
                <div style="font-size:0.85rem;margin-bottom:6px">
                  <strong>GPS:</strong> ${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}
                  ${accuracy ? ` <span class="text-muted">(±${Math.round(accuracy)}m)</span>` : ''}
                </div>
                ${address ? `<div style="font-size:0.85rem;margin-bottom:6px">
                  <strong>Address:</strong> ${Utils.esc(address)}
                </div>` : `<div style="font-size:0.82rem;color:var(--text-muted)">
                  Address lookup unavailable — GPS coordinates will be saved.
                </div>`}
              </div>
              <div style="font-size:0.78rem;color:var(--text-muted)">
                This location is captured automatically and cannot be edited.
              </div>
            </div>
            <div class="modal-footer">
              <button class="btn btn-secondary" id="ep-loc-cancel">Cancel</button>
              <button class="btn btn-primary" id="ep-loc-proceed">
                <i data-lucide="check" style="width:14px;height:14px"></i> Confirm & ${actionLabel}
              </button>
            </div>
          </div>
        </div>`;

      document.body.appendChild(modal.firstElementChild);
      safeIcons();

      document.getElementById('ep-loc-proceed').addEventListener('click', () => {
        document.getElementById('ep-loc-confirm')?.remove();
        resolve(true);
      });
      document.getElementById('ep-loc-cancel').addEventListener('click', () => {
        document.getElementById('ep-loc-confirm')?.remove();
        resolve(false);
      });
    });
  }

  /* ================================================================
     NOTIFICATIONS PANEL
  ================================================================ */
  async function showNotifications() {
    /* toggle: if panel exists, remove it */
    const existing = document.getElementById('ep-notif-panel');
    if (existing) { existing.remove(); return; }

    const panel = document.createElement('div');
    panel.id = 'ep-notif-panel';
    panel.style.cssText = `
      position:fixed;top:60px;right:16px;width:340px;max-height:480px;
      background:var(--surface);border:1px solid var(--border);border-radius:12px;
      box-shadow:0 8px 32px rgba(0,0,0,.15);z-index:10000;
      overflow:hidden;display:flex;flex-direction:column`;

    panel.innerHTML = `
      <div style="padding:12px 16px;border-bottom:1px solid var(--border);
                  display:flex;align-items:center;justify-content:space-between">
        <div style="font-weight:700;font-size:0.95rem">Notifications</div>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn btn-ghost btn-sm" style="font-size:0.75rem"
            onclick="EmployeePortal._markAllRead()">Mark all read</button>
          <button onclick="document.getElementById('ep-notif-panel')?.remove()"
            style="background:none;border:none;cursor:pointer;
                   color:var(--text-muted);font-size:1.1rem;line-height:1">✕</button>
        </div>
      </div>
      <div id="ep-notif-list" style="overflow-y:auto;flex:1;padding:8px">
        <div class="text-center text-muted" style="padding:24px">
          <div class="spinner" style="margin:0 auto 8px"></div> Loading…
        </div>
      </div>`;

    document.body.appendChild(panel);

    const data  = await API.get('/notifications?per_page=20');
    const items = data?.data || [];
    const list  = document.getElementById('ep-notif-list');
    if (!list) return;

    list.innerHTML = items.length
      ? items.map(n => `
          <div class="ep-notif-item${n.read_at ? '' : ' ep-notif-unread'}" data-id="${n.id}">
            <div class="ep-notif-dot${n.read_at ? '' : ' active'}"></div>
            <div style="flex:1;min-width:0">
              <div style="font-size:0.85rem;font-weight:${n.read_at ? 400 : 600}">${n.title || 'Notification'}</div>
              <div style="font-size:0.78rem;color:var(--text-muted);margin-top:2px">${n.message || ''}</div>
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:4px">${Utils.timeAgo(n.created_at)}</div>
            </div>
            ${!n.read_at ? `<button class="btn btn-ghost btn-sm" style="font-size:0.72rem;white-space:nowrap;flex-shrink:0"
              onclick="EmployeePortal._markRead(${n.id},this)">Read</button>` : ''}
          </div>`).join('')
      : `<div class="text-center text-muted" style="padding:32px">
           <div style="font-size:2rem;margin-bottom:8px">🔔</div>
           No notifications
         </div>`;

    /* update badge */
    const unread = items.filter(n => !n.read_at).length;
    const badge  = document.getElementById('ep-notif-badge');
    if (badge) { badge.textContent = unread; badge.style.display = unread ? '' : 'none'; }

    /* close on outside click */
    setTimeout(() => {
      document.addEventListener('click', function closeHandler(e) {
        if (!panel.contains(e.target) && !e.target.closest('[onclick*="showNotifications"]')) {
          panel.remove();
          document.removeEventListener('click', closeHandler);
        }
      });
    }, 100);
  }

  async function _markRead(id, btn) {
    const data = await API.patch(`/notifications/${id}/read`, {});
    if (data?.success) {
      const item = btn?.closest('.ep-notif-item');
      item?.classList.remove('ep-notif-unread');
      item?.querySelector('.ep-notif-dot')?.classList.remove('active');
      btn?.remove();
    }
  }

  async function _markAllRead() {
    const data = await API.post('/notifications/read-all', {});
    if (data?.success) {
      document.querySelectorAll('#ep-notif-panel .ep-notif-unread')
        .forEach(el => el.classList.remove('ep-notif-unread'));
      document.querySelectorAll('#ep-notif-panel .ep-notif-dot.active')
        .forEach(el => el.classList.remove('active'));
      document.querySelectorAll('#ep-notif-panel [onclick*="_markRead"]')
        .forEach(el => el.remove());
      const badge = document.getElementById('ep-notif-badge');
      if (badge) badge.style.display = 'none';
    }
  }

  /* ================================================================
     PUBLIC API
  ================================================================ */
  /* ── Correction modal helpers (called from inline onclick) ── */
  let _corrDateBlocked = false;   // set to true when date has a valid clock-in

  function openCorrModal() {
    _corrDateBlocked = false;
    document.getElementById('ep-corr-date').value   = '';
    document.getElementById('ep-corr-in').value     = '';
    document.getElementById('ep-corr-out').value    = '';
    document.getElementById('ep-corr-reason').value = '';
    const statusEl = document.getElementById('ep-corr-date-status');
    if (statusEl) { statusEl.style.display = 'none'; statusEl.innerHTML = ''; }
    const btn = document.getElementById('ep-corr-submit-btn');
    if (btn) { btn.disabled = false; btn.textContent = 'Submit Request'; }
    document.getElementById('ep-corr-modal').classList.add('open');
    safeIcons();
  }

  async function checkCorrDate(date) {
    const statusEl = document.getElementById('ep-corr-date-status');
    const submitBtn = document.getElementById('ep-corr-submit-btn');
    if (!statusEl || !date || !_employee?.id) return;

    // Reset
    _corrDateBlocked = false;
    statusEl.style.display = 'none';
    statusEl.innerHTML = '';
    if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Submit Request'; }

    // Show loading indicator
    statusEl.style.display = 'block';
    statusEl.innerHTML = `<span class="text-muted text-sm">Checking attendance record…</span>`;

    const res = await API.getWithParams(`/attendance/employee/${_employee.id}`, { from: date, to: date, limit: 1 });
    const log = res?.success && res.data?.length ? res.data[0] : null;

    if (!log || !log.check_in) {
      // No record for this date — correction is appropriate
      statusEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;
          background:rgba(34,197,94,0.08);border:1px solid rgba(34,197,94,0.25);
          border-radius:8px;font-size:0.82rem;color:#166534">
          <span style="font-size:1rem">✅</span>
          <div>
            <strong>No clock-in found for this date.</strong>
            You can submit a correction to add your attendance record.
          </div>
        </div>`;
      return;
    }

    // Record exists — check the status
    const checkInTime  = Utils.formatTime(log.check_in);
    const checkOutTime = log.check_out ? Utils.formatTime(log.check_out) : null;
    const status       = log.status;

    if (log.check_in && !log.check_out && status !== 'absent') {
      // Clocked in but never clocked out — this IS a valid correction case
      // (a missing check-out), not a duplicate. Pre-fill the known check-in
      // so the request reads clearly as a clock-out correction.
      const inField = document.getElementById('ep-corr-in');
      if (inField && !inField.value) inField.value = new Date(log.check_in).toTimeString().slice(0, 5);

      statusEl.innerHTML = `
        <div style="display:flex;gap:10px;padding:10px 14px;
          background:rgba(79,108,247,0.07);border:1px solid rgba(79,108,247,0.25);
          border-radius:8px;font-size:0.82rem">
          <span style="font-size:1.1rem;flex-shrink:0">🕒</span>
          <div>
            <div style="font-weight:700;color:#3730a3;margin-bottom:2px">
              Clock-Out Correction
            </div>
            <div style="color:#4338ca">
              You clocked in at <strong>${checkInTime}</strong> but never clocked out.
              Enter the correct clock-out time below and submit.
            </div>
          </div>
        </div>`;
      return;
    }

    if (log.check_in && log.check_out && status !== 'absent') {
      // Fully recorded already — block submission
      _corrDateBlocked = true;
      if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Cannot Submit'; }

      statusEl.innerHTML = `
        <div style="display:flex;gap:10px;padding:10px 14px;
          background:rgba(239,68,68,0.07);border:1px solid rgba(239,68,68,0.3);
          border-radius:8px;font-size:0.82rem">
          <span style="font-size:1.1rem;flex-shrink:0">🚫</span>
          <div>
            <div style="font-weight:700;color:#991b1b;margin-bottom:2px">
              Attendance already recorded for this date
            </div>
            <div style="color:#7f1d1d">
              Clock-in: <strong>${checkInTime}</strong>
              &nbsp;•&nbsp; Clock-out: <strong>${checkOutTime}</strong>
              &nbsp;•&nbsp; Status: <strong>${status}</strong>
            </div>
            <div style="margin-top:6px;color:#92400e;font-size:0.78rem">
              If this time is incorrect, please contact HR directly to request a manual correction.
            </div>
          </div>
        </div>`;
    }
  }

  function closeCorrModal() {
    document.getElementById('ep-corr-modal')?.classList.remove('open');
  }

  function setCorrFilter(status, btn) {
    _epCorrFilter = status;
    document.querySelectorAll('#ep-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    _loadCorrTable();
  }

  async function submitCorr() {
    const date   = document.getElementById('ep-corr-date').value;
    const reason = document.getElementById('ep-corr-reason').value.trim();
    const inTime = document.getElementById('ep-corr-in').value;
    const outTime= document.getElementById('ep-corr-out').value;

    if (!date)   return Toast.error('Required', 'Please select the date');
    if (_corrDateBlocked) return Toast.error('Not Allowed', 'You already have a clock-in for this date. Contact HR directly if the time is wrong.');
    if (reason.length < 10) return Toast.error('Required', 'Reason must be at least 10 characters');

    const fmt = (d, t) => t ? `${d} ${t}:00` : null;
    const body = {
      correction_date:     date,
      reason,
      requested_check_in:  fmt(date, inTime),
      requested_check_out: fmt(date, outTime),
    };

    const btn = document.getElementById('ep-corr-submit-btn');
    btn.textContent = 'Submitting…'; btn.disabled = true;

    const res = await API.post('/corrections', body);

    btn.textContent = 'Submit Request'; btn.disabled = false;

    if (res?.success) {
      closeCorrModal();
      Toast.success('Submitted', 'Your correction request has been sent to HR for review');
      _loadCorrTable();
    }
  }

  /* ================================================================
     FIELD WORK  — request temporary permission to clock in off-site
  ================================================================ */
  let _epFieldFilter = 'all';
  let _epFieldRespondId = null;

  async function _renderField() {
    const content = document.getElementById('ep-content');
    if (!content) return;
    const today = new Date().toISOString().split('T')[0];

    content.innerHTML = `
      <div class="page-header" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px">
        <div>
          <h1 class="page-title">Field Work</h1>
          <p class="page-subtitle">Request permission to clock in/out from outside the office</p>
        </div>
        <button class="btn btn-primary" onclick="EmployeePortal.openFieldModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> Request Field Attendance
        </button>
      </div>

      <div style="background:rgba(79,108,247,0.07);border:1px solid rgba(79,108,247,0.2);
        border-radius:10px;padding:14px 16px;margin-bottom:20px;display:flex;gap:12px;align-items:flex-start">
        <i data-lucide="info" style="width:18px;height:18px;color:var(--primary);flex-shrink:0;margin-top:1px"></i>
        <div style="font-size:0.875rem">
          <strong>How it works:</strong> If you'll be working away from your normal location for a day,
          request approval here. Once HR approves, you'll be able to clock in/out from the field for the
          approved date — your GPS location, address and photo are recorded for verification.
        </div>
      </div>

      <div class="tabs" style="margin-bottom:16px">
        <button class="tab-btn active" onclick="EmployeePortal.setFieldFilter('all',this)">All</button>
        <button class="tab-btn" onclick="EmployeePortal.setFieldFilter('pending',this)">Pending</button>
        <button class="tab-btn" onclick="EmployeePortal.setFieldFilter('approved',this)">Approved</button>
        <button class="tab-btn" onclick="EmployeePortal.setFieldFilter('rejected',this)">Rejected</button>
      </div>

      <div class="card" id="ep-field-card">
        <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
      </div>

      <!-- Request Modal -->
      <div class="modal-overlay" id="ep-field-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Request Field Attendance</span>
            <button class="modal-close" onclick="EmployeePortal.closeFieldModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" id="ep-field-date" class="form-control" min="${today}">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Start Time <span class="required">*</span></label>
                <input type="time" id="ep-field-start" class="form-control">
              </div>
              <div class="form-group">
                <label class="form-label">End Time <span class="required">*</span></label>
                <input type="time" id="ep-field-end" class="form-control">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Expected Work Location <span class="required">*</span></label>
              <input type="text" id="ep-field-location" class="form-control"
                placeholder="e.g. Client site — 12 Marina Road, Lagos">
            </div>
            <div class="form-group">
              <label class="form-label">Reason for Field Assignment <span class="required">*</span></label>
              <textarea id="ep-field-reason" class="form-control" rows="3"
                placeholder="e.g. On-site client meeting and equipment installation (min. 10 characters)"></textarea>
            </div>
            <div class="form-group">
              <label class="form-label">Supporting Notes <span class="text-muted text-xs">(optional)</span></label>
              <textarea id="ep-field-notes" class="form-control" rows="2"
                placeholder="Any extra details for your approver…"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeePortal.closeFieldModal()">Cancel</button>
            <button class="btn btn-primary" id="ep-field-submit-btn" onclick="EmployeePortal.submitField()">Submit Request</button>
          </div>
        </div>
      </div>

      <!-- Respond-to-info Modal -->
      <div class="modal-overlay" id="ep-field-respond-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Provide Additional Information</span>
            <button class="modal-close" onclick="EmployeePortal.closeFieldRespond()">✕</button>
          </div>
          <div class="modal-body">
            <div id="ep-field-respond-note" style="background:rgba(245,158,11,0.08);border-radius:8px;
              padding:10px 12px;margin-bottom:14px;font-size:0.85rem"></div>
            <div class="form-group">
              <label class="form-label">Your Response <span class="required">*</span></label>
              <textarea id="ep-field-respond-text" class="form-control" rows="3"
                placeholder="Provide the information HR requested…"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeePortal.closeFieldRespond()">Cancel</button>
            <button class="btn btn-primary" onclick="EmployeePortal.submitFieldRespond()">Submit</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    _epFieldFilter = 'all';
    await _loadFieldTable();
  }

  async function _loadFieldTable() {
    const params = { limit: 30 };
    if (_epFieldFilter !== 'all') params.status = _epFieldFilter;
    const res  = await API.getWithParams('/field-attendance', params);
    const card = document.getElementById('ep-field-card');
    if (!card) return;

    if (!res?.success || !res.data.length) {
      card.innerHTML = `
        <div class="empty-state" style="padding:40px">
          <div class="empty-state-icon">🗺️</div>
          <h3>No field attendance requests</h3>
          <p class="text-muted text-sm">Use “Request Field Attendance” to submit one</p>
        </div>`;
      return;
    }

    const badge = s => ({
      pending:        '<span class="badge badge-leave">⏳ Pending</span>',
      approved:       '<span class="badge badge-present">✅ Approved</span>',
      rejected:       '<span class="badge badge-absent">❌ Rejected</span>',
      info_requested: '<span class="badge" style="background:rgba(245,158,11,0.15);color:#92400e">ℹ️ Info Requested</span>',
      cancelled:      '<span class="badge" style="background:var(--border-light);color:var(--text-muted)">Cancelled</span>',
    })[s] || s;

    card.innerHTML = `<div style="display:flex;flex-direction:column;gap:0">
      ${res.data.map(r => {
        const win = `${(r.start_time||'').slice(0,5)} – ${(r.end_time||'').slice(0,5)}`;
        const canCancel  = ['pending','info_requested'].includes(r.status);
        const canRespond = r.status === 'info_requested';
        return `
        <div style="padding:14px 18px;border-bottom:1px solid var(--border-light)">
          <div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start">
            <div style="min-width:0">
              <div style="font-weight:700">${Utils.formatDate(r.request_date)} <span class="text-muted" style="font-weight:500">• ${win}</span></div>
              <div style="font-size:0.85rem;margin-top:3px"><i data-lucide="map-pin" style="width:13px;height:13px;vertical-align:-2px"></i> ${Utils.esc(r.expected_location)}</div>
              <div style="font-size:0.82rem;color:var(--text-muted);margin-top:4px">${Utils.esc(r.reason)}</div>
              ${r.review_note ? `<div style="font-size:0.8rem;margin-top:6px;background:rgba(245,158,11,0.08);border-radius:6px;padding:6px 10px">
                <strong>HR note:</strong> ${Utils.esc(r.review_note)}</div>` : ''}
            </div>
            <div style="flex-shrink:0;text-align:right">${badge(r.status)}</div>
          </div>
          ${(canCancel || canRespond) ? `<div style="display:flex;gap:8px;margin-top:10px;justify-content:flex-end">
            ${canRespond ? `<button class="btn btn-ghost btn-sm" style="color:var(--primary)"
              onclick="EmployeePortal.openFieldRespond(${r.id})">
              <i data-lucide="message-square" style="width:13px;height:13px"></i> Provide Info</button>` : ''}
            ${canCancel ? `<button class="btn btn-ghost btn-sm" style="color:var(--danger)"
              onclick="EmployeePortal.cancelField(${r.id})">
              <i data-lucide="x" style="width:13px;height:13px"></i> Cancel</button>` : ''}
          </div>` : ''}
        </div>`;
      }).join('')}
    </div>`;
    safeIcons();
  }

  function setFieldFilter(status, btn) {
    _epFieldFilter = status;
    document.querySelectorAll('#ep-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    _loadFieldTable();
  }

  function openFieldModal() {
    ['ep-field-date','ep-field-start','ep-field-end','ep-field-location','ep-field-reason','ep-field-notes']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('ep-field-modal').classList.add('open');
    safeIcons();
  }
  function closeFieldModal() { document.getElementById('ep-field-modal')?.classList.remove('open'); }

  async function submitField() {
    const date     = document.getElementById('ep-field-date').value;
    const start    = document.getElementById('ep-field-start').value;
    const end      = document.getElementById('ep-field-end').value;
    const location = document.getElementById('ep-field-location').value.trim();
    const reason   = document.getElementById('ep-field-reason').value.trim();
    const notes    = document.getElementById('ep-field-notes').value.trim();

    if (!date)               return Toast.error('Required', 'Please select the date');
    if (!start || !end)      return Toast.error('Required', 'Please set the start and end time');
    if (end <= start)        return Toast.error('Invalid', 'End time must be after start time');
    if (location.length < 3) return Toast.error('Required', 'Please enter the expected work location');
    if (reason.length < 10)  return Toast.error('Required', 'Reason must be at least 10 characters');

    const btn = document.getElementById('ep-field-submit-btn');
    btn.disabled = true; btn.textContent = 'Submitting…';

    const res = await API.post('/field-attendance', {
      request_date: date, start_time: start, end_time: end,
      expected_location: location, reason, notes: notes || undefined,
    });

    btn.disabled = false; btn.textContent = 'Submit Request';

    if (res?.success) {
      closeFieldModal();
      Toast.success('Submitted', 'Your field attendance request has been sent to HR for approval');
      _loadFieldTable();
    }
  }

  async function cancelField(id) {
    if (!confirm('Cancel this field attendance request?')) return;
    const res = await API.patch(`/field-attendance/${id}/cancel`, {});
    if (res?.success) { Toast.success('Cancelled', 'Request cancelled'); _loadFieldTable(); }
  }

  function openFieldRespond(id) {
    _epFieldRespondId = id;
    const row = null; // note text fetched from the rendered row
    const noteEl = document.getElementById('ep-field-respond-note');
    // Pull the HR note from the current list data if available
    if (noteEl) noteEl.innerHTML = '<i data-lucide="info" style="width:13px;height:13px;vertical-align:-2px"></i> HR has asked for more information about this request. Please respond below.';
    document.getElementById('ep-field-respond-text').value = '';
    document.getElementById('ep-field-respond-modal').classList.add('open');
    safeIcons();
  }
  function closeFieldRespond() { document.getElementById('ep-field-respond-modal')?.classList.remove('open'); }

  async function submitFieldRespond() {
    const notes = document.getElementById('ep-field-respond-text').value.trim();
    if (notes.length < 3) return Toast.error('Required', 'Please enter your response');
    const res = await API.patch(`/field-attendance/${_epFieldRespondId}/respond`, { notes });
    if (res?.success) {
      closeFieldRespond();
      Toast.success('Submitted', 'Your response has been sent back to HR for review');
      _loadFieldTable();
    }
  }

  /* ================================================================
     ANNOUNCEMENTS PAGE
  ================================================================ */
  let _announcements = [];

  async function _renderAnnouncements() {
    const content = document.getElementById('ep-content');
    if (!content) return;
    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Announcements</h1>
          <p class="page-subtitle">Updates and notices from your organization</p>
        </div>
      </div>
      <div id="ep-ann-list">
        <div style="display:flex;align-items:center;justify-content:center;height:180px">
          <div class="spinner"></div>
        </div>
      </div>`;

    const res = await API.get('/announcements').catch(() => null);
    const wrap = document.getElementById('ep-ann-list');
    if (!res?.success) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><h3>Couldn't load announcements</h3>
        <button class="btn btn-secondary btn-sm" style="margin-top:8px" onclick="EmployeePortal.navigate('announcements')">Retry</button></div>`;
      return;
    }
    _announcements = res.data?.announcements || [];
    if (!_announcements.length) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">📢</div><h3>No announcements</h3><p class="text-muted text-sm">You're all caught up</p></div>`;
      return;
    }

    const priorityColor = { high: '#EF4444', normal: '#4F6CF7', low: '#9CA3AF' };
    wrap.innerHTML = `<div style="display:flex;flex-direction:column;gap:12px">
      ${_announcements.map(a => {
        const color = priorityColor[a.priority] || priorityColor.normal;
        const isRead = !!a.is_read;
        return `
        <div class="card" style="border-left:3px solid ${color};${isRead ? 'opacity:0.75' : ''}">
          <div class="card-body" style="padding:16px 18px">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
              <div style="font-weight:700;font-size:0.95rem">${Utils.esc(a.title)}</div>
              ${isRead ? '' : '<span class="badge badge-primary" style="flex-shrink:0">New</span>'}
            </div>
            <div style="font-size:0.85rem;color:var(--text-secondary);margin-top:6px;white-space:pre-wrap">${Utils.esc(a.body || a.message || '')}</div>
            <div style="font-size:0.72rem;color:var(--text-muted);margin-top:10px">${Utils.formatDate(a.created_at)}</div>
          </div>
        </div>`;
      }).join('')}
    </div>`;

    // Mark unread ones as read
    const unread = _announcements.filter(a => !a.is_read);
    unread.forEach(a => API.post(`/announcements/${a.id}/read`, {}).catch(() => {}));
    const badge = document.getElementById('ep-ann-badge');
    if (badge) badge.style.display = 'none';
  }

  async function _loadAnnouncementBadge() {
    const res = await API.get('/announcements').catch(() => null);
    if (!res?.success) return;
    const unread = (res.data?.announcements || []).filter(a => !a.is_read).length;
    const badge = document.getElementById('ep-ann-badge');
    if (badge) { badge.textContent = unread; badge.style.display = unread > 0 ? '' : 'none'; }
  }

  /* ================================================================
     PAYSLIPS PAGE
  ================================================================ */
  async function _renderPayslips() {
    const content = document.getElementById('ep-content');
    if (!content) return;
    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Payslips</h1>
          <p class="page-subtitle">Download your monthly payslips</p>
        </div>
      </div>
      <div class="card">
        <div class="table-wrapper" id="ep-payslip-table">
          <div style="text-align:center;padding:32px"><div class="spinner" style="margin:0 auto"></div></div>
        </div>
      </div>`;

    const res = await API.get('/payslips').catch(() => null);
    const wrap = document.getElementById('ep-payslip-table');
    if (!res?.success) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">⚠️</div><h3>Couldn't load payslips</h3></div>`;
      return;
    }
    const rows = res.data || [];
    if (!rows.length) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🧾</div><h3>No payslips yet</h3><p class="text-muted text-sm">HR will upload them here when ready</p></div>`;
      return;
    }
    wrap.innerHTML = `<table>
      <thead><tr><th>Period</th><th>Uploaded</th><th></th></tr></thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td><strong>${Utils.esc(r.period || r.period_label || '')}</strong></td>
            <td class="text-muted">${Utils.formatDate(r.created_at)}</td>
            <td><button class="btn btn-secondary btn-sm" onclick="EmployeePortal.downloadPayslip(${r.id})">
              <i data-lucide="download" style="width:14px;height:14px"></i> Download</button></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
    safeIcons();
  }

  function downloadPayslip(id) {
    const token = API.getToken();
    const url = `/Attendance/api/index.php?_path=/payslips/${id}/download&_token=${encodeURIComponent(token || '')}`;
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  return {
    init,
    navigate,
    toggleSidebar,
    openMobileSidebar,
    closeMobileSidebar,
    toggleUserMenu,
    startCheckIn,
    startCheckOut,
    startBreak,
    endBreak,
    exportAttendance,
    submitLeave,
    updateLeaveEndDate,
    cancelLeave,
    openReviseLeave,
    closeReviseLeave,
    updateReviseDays,
    submitReviseLeave,
    openTeamReview,
    closeTeamReview,
    confirmTeamReview,
    changePassword,
    showNotifications,
    _markRead,
    _markAllRead,
    _renderAttendance,   // called by pagination onclick
    openCorrModal,
    closeCorrModal,
    checkCorrDate,
    setCorrFilter,
    submitCorr,
    /* ── Field work ── */
    setFieldFilter,
    openFieldModal,
    closeFieldModal,
    submitField,
    cancelField,
    openFieldRespond,
    closeFieldRespond,
    submitFieldRespond,
    /* ── Early clock-out ── */
    submitEarlyCheckout: _submitEarlyCheckout,
    cancelEarlyCheckout: _cancelEarlyCheckout,
    /* ── Announcements / Payslips ── */
    downloadPayslip,
  };

})();
