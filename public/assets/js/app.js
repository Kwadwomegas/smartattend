/* ============================================================
   SmartAttend — App Shell & Router
============================================================ */

const App = {
  currentPage: 'dashboard',
  sidebarCollapsed: false,
  charts: {},

  init() {
    const user = AuthModule.getUser();
    if (!user) return;

    // Populate header user info
    document.getElementById('user-name').textContent =
      user.employee ? `${user.employee.first_name} ${user.employee.last_name}` : user.email.split('@')[0];
    document.getElementById('user-role').textContent = user.role.replace('_', ' ');
    const initials = Utils.getInitials(
      user.employee ? `${user.employee.first_name} ${user.employee.last_name}` : user.email
    );
    const avatarEl = document.getElementById('user-avatar');
    if (user.employee?.photo) {
      avatarEl.innerHTML = `<img src="/Attendance/${user.employee.photo}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
    } else {
      avatarEl.textContent = initials;
    }

    // Live clock
    this.updateClock();
    setInterval(() => this.updateClock(), 60000);

    // Role-based nav
    this.filterNavByRole(user.role);

    // Nav click handlers
    document.querySelectorAll('.nav-item[data-page]').forEach(btn => {
      btn.addEventListener('click', () => this.navigate(btn.dataset.page));
    });

    // Close dropdowns on outside click
    document.addEventListener('click', (e) => {
      if (!e.target.closest('.dropdown')) {
        document.querySelectorAll('.dropdown-menu').forEach(m => m.classList.remove('open'));
      }
    });

    // Responsive: show mobile menu btn
    this.handleResize();
    window.addEventListener('resize', () => this.handleResize());

    // Navigate to dashboard (or deep-link page from PWA shortcut ?action=)
    // Init offline queue (registers online/offline listeners)
    OfflineQueue.init();

    const pwaAction = new URLSearchParams(window.location.search).get('action');
    const validPages = ['dashboard', 'attendance', 'employees', 'leaves', 'branches', 'departments', 'shifts', 'analytics', 'reports', 'corrections', 'field-attendance', 'early-checkout', 'presence', 'rewards', 'settings', 'announcements', 'payslips', 'webhooks', 'scheduled-reports', 'devices'];
    this.navigate(validPages.includes(pwaAction) ? pwaAction : 'dashboard');

    // Load dashboard stats in bg
    setTimeout(() => this.loadNotifBadge(), 500);

    // Pre-warm face recognition models so clock-in opens instantly
    (window.requestIdleCallback || (cb => setTimeout(cb, 800)))(
      () => FaceRecognition.loadModels()
    );

    // Show clock-in button for non-employee staff who also have an employee record
    if (user.employee?.id) {
      this._selfEmployee = user.employee;
      this._refreshAdminClockBtn();
    }

    safeIcons();
  },

  /* ── Self clock-in/out for admin/HR/supervisor staff ──────────────── */
  _selfEmployee: null,  // employee record of the logged-in admin user

  async _refreshAdminClockBtn() {
    const btn = document.getElementById('admin-clock-btn');
    if (!btn || !this._selfEmployee?.id) return;

    const today = new Date().toISOString().slice(0, 10);
    const res   = await API.getWithParams(
      `/attendance/employee/${this._selfEmployee.id}`,
      { from: today, to: today, limit: 1 }
    ).catch(() => null);

    const log          = res?.data?.[0] || null;
    const checkedIn    = log?.check_in  && !log?.check_out;
    const dayComplete  = log?.check_in  &&  log?.check_out;

    const icon  = document.getElementById('admin-clock-icon');
    const label = document.getElementById('admin-clock-label');

    if (dayComplete) {
      btn.style.display = 'none';   // shift done — hide the button
      return;
    }

    btn.style.display = '';
    if (checkedIn) {
      btn.style.background    = 'linear-gradient(135deg,#EF4444,#F97316)';
      icon.setAttribute('data-lucide', 'log-out');
      label.textContent = 'Clock Out';
    } else {
      btn.style.background    = '';   // default primary gradient
      icon.setAttribute('data-lucide', 'log-in');
      label.textContent = 'Clock In';
    }
    safeIcons();
  },

  async selfClockAction() {
    const emp = this._selfEmployee;
    if (!emp?.id) return;

    // Always fetch the descriptor live — do NOT rely on the cached user.employee.face_registered
    // flag which was set at login and won't reflect registrations done in the same session.
    // (Only asks whether a face is registered — recognition itself runs on the server.)
    if (!emp._faceRegistered) {
      const descRes = await API.get(`/employees/${emp.id}/face-descriptor`);
      if (!descRes?.success || !descRes.data?.registered) {
        return Toast.error(
          'Face Not Registered',
          descRes?.message || 'No facial profile found. Please ask HR to register your face before clocking in.'
        );
      }
      emp._faceRegistered = true;
    }

    // Determine action
    const today = new Date().toISOString().slice(0, 10);
    const logRes = await API.getWithParams(
      `/attendance/employee/${emp.id}`, { from: today, to: today, limit: 1 }
    ).catch(() => null);
    const todayLog  = logRes?.data?.[0] || null;
    const isClockIn = !todayLog?.check_in;
    const endpoint  = isClockIn ? '/attendance/check-in' : '/attendance/check-out';
    const title     = isClockIn ? 'Clock In — Face Scan' : 'Clock Out — Face Scan';

    const faceResult = await FaceRecognition.openVerification(title);
    if (!faceResult) return;

    if (!faceResult.matched) {
      const msgs = {
        no_face:        'No face detected. Please position your face properly in front of the camera.',
        no_match:       'Face not recognized. You are not authorized to use this account.',
        multiple_faces: 'Multiple faces detected. Only one person should appear in the camera.',
        poor_quality:   'Image quality is too low. Please improve lighting and try again.',
        liveness_failed:'Liveness verification failed. Please use a live face and try again.',
        timeout:        'Face could not be verified within 15 seconds. Please try again.',
      };
      const reason = faceResult.reason || 'no_match';
      Toast.error('Verification Failed', msgs[reason] || 'Face verification failed.');
      API.post('/attendance/face-fail', { employee_id: emp.id, reason, action: isClockIn ? 'check_in' : 'check_out' })
        .catch(() => {});

      // Clear cached descriptor so next attempt re-fetches from DB
      // (handles HR re-registration while user is still logged in)
      if (reason === 'no_match' || reason === 'timeout') {
        emp._faceRegistered = false;
      }
      return;
    }

    const busyTitle = isClockIn ? 'Clocking you in…' : 'Clocking you out…';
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
    } catch (_) {}

    if (!coords) {
      return Toast.error('Location required', 'GPS access is required to clock ' + (isClockIn ? 'in' : 'out'));
    }

    // Field worker location address
    let locationAddress = null;
    if (emp.is_field_worker) {
      Busy.step('Checking your address…');
      try {
        const geoUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${coords.lat}&lon=${coords.lng}&zoom=18&addressdetails=1`;
        const geoRes = await fetch(geoUrl, {
          headers: {
            'Accept-Language': 'en',
            'User-Agent': 'SmartAttend/1.0 (attendance tracking application)',
          },
        });
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          locationAddress = geoData?.display_name || null;
        }
      } catch (_) {}
    }

    const payload = {
      employee_id:     emp.id,
      latitude:        coords.lat,
      longitude:       coords.lng,
      // The server recognises the face in these photos itself (ArcFace).
      face_photo:      faceResult.photo,
      face_frames:     faceResult.frames || [],
    };
    if (emp.is_field_worker) {
      if (locationAddress) payload.location_address = locationAddress;
      if (locationAccuracy) payload.location_accuracy = locationAccuracy;
    }

    Busy.step('Verifying your face and location…');
    const data = await API.post(endpoint, payload, { quiet: true });

    if (data?.success) {
      const at = Utils.formatTime(new Date().toISOString());
      Busy.success(isClockIn ? 'Clocked in' : 'Clocked out',
        data.message || `Recorded at ${at}`);
      this._refreshAdminClockBtn();
    } else {
      ClockErrors.show(data, isClockIn);   // red X + reason (zone, face, …)
    }
    } finally {
      Busy.hide();   // never leave the overlay up, whatever path we exit by
    }
  },

  updateClock() {
    const now = new Date();
    document.getElementById('header-date').textContent =
      now.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  },

  filterNavByRole(role) {
    // Define what each role CANNOT see in the admin sidebar.
    // Employees never reach this interface (they get the portal), so
    // we only need rules for supervisor, hr_manager, and org_admin.
    const restricted = {
      // Supervisors: monitor their team only — no config or HR tools
      supervisor: ['employees', 'branches', 'departments', 'shifts', 'analytics', 'reports', 'settings', 'field-attendance', 'early-checkout', 'rewards', 'devices'],
      // NB: 'presence' is intentionally NOT restricted for supervisors — they run spot checks.
      // HR Managers: full operational access, no org config
      hr_manager: [],
      // Org admins / super admins: unrestricted
    };

    const hidden = restricted[role] || [];
    document.querySelectorAll('.nav-item[data-page]').forEach(btn => {
      btn.style.display = hidden.includes(btn.dataset.page) ? 'none' : '';
    });

    // Webhooks & Scheduled Reports are admin/org-owner only
    const adminOnly = ['webhooks', 'scheduled-reports'];
    const isAdmin = ['org_admin', 'super_admin'].includes(role);
    adminOnly.forEach(page => {
      const el = document.querySelector(`.nav-item[data-page="${page}"]`);
      if (el) el.style.display = isAdmin ? '' : 'none';
    });

    // Supervisors land on attendance, not dashboard
    if (role === 'supervisor') {
      this.navigate('attendance');
    }
  },

  navigate(page) {
    this.currentPage = page;
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    const activeBtn = document.querySelector(`.nav-item[data-page="${page}"]`);
    if (activeBtn) activeBtn.classList.add('active');

    const titles = {
      dashboard:   'Dashboard',
      attendance:  'Attendance',
      employees:   'Employees',
      leaves:      'Leave Management',
      branches:    'Branches',
      departments: 'Departments',
      shifts:      'Shifts',
      analytics:   'Analytics',
      reports:     'Reports',
      corrections: 'Attendance Corrections',
      'field-attendance': 'Field Attendance Requests',
      'early-checkout': 'Early Clock-Out Requests',
      presence:    'Presence Integrity',
      rewards:     'Rewards & Recognition',
      settings:    'Settings',
      announcements:      'Announcements',
      payslips:           'Payslips',
      webhooks:           'Webhook Integrations',
      'scheduled-reports':'Scheduled Reports',
      devices:            'Attendance Terminals',
    };
    document.getElementById('page-title-text').textContent = titles[page] || page;

    this.closeMobileSidebar();
    this.renderPage(page);
  },

  renderPage(page) {
    const content = document.getElementById('page-content');
    content.innerHTML = '<div class="loading-state"><div class="spinner"></div><p>Loading…</p></div>';

    const modules = {
      dashboard:   () => DashboardModule.render(),
      attendance:  () => AttendanceModule.render(),
      employees:   () => EmployeesModule.render(),
      leaves:      () => LeavesModule.render(),
      branches:    () => BranchesModule.render(),
      departments: () => DepartmentsModule.render(),
      reports:     () => ReportsModule.render(),
      shifts:      () => this.renderShifts(),
      analytics:   () => AnalyticsModule.render(),
      corrections: () => CorrectionsModule.render(),
      'field-attendance': () => FieldAttendanceModule.render(),
      'early-checkout': () => EarlyCheckoutModule.render(),
      presence:    () => PresenceModule.render(),
      rewards:     () => RewardsModule.render(),
      settings:    () => this.renderSettings(),
      announcements:       () => AnnouncementsModule.render(),
      payslips:            () => PayslipsModule.render(),
      webhooks:            () => WebhooksModule.render(),
      'scheduled-reports': () => ScheduledReportsModule.render(),
      devices:             () => DevicesModule.render(),
    };

    if (modules[page]) {
      // Small delay lets the browser paint the loading spinner before heavy render
      setTimeout(() => {
        modules[page]();
        // Second pass for icons injected by async data calls
        setTimeout(() => safeIcons(), 100);
      }, 50);
    }
  },

  toggleSidebar() {
    this.sidebarCollapsed = !this.sidebarCollapsed;
    const sidebar = document.getElementById('sidebar');
    const main    = document.getElementById('main-content');
    const icon    = document.getElementById('collapse-icon');
    if (this.sidebarCollapsed) {
      sidebar.classList.add('collapsed');
      main.classList.add('sidebar-collapsed');
      icon.setAttribute('data-lucide', 'menu');
    } else {
      sidebar.classList.remove('collapsed');
      main.classList.remove('sidebar-collapsed');
      icon.setAttribute('data-lucide', 'menu');
    }
    safeIcons();
  },

  openMobileSidebar() {
    document.getElementById('sidebar').classList.add('mobile-open');
    document.getElementById('sidebar-overlay').classList.remove('hidden');
  },

  closeMobileSidebar() {
    document.getElementById('sidebar').classList.remove('mobile-open');
    document.getElementById('sidebar-overlay').classList.add('hidden');
  },

  handleResize() {
    const mobileBtn = document.getElementById('mobile-menu-btn');
    if (window.innerWidth <= 768) {
      mobileBtn.style.display = 'flex';
    } else {
      mobileBtn.style.display = 'none';
      this.closeMobileSidebar();
    }
  },

  toggleUserMenu() {
    document.getElementById('user-menu').classList.toggle('open');
  },

  async loadNotifBadge() {
    const res = await API.get('/dashboard/stats');
    if (res?.success) {
      const unread = res.data.unread_notifs;
      const badge  = document.getElementById('notif-badge');
      const leave  = document.getElementById('leave-badge');
      if (unread > 0) { badge.textContent = unread; badge.style.display = 'flex'; }
      if (res.data.pending_leaves > 0) {
        leave.textContent = res.data.pending_leaves;
        leave.style.display = 'inline-flex';
      }
    }
  },

  async showNotifications() {
    // Build or toggle the notification panel
    let panel = document.getElementById('notif-panel');
    if (panel) { panel.remove(); return; }

    panel = document.createElement('div');
    panel.id = 'notif-panel';
    panel.style.cssText = `
      position:fixed;top:64px;right:16px;width:360px;max-height:480px;
      background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);
      box-shadow:var(--shadow-lg);z-index:1000;display:flex;flex-direction:column;overflow:hidden;`;
    panel.innerHTML = `
      <div style="padding:14px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between">
        <span style="font-weight:700;font-size:0.95rem">Notifications</span>
        <div style="display:flex;gap:8px;align-items:center">
          <button onclick="App._markAllRead()" style="font-size:0.78rem;color:var(--primary);background:none;border:none;cursor:pointer">Mark all read</button>
          <button onclick="document.getElementById('notif-panel')?.remove()" style="background:none;border:none;cursor:pointer;font-size:1.2rem;line-height:1;color:var(--text-muted)">✕</button>
        </div>
      </div>
      <div id="notif-list" style="overflow-y:auto;flex:1;padding:8px 0">
        <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
      </div>`;
    document.body.appendChild(panel);

    const res = await API.getWithParams('/notifications', { limit: 20 });
    const list = document.getElementById('notif-list');
    if (!res?.success || !res.data.length) {
      list.innerHTML = `<div style="text-align:center;padding:32px;color:var(--text-muted)">
        <div style="font-size:2rem;margin-bottom:8px">🔔</div>
        <p style="font-size:0.875rem">No notifications</p></div>`;
      return;
    }

    const unread = res.unread_count || 0;
    list.innerHTML = res.data.map(n => `
      <div onclick="App._readNotif(${n.id}, this)" style="
        padding:12px 16px;border-bottom:1px solid var(--border-light);cursor:pointer;
        background:${n.is_read ? 'transparent' : 'rgba(var(--primary-rgb,59,130,246),0.06)'};
        transition:background 0.2s" onmouseover="this.style.background='var(--bg)'" onmouseout="this.style.background='${n.is_read ? 'transparent' : 'rgba(59,130,246,0.06)'}'">
        <div style="display:flex;align-items:flex-start;gap:10px">
          <div style="width:8px;height:8px;border-radius:50%;background:${n.is_read ? 'transparent' : 'var(--primary)'};flex-shrink:0;margin-top:6px"></div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:${n.is_read ? 400 : 600};font-size:0.875rem;margin-bottom:2px">${n.title}</div>
            <div style="font-size:0.8rem;color:var(--text-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${n.message}</div>
            <div style="font-size:0.75rem;color:var(--text-muted);margin-top:4px">${Utils.timeAgo(n.created_at)}</div>
          </div>
        </div>
      </div>`).join('');

    // Update badge
    const badge = document.getElementById('notif-badge');
    if (unread === 0) badge.style.display = 'none';
    else { badge.textContent = unread; badge.style.display = 'flex'; }

    // Close on outside click
    setTimeout(() => {
      document.addEventListener('click', function outsideClick(e) {
        if (!panel.contains(e.target) && !e.target.closest('[onclick*="showNotifications"]')) {
          panel.remove();
          document.removeEventListener('click', outsideClick);
        }
      });
    }, 10);
  },

  async _readNotif(id, el) {
    await API.patch(`/notifications/${id}/read`, {});
    el.querySelector('div[style*="border-radius:50%"]').style.background = 'transparent';
    el.style.background = 'transparent';
    // Decrement badge
    const badge = document.getElementById('notif-badge');
    const cur = parseInt(badge.textContent) || 0;
    if (cur <= 1) badge.style.display = 'none';
    else badge.textContent = cur - 1;
  },

  async _markAllRead() {
    await API.post('/notifications/read-all', {});
    document.getElementById('notif-badge').style.display = 'none';
    document.getElementById('notif-panel')?.remove();
    Toast.success('Done', 'All notifications marked as read');
  },

  // ---- Simple Shifts page (inline for brevity) ----
  async renderShifts() {
    const content = document.getElementById('page-content');
    const res = await API.get('/shifts');
    if (!res?.success) return;
    const shifts = res.data;

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Shifts</h1>
          <p class="page-subtitle">Manage work schedules and shift assignments</p>
        </div>
        <button class="btn btn-primary" onclick="App.openShiftModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> Add Shift
        </button>
      </div>
      <div class="grid-3">
        ${shifts.map(s => `
          <div class="card">
            <div class="card-body">
              <div class="flex items-center justify-between mb-4">
                <div class="stat-icon blue"><i data-lucide="timer" style="width:20px;height:20px"></i></div>
                <span class="badge badge-primary">${s.assigned_count} employees</span>
              </div>
              <h3 style="font-weight:700;margin-bottom:4px">${s.name}</h3>
              <p class="text-muted text-sm">${s.start_time} — ${s.end_time}</p>
              <div class="flex gap-2 mt-4">
                <span class="badge badge-leave">Grace: ${s.grace_period}min</span>
                ${s.is_overnight ? '<span class="badge badge-absent">Overnight</span>' : ''}
              </div>
              <div class="flex gap-2 mt-4">
                <button class="btn btn-secondary btn-sm" onclick='App.openShiftModal(${JSON.stringify(s)})'>
                  <i data-lucide="pencil" style="width:13px;height:13px"></i> Edit
                </button>
                <button class="btn btn-ghost btn-sm" onclick="App.deleteShift(${s.id}, '${Utils.jsArg(s.name)}')">
                  <i data-lucide="trash-2" style="width:13px;height:13px"></i> Delete
                </button>
              </div>
            </div>
          </div>
        `).join('') || '<div class="empty-state"><div class="empty-state-icon">⏰</div><h3>No shifts yet</h3></div>'}
      </div>
      <!-- Add Shift Modal -->
      <div class="modal-overlay" id="shift-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title" id="shift-modal-title">New Shift</span>
            <button class="modal-close" onclick="App.closeShiftModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Shift Name <span class="required">*</span></label>
              <input type="text" id="shift-name" class="form-control" placeholder="e.g. Morning Shift">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Start Time</label>
                <input type="time" id="shift-start" class="form-control" value="08:00">
              </div>
              <div class="form-group">
                <label class="form-label">End Time</label>
                <input type="time" id="shift-end" class="form-control" value="17:00">
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Grace Period (min)</label>
                <input type="number" id="shift-grace" class="form-control" value="15">
              </div>
              <div class="form-group">
                <label class="form-label">Early Departure (min)</label>
                <input type="number" id="shift-early" class="form-control" value="30">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" style="display:flex;align-items:center;gap:8px;cursor:pointer">
                <input type="checkbox" id="shift-overnight" style="width:auto"> Overnight shift (crosses midnight)
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="App.closeShiftModal()">Cancel</button>
            <button class="btn btn-primary" id="shift-save-btn" onclick="App.saveShift()">Save Shift</button>
          </div>
        </div>
      </div>`;
    safeIcons();
  },

  editingShiftId: null,

  openShiftModal(shift = null) {
    this.editingShiftId = shift ? shift.id : null;
    // Reset / prefill fields depending on create vs edit.
    document.getElementById('shift-name').value      = shift ? shift.name : '';
    document.getElementById('shift-start').value     = shift ? shift.start_time.slice(0, 5) : '08:00';
    document.getElementById('shift-end').value       = shift ? shift.end_time.slice(0, 5) : '17:00';
    document.getElementById('shift-grace').value     = shift ? shift.grace_period : 15;
    document.getElementById('shift-early').value     = shift ? shift.early_departure : 30;
    document.getElementById('shift-overnight').checked = shift ? !!+shift.is_overnight : false;
    document.getElementById('shift-modal-title').textContent = shift ? 'Edit Shift' : 'New Shift';
    document.getElementById('shift-save-btn').textContent    = shift ? 'Update Shift' : 'Save Shift';
    document.getElementById('shift-modal').classList.add('open');
  },
  closeShiftModal() {
    this.editingShiftId = null;
    document.getElementById('shift-modal').classList.remove('open');
  },

  async saveShift() {
    const body = {
      name:            document.getElementById('shift-name').value,
      start_time:      document.getElementById('shift-start').value,
      end_time:        document.getElementById('shift-end').value,
      grace_period:    document.getElementById('shift-grace').value,
      early_departure: document.getElementById('shift-early').value,
      is_overnight:    document.getElementById('shift-overnight').checked ? 1 : 0,
    };
    if (!body.name) return Toast.error('Error', 'Shift name is required');
    const res = this.editingShiftId
      ? await API.put(`/shifts/${this.editingShiftId}`, body)
      : await API.post('/shifts', body);
    if (res?.success) {
      Toast.success(this.editingShiftId ? 'Shift Updated' : 'Shift Created',
        body.name + (this.editingShiftId ? ' has been updated' : ' has been added'));
      this.closeShiftModal();
      this.renderShifts();
    }
  },

  async deleteShift(id, name) {
    if (!confirm(`Delete shift "${name}"? Employees on this shift will be left with no shift assigned.`)) return;
    const res = await API.delete(`/shifts/${id}`);
    if (res?.success) {
      Toast.success('Shift Deleted', `${name} has been removed`);
      this.renderShifts();
    }
  },

  // ---- Settings page ----
  settingsTab: 'account',

  renderSettings() {
    const user = AuthModule.getUser();
    const isAdmin = ['super_admin', 'org_admin'].includes(user?.role);
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Settings</h1>
          <p class="page-subtitle">Manage your account and system preferences</p>
        </div>
      </div>
      <div class="tabs" style="margin-bottom:24px">
        <button class="tab-btn active" onclick="App.switchSettingsTab('account', this)">Account</button>
        ${isAdmin ? `
        <button class="tab-btn" onclick="App.switchSettingsTab('org', this)">Organization</button>
        <button class="tab-btn" onclick="App.switchSettingsTab('holidays', this)">Holidays</button>
        <button class="tab-btn" onclick="App.switchSettingsTab('geofences', this)">Geofences</button>
        <button class="tab-btn" onclick="App.switchSettingsTab('audit', this)">Audit Logs</button>
        ` : ''}
      </div>
      <div id="settings-tab-content"></div>`;
    safeIcons();
    this.loadSettingsTab('account');
  },

  switchSettingsTab(tab, btn) {
    this.settingsTab = tab;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.loadSettingsTab(tab);
  },

  async loadSettingsTab(tab) {
    const content = document.getElementById('settings-tab-content');
    const user = AuthModule.getUser();

    if (tab === 'account') {
      content.innerHTML = `
        <div class="grid-2">
          <div class="card">
            <div class="card-header"><span class="card-title">Account Security</span></div>
            <div class="card-body">
              <p class="text-muted text-sm mb-4">Update your password to keep your account secure.</p>
              <div class="form-group">
                <label class="form-label">Current Password</label>
                <input type="password" id="cur-pwd" class="form-control">
              </div>
              <div class="form-group">
                <label class="form-label">New Password</label>
                <input type="password" id="new-pwd" class="form-control">
              </div>
              <div class="form-group">
                <label class="form-label">Confirm Password</label>
                <input type="password" id="cnf-pwd" class="form-control">
              </div>
              <button class="btn btn-primary" onclick="App.changePassword()">Update Password</button>
            </div>
          </div>
          <div class="card">
            <div class="card-header"><span class="card-title">Your Profile</span></div>
            <div class="card-body">
              <div class="flex items-center gap-4 mb-4">
                <div class="stat-icon blue" style="width:56px;height:56px;border-radius:14px;font-size:24px">🏢</div>
                <div>
                  <div style="font-weight:700;font-size:1.1rem">${user?.org_name || 'Organization'}</div>
                  <div class="text-muted text-sm">${user?.org_slug || ''}</div>
                  <span class="badge badge-primary mt-1">${user?.plan || 'Basic'} Plan</span>
                </div>
              </div>
              <p class="text-muted text-sm">Email: <strong>${user?.email || ''}</strong></p>
              <p class="text-muted text-sm mt-2">Timezone: ${user?.timezone || 'Africa/Accra'}</p>
              <p class="text-muted text-sm mt-2">Role: <strong>${(user?.role || '').replace(/_/g, ' ')}</strong></p>
            </div>
          </div>
        </div>`;
      safeIcons();
    } else if (tab === 'org') {
      content.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div></div>`;
      const res = await API.get('/settings');
      if (!res?.success) return;
      const org = res.data;
      const s   = org.settings || {};
      const lateThreshold = s.late_threshold || '09:30';
      const closingTime   = s.closing_time   || '17:00';
      const breakFrom     = s.break_window_start || '';
      const breakTo       = s.break_window_end   || '';
      content.innerHTML = `
        <div class="card" style="max-width:640px">
          <div class="card-header"><span class="card-title">Organization Settings</span></div>
          <div class="card-body">
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Organization Name</label>
                <input type="text" id="org-name" class="form-control" value="${Utils.esc(org.name || '')}">
              </div>
              <div class="form-group">
                <label class="form-label">Phone</label>
                <input type="text" id="org-phone" class="form-control" value="${Utils.esc(org.phone || '')}">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Address</label>
              <input type="text" id="org-address" class="form-control" value="${Utils.esc(org.address || '')}">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Timezone</label>
                <select id="org-timezone" class="form-control">
                  ${['Africa/Accra','Africa/Lagos','Africa/Abidjan','Africa/Nairobi',
                     'Africa/Cairo','Africa/Johannesburg','Africa/Casablanca',
                     'Europe/London','America/New_York','America/Chicago','America/Los_Angeles',
                     'Asia/Dubai','Asia/Kolkata'].map(tz =>
                    `<option value="${tz}" ${org.timezone===tz?'selected':''}>${tz}</option>`).join('')}
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Country</label>
                <input type="text" id="org-country" class="form-control" value="${Utils.esc(org.country || 'Ghana')}">
              </div>
            </div>

            <!-- Attendance Policy -->
            <div style="border-top:1px solid var(--border-light);margin:20px 0 16px;padding-top:16px">
              <div class="section-label mb-3">Attendance Policy</div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">
                    Late Arrival Threshold
                    <span class="form-hint" style="display:inline;margin-left:6px;font-weight:400">
                      — applies to staff with no shift assigned
                    </span>
                  </label>
                  <input type="time" id="org-late-threshold" class="form-control"
                    value="${lateThreshold}"
                    style="max-width:160px">
                  <div class="form-hint">
                    Staff who clock in after this time (and have no shift) are marked
                    <strong>Late</strong>. Staff with a shift use that shift's
                    start time + grace period instead.
                  </div>
                </div>
                <div class="form-group">
                  <label class="form-label">
                    Closing Time
                    <span class="form-hint" style="display:inline;margin-left:6px;font-weight:400">
                      — daily clock-in cutoff for all staff
                    </span>
                  </label>
                  <input type="time" id="org-closing-time" class="form-control"
                    value="${closingTime}"
                    style="max-width:160px">
                  <div class="form-hint">
                    Once this time passes, anyone who hasn't clocked in yet today can
                    no longer do so — they'll need to be marked absent or corrected by HR.
                    Applies to every employee, regardless of shift.
                  </div>
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">
                  Break Window
                  <span class="form-hint" style="display:inline;margin-left:6px;font-weight:400">
                    — when staff may start a break
                  </span>
                </label>
                <div class="flex items-center gap-2">
                  <input type="time" id="org-break-from" class="form-control" value="${breakFrom}" style="max-width:160px">
                  <span class="text-muted text-sm">to</span>
                  <input type="time" id="org-break-to" class="form-control" value="${breakTo}" style="max-width:160px">
                </div>
                <div class="form-hint">
                  Staff can only start a break inside this window, in the app or at a face terminal.
                  Ending a break is always allowed. Leave both empty to allow breaks at any time.
                </div>
              </div>
            </div>

            <!-- Leave Policy -->
            <div style="border-top:1px solid var(--border-light);margin:20px 0 16px;padding-top:16px">
              <div class="section-label mb-3">Leave Policy</div>
              <p class="form-hint" style="margin-bottom:12px">
                Default annual day allocations for new employees. Existing employees keep their
                current balances until manually adjusted; these defaults apply to new hires and
                to each new leave year rollover.
              </p>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Annual Leave (days/yr)</label>
                  <input type="number" id="org-lv-annual" class="form-control" min="0" max="365"
                    value="${s.default_annual_leave ?? 21}">
                </div>
                <div class="form-group">
                  <label class="form-label">Sick Leave (days/yr)</label>
                  <input type="number" id="org-lv-sick" class="form-control" min="0" max="365"
                    value="${s.default_sick_leave ?? 10}">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Casual Leave (days/yr)</label>
                  <input type="number" id="org-lv-casual" class="form-control" min="0" max="365"
                    value="${s.default_casual_leave ?? 7}">
                </div>
                <div class="form-group">
                  <label class="form-label">Emergency Leave (days/yr)</label>
                  <input type="number" id="org-lv-emergency" class="form-control" min="0" max="365"
                    value="${s.default_emergency_leave ?? 5}">
                </div>
              </div>
            </div>

            <div style="border-top:1px solid var(--border-light);margin:4px 0 16px;padding-top:16px">
              <strong class="text-sm">Plan:</strong>
              <span class="badge badge-primary ml-2">${org.plan}</span>
              <span class="text-muted text-sm ml-4">Max employees: ${org.max_employees}</span>
            </div>
            <div class="flex gap-2">
              <button class="btn btn-primary" onclick="App.saveOrgSettings()">Save Changes</button>
            </div>
          </div>
        </div>`;
      safeIcons();
    } else if (tab === 'holidays') {
      content.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div></div>`;
      await App.loadHolidaysTab();
    } else if (tab === 'geofences') {
      content.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div></div>`;
      await App.loadGeofencesTab();
    } else if (tab === 'audit') {
      content.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div></div>`;
      await App.loadAuditTab();
    }
  },

  async saveOrgSettings() {
    const lateVal    = document.getElementById('org-late-threshold')?.value || '09:30';
    const closingVal = document.getElementById('org-closing-time')?.value   || '17:00';
    const breakFrom  = document.getElementById('org-break-from')?.value || '';
    const breakTo    = document.getElementById('org-break-to')?.value   || '';
    if ((breakFrom || breakTo) && !(breakFrom && breakTo && breakFrom < breakTo)) {
      return Toast.error('Break window', 'Set both a start and an end time, with the end after the start — or clear both.');
    }
    const body = {
      name:     document.getElementById('org-name').value,
      phone:    document.getElementById('org-phone').value,
      address:  document.getElementById('org-address').value,
      timezone: document.getElementById('org-timezone').value,
      country:  document.getElementById('org-country').value,
      settings: {
        late_threshold: lateVal,
        closing_time:   closingVal,
        break_window_start: breakFrom,
        break_window_end:   breakTo,
        default_annual_leave:    parseInt(document.getElementById('org-lv-annual')?.value)    || 21,
        default_sick_leave:      parseInt(document.getElementById('org-lv-sick')?.value)      || 10,
        default_casual_leave:    parseInt(document.getElementById('org-lv-casual')?.value)    || 7,
        default_emergency_leave: parseInt(document.getElementById('org-lv-emergency')?.value) || 5,
      },
    };
    const res = await API.put('/settings', body);
    if (res?.success) Toast.success('Saved', 'Organization settings updated');
  },

  // Holidays tab
  async loadHolidaysTab() {
    const year = new Date().getFullYear();
    // _ cache-buster: bypass any previously cached holiday response so a newly
    // added holiday shows immediately (the old endpoint set a 1-hour HTTP cache).
    const res  = await API.getWithParams('/holidays', { year, _: Date.now() });
    this._holidays = res?.success ? (res.data || []) : [];
    const content = document.getElementById('settings-tab-content');
    content.innerHTML = `
      <div class="page-header" style="margin-bottom:16px">
        <div><h3 style="font-weight:700">Holiday Calendar ${year}</h3></div>
        <button class="btn btn-primary btn-sm" onclick="App.openHolidayModal()">
          <i data-lucide="plus" style="width:14px;height:14px"></i> Add Holiday
        </button>
      </div>
      <div class="card">
        <div class="table-wrapper">
          <table>
            <thead><tr><th>Name</th><th>Date</th><th>Recurring</th><th>Actions</th></tr></thead>
            <tbody id="holiday-tbody">
              ${res?.success && res.data.length ? res.data.map(h => `
                <tr>
                  <td><strong>${Utils.esc(h.name)}</strong></td>
                  <td>${Utils.formatDate(h.date)}</td>
                  <td>${h.is_recurring ? '<span class="badge badge-primary">Yes</span>' : '<span class="badge">No</span>'}</td>
                  <td>
                    <div class="table-actions">
                      <button class="btn btn-ghost btn-sm" onclick="App.editHoliday(${h.id})">
                        <i data-lucide="pencil" style="width:14px;height:14px;color:var(--primary)"></i>
                      </button>
                      <button class="btn btn-ghost btn-sm" onclick="App.deleteHoliday(${h.id})">
                        <i data-lucide="trash-2" style="width:14px;height:14px;color:var(--danger)"></i>
                      </button>
                    </div>
                  </td>
                </tr>`).join('') : `<tr><td colspan="4"><div class="empty-state"><div class="empty-state-icon">📅</div><h3>No holidays added yet</h3></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
      <!-- Holiday Modal -->
      <div class="modal-overlay" id="holiday-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Add Holiday</span>
            <button class="modal-close" onclick="document.getElementById('holiday-modal').classList.remove('open')">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Holiday Name <span class="required">*</span></label>
              <input type="text" id="h-name" class="form-control" placeholder="e.g. Independence Day">
            </div>
            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" id="h-date" class="form-control">
            </div>
            <div class="form-group">
              <label class="form-label">
                <input type="checkbox" id="h-recurring" style="margin-right:6px">
                Recurring annually
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('holiday-modal').classList.remove('open')">Cancel</button>
            <button class="btn btn-primary" onclick="App.saveHoliday()">Add Holiday</button>
          </div>
        </div>
      </div>`;
    safeIcons();
  },

  openHolidayModal() {
    this._holidayEditId = null;
    document.querySelector('#holiday-modal .modal-title').textContent = 'Add Holiday';
    document.querySelector('#holiday-modal .modal-footer .btn-primary').textContent = 'Add Holiday';
    document.getElementById('h-name').value = '';
    document.getElementById('h-date').value = '';
    document.getElementById('h-recurring').checked = false;
    document.getElementById('holiday-modal')?.classList.add('open');
  },

  editHoliday(id) {
    const h = (this._holidays || []).find(x => x.id === id);
    if (!h) return Toast.error('Error', 'Holiday not found');
    this._holidayEditId = id;
    document.querySelector('#holiday-modal .modal-title').textContent = 'Edit Holiday';
    document.querySelector('#holiday-modal .modal-footer .btn-primary').textContent = 'Update Holiday';
    document.getElementById('h-name').value = h.name || '';
    document.getElementById('h-date').value = (h.date || '').slice(0, 10);
    document.getElementById('h-recurring').checked = !!Number(h.is_recurring);
    document.getElementById('holiday-modal')?.classList.add('open');
  },

  async saveHoliday() {
    const name = document.getElementById('h-name').value;
    const date = document.getElementById('h-date').value;
    const recurring = document.getElementById('h-recurring').checked ? 1 : 0;
    if (!name || !date) return Toast.error('Error', 'Name and date are required');
    const res = this._holidayEditId
      ? await API.put(`/holidays/${this._holidayEditId}`, { name, date, is_recurring: recurring })
      : await API.post('/holidays', { name, date, is_recurring: recurring });
    if (res?.success) {
      document.getElementById('holiday-modal').classList.remove('open');
      Toast.success(this._holidayEditId ? 'Holiday Updated' : 'Holiday Added', name);
      this._holidayEditId = null;
      await App.loadHolidaysTab();
    }
  },

  async deleteHoliday(id) {
    if (!confirm('Delete this holiday?')) return;
    const res = await API.delete(`/holidays/${id}`);
    if (res?.success) { Toast.success('Deleted', 'Holiday removed'); await App.loadHolidaysTab(); }
  },

  // Geofences tab
  async loadGeofencesTab() {
    const [geoRes, branchRes] = await Promise.all([
      API.get('/geofences'),
      API.get('/branches'),
    ]);
    const branches = branchRes?.success ? (branchRes.data || []) : [];
    this._geofences = geoRes?.success ? (geoRes.data || []) : [];
    const branchOptions = branches.map(b =>
      `<option value="${b.id}">${Utils.esc(b.name)}</option>`
    ).join('');

    const content = document.getElementById('settings-tab-content');
    content.innerHTML = `
      <div class="page-header" style="margin-bottom:16px">
        <div>
          <h3 style="font-weight:700">Geofence Zones</h3>
          <p class="text-muted text-sm">Define allowed check-in locations for each branch</p>
        </div>
        <button class="btn btn-primary btn-sm" onclick="App.openGeofenceModal()">
          <i data-lucide="plus" style="width:14px;height:14px"></i> Add Zone
        </button>
      </div>
      <div class="card">
        <div class="table-wrapper">
          <table>
            <thead><tr><th>Name</th><th>Branch</th><th>Type</th><th>Radius</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              ${geoRes?.success && geoRes.data.length ? geoRes.data.map(g => `
                <tr>
                  <td><strong>${Utils.esc(g.name)}</strong></td>
                  <td>${g.branch_name ? Utils.esc(g.branch_name) : '<span class="text-muted">All branches</span>'}</td>
                  <td><span class="badge badge-primary">${g.type}</span></td>
                  <td>${g.type === 'radius' ? g.radius + 'm' : '—'}</td>
                  <td>${g.is_active ? '<span class="badge badge-present">Active</span>' : '<span class="badge badge-absent">Inactive</span>'}</td>
                  <td>
                    <div class="table-actions">
                      <button class="btn btn-ghost btn-sm" onclick="App.editGeofence(${g.id})">
                        <i data-lucide="pencil" style="width:14px;height:14px;color:var(--primary)"></i>
                      </button>
                      <button class="btn btn-ghost btn-sm" onclick="App.deleteGeofence(${g.id})">
                        <i data-lucide="trash-2" style="width:14px;height:14px;color:var(--danger)"></i>
                      </button>
                    </div>
                  </td>
                </tr>`).join('') : `<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">📍</div><h3>No geofence zones defined</h3><p class="text-muted text-sm">Add zones to restrict check-ins to specific locations</p></div></td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Geofence Modal -->
      <div class="modal-overlay" id="geo-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Add Geofence Zone</span>
            <button class="modal-close" onclick="document.getElementById('geo-modal').classList.remove('open')">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Zone Name <span class="required">*</span></label>
              <input type="text" id="geo-name" class="form-control" placeholder="e.g. Accra HQ Zone">
            </div>
            <div class="form-group">
              <label class="form-label">Branch</label>
              <select id="geo-branch" class="form-control">
                <option value="">All branches (org-wide)</option>
                ${branchOptions}
              </select>
              <p class="text-muted text-sm" style="margin-top:4px">
                Leave as "All branches" to apply this zone to every employee regardless of their branch.
              </p>
            </div>
            <div class="form-group">
              <label class="form-label">Type</label>
              <select id="geo-type" class="form-control" onchange="App.toggleGeoTypeFields()">
                <option value="radius">Radius (circle)</option>
                <option value="polygon">Polygon</option>
              </select>
            </div>
            <div id="geo-radius-fields">
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Latitude <span class="required">*</span></label>
                  <input type="number" id="geo-lat" class="form-control" step="any" placeholder="5.6037">
                </div>
                <div class="form-group">
                  <label class="form-label">Longitude <span class="required">*</span></label>
                  <input type="number" id="geo-lng" class="form-control" step="any" placeholder="-0.1870">
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Radius (meters)</label>
                <input type="number" id="geo-radius" class="form-control" value="100" min="10" max="10000" onchange="App.geoOnRadiusChange()">
              </div>
              <button class="btn btn-secondary btn-sm" onclick="App.geoGetLocation()">
                <i data-lucide="map-pin" style="width:14px;height:14px"></i> Use My Current Location
              </button>
              <p class="text-muted text-sm" style="margin:8px 0 2px">📍 Click the map to set the zone centre</p>
              <div id="geo-map" class="map-pick"></div>
            </div>
            <div class="form-group" style="margin-top:12px">
              <label class="form-label">
                <input type="checkbox" id="geo-active" checked style="margin-right:6px">
                Active (enforced at clock-in)
              </label>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('geo-modal').classList.remove('open')">Cancel</button>
            <button class="btn btn-primary" onclick="App.saveGeofence()">Save Zone</button>
          </div>
        </div>
      </div>`;
    safeIcons();
  },

  toggleGeoTypeFields() {
    const type = document.getElementById('geo-type').value;
    document.getElementById('geo-radius-fields').style.display = type === 'radius' ? '' : 'none';
    if (type === 'radius') this._mountGeoMap();
  },

  openGeofenceModal() {
    this._geoEditId = null;
    document.querySelector('#geo-modal .modal-title').textContent = 'Add Geofence Zone';
    document.querySelector('#geo-modal .modal-footer .btn-primary').textContent = 'Save Zone';
    document.getElementById('geo-name').value = '';
    document.getElementById('geo-branch').value = '';
    document.getElementById('geo-type').value = 'radius';
    document.getElementById('geo-lat').value = '';
    document.getElementById('geo-lng').value = '';
    document.getElementById('geo-radius').value = 100;
    document.getElementById('geo-active').checked = true;
    this.toggleGeoTypeFields();
    document.getElementById('geo-modal')?.classList.add('open');
    this._mountGeoMap();
  },

  _mountGeoMap() {
    if (document.getElementById('geo-type')?.value !== 'radius') return;
    MapPicker?.mount('geo-map', {
      lat: document.getElementById('geo-lat').value,
      lng: document.getElementById('geo-lng').value,
      radius: parseInt(document.getElementById('geo-radius').value) || 100,
      onPick: (la, lo) => {
        document.getElementById('geo-lat').value = la;
        document.getElementById('geo-lng').value = lo;
      },
    });
  },

  geoOnRadiusChange() {
    MapPicker?.setRadius('geo-map', parseInt(document.getElementById('geo-radius').value) || 0);
  },

  editGeofence(id) {
    const g = (this._geofences || []).find(x => x.id === id);
    if (!g) return Toast.error('Error', 'Zone not found');
    this._geoEditId = id;
    document.querySelector('#geo-modal .modal-title').textContent = 'Edit Geofence Zone';
    document.querySelector('#geo-modal .modal-footer .btn-primary').textContent = 'Update Zone';
    document.getElementById('geo-name').value   = g.name || '';
    document.getElementById('geo-branch').value = g.branch_id || '';
    document.getElementById('geo-type').value   = g.type || 'radius';
    document.getElementById('geo-lat').value    = g.latitude || '';
    document.getElementById('geo-lng').value    = g.longitude || '';
    document.getElementById('geo-radius').value = g.radius || 100;
    document.getElementById('geo-active').checked = !!Number(g.is_active);
    this.toggleGeoTypeFields();
    document.getElementById('geo-modal')?.classList.add('open');
    this._mountGeoMap();
  },

  geoGetLocation() {
    navigator.geolocation?.getCurrentPosition(
      pos => {
        const la = pos.coords.latitude.toFixed(6);
        const lo = pos.coords.longitude.toFixed(6);
        document.getElementById('geo-lat').value = la;
        document.getElementById('geo-lng').value = lo;
        MapPicker?.setLatLng('geo-map', la, lo);
        Toast.success('Location', 'GPS coordinates captured');
      },
      () => Toast.error('Error', 'Could not get location')
    );
  },

  async saveGeofence() {
    const name     = document.getElementById('geo-name').value.trim();
    const branchId = document.getElementById('geo-branch').value;
    const type     = document.getElementById('geo-type').value;

    if (!name) return Toast.error('Error', 'Zone name is required');

    const body = {
      name, type,
      branch_id: branchId ? parseInt(branchId) : null,
      is_active: document.getElementById('geo-active').checked ? 1 : 0,
    };

    if (type === 'radius') {
      const lat = parseFloat(document.getElementById('geo-lat').value);
      const lng = parseFloat(document.getElementById('geo-lng').value);
      const radius = parseInt(document.getElementById('geo-radius').value);
      if (!lat || !lng) return Toast.error('Error', 'Latitude and longitude are required');
      body.latitude  = lat;
      body.longitude = lng;
      body.radius    = radius || 100;
    }

    const res = this._geoEditId
      ? await API.put(`/geofences/${this._geoEditId}`, body)
      : await API.post('/geofences', body);
    if (res?.success) {
      document.getElementById('geo-modal').classList.remove('open');
      Toast.success(this._geoEditId ? 'Zone Updated' : 'Zone Added', name);
      this._geoEditId = null;
      await App.loadGeofencesTab();
    }
  },

  async deleteGeofence(id) {
    if (!confirm('Delete this geofence zone?')) return;
    const res = await API.delete(`/geofences/${id}`);
    if (res?.success) { Toast.success('Deleted', 'Geofence zone removed'); await App.loadGeofencesTab(); }
  },

  // Audit Logs tab
  async loadAuditTab(page = 1) {
    const from = document.getElementById('audit-from')?.value || new Date(Date.now()-7*864e5).toISOString().split('T')[0];
    const to   = document.getElementById('audit-to')?.value   || new Date().toISOString().split('T')[0];
    const res  = await API.getWithParams('/audit-logs', { from, to, page, limit: 20 });
    const content = document.getElementById('settings-tab-content');

    content.innerHTML = `
      <div class="card">
        <div class="card-header">
          <span class="card-title">Audit Trail</span>
          <div style="display:flex;gap:8px;align-items:center">
            <input type="date" id="audit-from" class="form-control" style="width:140px"
              value="${from}" onchange="App.loadAuditTab()">
            <span class="text-muted text-sm">to</span>
            <input type="date" id="audit-to" class="form-control" style="width:140px"
              value="${to}" onchange="App.loadAuditTab()">
          </div>
        </div>
        <div class="table-wrapper">
          <table>
            <thead><tr><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Model</th><th>IP</th></tr></thead>
            <tbody>
              ${res?.success && res.data.length ? res.data.map(a => `
                <tr>
                  <td><span class="text-sm text-muted">${Utils.formatDateTime(a.created_at)}</span></td>
                  <td><span class="text-sm">${a.user_email || '—'}</span></td>
                  <td><span class="badge">${(a.user_role||'').replace(/_/g,' ')}</span></td>
                  <td><span class="badge badge-primary" style="font-family:monospace;font-size:0.75rem">${a.action}</span></td>
                  <td><span class="text-sm text-muted">${a.model || '—'}${a.model_id ? ' #'+a.model_id : ''}</span></td>
                  <td><span class="text-sm text-muted">${a.ip_address || '—'}</span></td>
                </tr>`).join('') : `<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">📋</div><h3>No audit logs for this period</h3></div></td></tr>`}
            </tbody>
          </table>
        </div>
        ${res?.pagination ? Utils.pagination(res.pagination.current_page, res.pagination.last_page, res.pagination.total, res.pagination.per_page, '(p) => App.loadAuditTab(p)') : ''}
      </div>`;
    safeIcons();
  },

  async changePassword() {
    const cur = document.getElementById('cur-pwd').value;
    const nw  = document.getElementById('new-pwd').value;
    const cnf = document.getElementById('cnf-pwd').value;
    if (!cur || !nw) return Toast.error('Error', 'All fields are required');
    if (nw !== cnf) return Toast.error('Error', 'Passwords do not match');
    if (nw.length < 8) return Toast.error('Error', 'Password must be at least 8 characters');
    const res = await API.post('/auth/change-password', { current_password: cur, new_password: nw });
    if (res?.success) Toast.success('Password Updated', 'Your password has been changed');
  },
};
