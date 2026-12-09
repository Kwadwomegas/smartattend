/* ============================================================
   SmartAttend — Attendance Module
============================================================ */

const AttendanceModule = {
  currentPage: 1,
  filters: {},

  /** Small tag under a clock time showing how it was recorded (app / QR / terminal / HR). */
  _sourceBadge(source, deviceLabel) {
    const map = {
      device:      ['Terminal', 'scan-face', 'rgba(16,185,129,0.14)', '#065f46'],
      qr:          ['QR',       'qr-code',   'rgba(79,108,247,0.12)', 'var(--primary)'],
      hr_override: ['HR',       'user-cog',  'rgba(245,158,11,0.14)', '#92400e'],
      app:         ['App',      'smartphone','rgba(100,116,139,0.12)','var(--text-muted)'],
    };
    const m = map[source];
    if (!m) return '';
    const title = source === 'device' && deviceLabel ? deviceLabel : `Recorded via ${m[0]}`;
    return `<div class="text-xs" style="margin-top:2px"><span class="badge" title="${Utils.esc(title)}"
      style="background:${m[2]};color:${m[3]};font-size:0.62rem;padding:1px 5px">
      <i data-lucide="${m[1]}" style="width:9px;height:9px"></i> ${m[0]}</span></div>`;
  },

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Attendance</h1>
          <p class="page-subtitle">Track and manage daily attendance records</p>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-secondary btn-sm" onclick="AttendanceModule.exportData()">
            <i data-lucide="download" style="width:14px;height:14px"></i> Export
          </button>
          <button class="btn btn-primary" onclick="AttendanceModule.openCheckInModal()">
            <i data-lucide="user-check" style="width:16px;height:16px"></i> Manual Check-In
          </button>
        </div>
      </div>

      <!-- Today Summary Strip -->
      <div id="today-strip" style="margin-bottom:20px">
        <div class="stat-grid" style="grid-template-columns:repeat(5,1fr)">
          ${Array(5).fill('').map(() => `
            <div class="stat-card" style="padding:14px">
              <div class="skeleton" style="width:36px;height:36px;border-radius:8px;flex-shrink:0"></div>
              <div style="flex:1"><div class="skeleton" style="height:24px;width:40px;border-radius:6px;margin-bottom:6px"></div>
              <div class="skeleton" style="height:12px;width:70px;border-radius:6px"></div></div>
            </div>`).join('')}
        </div>
      </div>

      <!-- Filters -->
      <div class="toolbar">
        <div class="search-box input-group">
          <i data-lucide="search" class="input-icon" style="width:16px;height:16px"></i>
          <input type="text" class="form-control" placeholder="Search employee…" id="att-search"
            oninput="AttendanceModule.onSearch(this.value)">
        </div>
        <input type="date" class="form-control" id="att-date" style="width:160px"
          value="${new Date().toISOString().split('T')[0]}"
          onchange="AttendanceModule.onFilter()">
        <select class="form-control" id="att-status" style="width:160px" onchange="AttendanceModule.onFilter()">
          <option value="">All Statuses</option>
          <option value="present">Present</option>
          <option value="late">Late</option>
          <option value="absent">Absent</option>
          <option value="on_leave">On Leave</option>
          <option value="remote">Remote</option>
        </select>
        <select class="form-control" id="att-field-worker" style="width:160px" onchange="AttendanceModule.onFilter()">
          <option value="">All Workers</option>
          <option value="1">Field Workers Only</option>
          <option value="0">Office Workers Only</option>
        </select>
      </div>

      <!-- Table -->
      <div class="card">
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Department</th>
                <th>Date</th>
                <th>Check In</th>
                <th>Check Out</th>
                <th>Hours</th>
                <th>Status</th>
                <th>Geo</th>
                <th>Location</th>
                <th>Face</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="att-table-body">
              <tr><td colspan="10" style="text-align:center;padding:40px">
                <div class="flex justify-center"><div class="spinner"></div></div>
              </td></tr>
            </tbody>
          </table>
        </div>
        <div id="att-pagination"></div>
      </div>

      <!-- Manual Check-In Modal -->
      <div class="modal-overlay" id="checkin-modal">
        <div class="modal">
          <div class="modal-header">
            <span class="modal-title">Manual Check-In</span>
            <button class="modal-close" onclick="AttendanceModule.closeCheckInModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Employee <span class="required">*</span></label>
              <input type="text" id="ci-emp-search" class="form-control" placeholder="Search by name or staff ID…"
                oninput="AttendanceModule.searchEmployee(this.value)">
              <div id="emp-suggestions" style="border:1px solid var(--border);border-radius:var(--radius-md);margin-top:4px;display:none;max-height:200px;overflow-y:auto;background:var(--surface);box-shadow:var(--shadow-md)"></div>
              <input type="hidden" id="ci-emp-id">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Latitude</label>
                <input type="number" id="ci-lat" class="form-control" step="any" placeholder="6.5244">
              </div>
              <div class="form-group">
                <label class="form-label">Longitude</label>
                <input type="number" id="ci-lng" class="form-control" step="any" placeholder="3.3792">
              </div>
            </div>
            <button class="btn btn-secondary btn-sm" onclick="AttendanceModule.getLocation()">
              <i data-lucide="map-pin" style="width:14px;height:14px"></i> Use My Location
            </button>
            <div class="form-group mt-4">
              <label class="form-label">Note</label>
              <input type="text" id="ci-note" class="form-control" placeholder="Optional note…">
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="AttendanceModule.closeCheckInModal()">Cancel</button>
            <button class="btn btn-primary" onclick="AttendanceModule.submitCheckIn()">
              <i data-lucide="check" style="width:16px;height:16px"></i> Check In
            </button>
          </div>
        </div>
      </div>`;

    safeIcons();
    // Run the two independent data fetches in parallel — they update different
    // DOM regions (today-strip vs att-table-body) so there is no race condition.
    await Promise.all([this.loadTodaySummary(), this.loadData()]);
  },

  async loadTodaySummary() {
    const res = await API.get('/attendance/today');
    if (!res?.success) return;
    const d = res.data;
    document.getElementById('today-strip').innerHTML = `
      <div class="stat-grid" style="grid-template-columns:repeat(5,1fr)">
        <div class="stat-card" style="padding:14px">
          <div class="stat-icon blue"><i data-lucide="users" style="width:18px;height:18px"></i></div>
          <div class="stat-info"><div class="stat-value">${d.total_employees||0}</div><div class="stat-label">Total</div></div>
        </div>
        <div class="stat-card" style="padding:14px">
          <div class="stat-icon green"><i data-lucide="user-check" style="width:18px;height:18px"></i></div>
          <div class="stat-info"><div class="stat-value">${(+d.present||0)+(+d.late||0)}</div><div class="stat-label">Present</div></div>
        </div>
        <div class="stat-card" style="padding:14px">
          <div class="stat-icon red"><i data-lucide="user-x" style="width:18px;height:18px"></i></div>
          <div class="stat-info"><div class="stat-value">${d.absent||0}</div><div class="stat-label">Absent</div></div>
        </div>
        <div class="stat-card" style="padding:14px">
          <div class="stat-icon yellow"><i data-lucide="clock" style="width:18px;height:18px"></i></div>
          <div class="stat-info"><div class="stat-value">${d.late||0}</div><div class="stat-label">Late</div></div>
        </div>
        <div class="stat-card" style="padding:14px">
          <div class="stat-icon purple"><i data-lucide="wifi" style="width:18px;height:18px"></i></div>
          <div class="stat-info"><div class="stat-value">${d.remote||0}</div><div class="stat-label">Remote</div></div>
        </div>
      </div>`;
    safeIcons();
  },

  async loadData() {
    const date   = document.getElementById('att-date')?.value || new Date().toISOString().split('T')[0];
    const status = document.getElementById('att-status')?.value || '';
    const search = document.getElementById('att-search')?.value || '';

    const fieldWorker = document.getElementById('att-field-worker')?.value || '';

    const params = { page: this.currentPage, limit: 20, date };
    if (status) params.status = status;
    if (search) params.search = search;
    if (fieldWorker) params.field_worker = fieldWorker;

    const res = await API.getWithParams('/attendance', params);
    if (!res?.success) return;

    const { data, pagination } = res;
    const tbody = document.getElementById('att-table-body');

    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="11">
        <div class="empty-state"><div class="empty-state-icon">📋</div>
        <h3>No attendance records for this date</h3></div>
      </td></tr>`;
      document.getElementById('att-pagination').innerHTML = '';
      return;
    }

    tbody.innerHTML = data.map(r => `
      <tr>
        <td>
          <div class="emp-row">
            ${Utils.avatar(`${r.first_name} ${r.last_name}`, r.photo)}
            <div>
              <div class="emp-name">${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</div>
              <div class="emp-id">${Utils.esc(r.staff_id)}</div>
            </div>
          </div>
        </td>
        <td><span class="text-sm text-muted">${r.dept_name ? Utils.esc(r.dept_name) : '—'}</span></td>
        <td><span class="text-sm">${Utils.formatDate(r.date)}</span></td>
        <td>
          <span class="text-sm ${r.is_late ? 'text-warning' : ''}" style="font-weight:${r.check_in ? 600 : 400}">
            ${r.check_in ? Utils.formatTime(r.check_in) : '—'}
          </span>
          ${r.check_in ? AttendanceModule._sourceBadge(r.check_in_source, r.check_in_device) : ''}
        </td>
        <td>
          <span class="text-sm">${r.check_out ? Utils.formatTime(r.check_out) : '—'}</span>
          ${r.check_out ? AttendanceModule._sourceBadge(r.check_out_source, r.check_out_device) : ''}
        </td>
        <td>
          <span class="text-sm font-semibold">${r.work_hours ? r.work_hours + 'h' : '—'}</span>
          ${r.break_started_at && !r.check_out
            ? `<div class="text-xs" style="color:#B45309;margin-top:2px">☕ On break since ${Utils.formatTime(r.break_started_at)}</div>`
            : +r.break_minutes ? `<div class="text-xs text-muted" style="margin-top:2px">${+r.break_minutes} min break</div>` : ''}
        </td>
        <td>${Utils.statusBadge(r.status)}</td>
        <td>
          ${r.is_geofence_valid === null ? '—' :
            r.is_geofence_valid
              ? '<span class="geo-badge valid"><i data-lucide="map-pin" style="width:10px;height:10px"></i> Valid</span>'
              : '<span class="geo-badge invalid"><i data-lucide="alert-circle" style="width:10px;height:10px"></i> Invalid</span>'}
          ${+r.presence_checks_total > 0 ? `<div class="text-xs text-muted" style="margin-top:3px" title="Presence checks passed/total">
              <i data-lucide="shield-check" style="width:10px;height:10px"></i> ${+r.presence_checks_passed}/${+r.presence_checks_total}
            </div>` : ''}
          ${+r.presence_flagged ? `<div class="badge badge-absent" style="font-size:0.66rem;margin-top:3px"
              title="${Utils.esc(r.presence_flag_reason || 'Presence integrity flag')}">⚠ Presence</div>` : ''}
        </td>
        <td>
          ${(() => {
            // Show coordinates + map for any check-in that captured a location.
            // The server records GPS for every clock-in (on-site, remote, field
            // worker and field assignment), so display it whenever it exists.
            const hasGeo  = r.check_in_lat || r.check_out_lat;
            const flag = r.device_flag_reason
              ? `<span class="badge badge-absent" style="font-size:0.66rem" title="${Utils.esc(r.device_flag_reason)}">⚠ Review</span>` : '';
            if (!hasGeo && (r.check_in_source === 'device' || r.check_out_source === 'device')) {
              const term = (r.check_in_source === 'device' ? r.check_in_device : r.check_out_device) || 'Terminal';
              return `<div style="display:flex;flex-direction:column;gap:3px;align-items:flex-start">
                <span class="badge" style="background:rgba(16,185,129,0.14);color:#065f46;font-size:0.66rem">On-site</span>
                <span class="text-sm" title="Clocked at a registered terminal">${Utils.esc(term.replace(/^Terminal:\s*/, ''))}</span>
                ${flag}</div>`;
            }
            if (!hasGeo) return flag || '<span class="text-muted text-sm">—</span>';
            const addr = r.check_in_address || r.check_out_address || '';
            const tag = r.field_request_id
              ? '<span class="badge" style="background:rgba(111,66,193,0.12);color:#6f42c1;font-size:0.66rem">Field Assignment</span>'
              : r.is_field_worker
                ? '<span class="badge" style="background:rgba(79,108,247,0.12);color:var(--primary);font-size:0.66rem">Field Worker</span>'
                : +r.is_remote === 1
                  ? '<span class="badge" style="background:rgba(245,158,11,0.14);color:#92400e;font-size:0.66rem">Remote</span>'
                  : '<span class="badge" style="background:rgba(16,185,129,0.14);color:#065f46;font-size:0.66rem">On-site</span>';
            return `
            <div style="display:flex;flex-direction:column;gap:3px;align-items:flex-start">
              ${tag}
              ${addr ? `<span class="text-sm" style="max-width:150px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${Utils.esc(addr)}">${Utils.esc(addr)}</span>` : ''}
              <button class="btn btn-ghost btn-sm" style="font-size:0.72rem;padding:2px 6px;white-space:nowrap"
                onclick="AttendanceModule.viewOnMap(${r.id}, '${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}')">
                <i data-lucide="map-pin" style="width:11px;height:11px"></i> View Map
              </button>
              ${r.location_flagged ? '<span class="badge badge-absent" style="font-size:0.68rem">⚠ Flagged</span>' : ''}
            </div>`;
          })()}
        </td>
        <td>
          ${r.face_confidence
            ? `<span class="text-sm font-semibold" style="color:${+r.face_confidence >= 0.7 ? 'var(--success)' : 'var(--warning)'}">
                ${Math.round(+r.face_confidence * 100)}%</span>`
            : '—'}
        </td>
        <td>
          <div class="table-actions">
            <button class="btn btn-ghost btn-sm btn-icon" title="Correct record"
              onclick="AttendanceModule.openCorrectModal(${r.id}, '${Utils.jsArg(r.first_name + ' ' + r.last_name)}', '${r.check_in || ''}', '${r.check_out || ''}', '${Utils.jsArg(r.status)}')">
              <i data-lucide="pencil" style="width:14px;height:14px"></i>
            </button>
            ${r.check_in && !r.check_out ? `
              <button class="btn btn-secondary btn-sm" onclick="AttendanceModule.manualCheckOut(${r.employee_id})">
                Check Out
              </button>` : ''}
          </div>
        </td>
      </tr>`).join('');

    document.getElementById('att-pagination').innerHTML = Utils.pagination(
      pagination.current_page,
      pagination.last_page,
      pagination.total,
      pagination.per_page,
      `(p) => { AttendanceModule.currentPage = p; AttendanceModule.loadData(); }`
    );
    safeIcons();
  },

  onSearch: Utils.debounce(function(val) {
    AttendanceModule.currentPage = 1;
    AttendanceModule.loadData();
  }, 400),

  onFilter() {
    this.currentPage = 1;
    this.loadData();
  },

  async exportData() {
    const date   = document.getElementById('att-date')?.value || new Date().toISOString().split('T')[0];
    const res    = await API.getWithParams('/reports/daily', { date });
    if (res?.success) Utils.exportCSV(res.data.records, `attendance_${date}`);
  },

  openCheckInModal()  { document.getElementById('checkin-modal').classList.add('open'); },
  closeCheckInModal() { document.getElementById('checkin-modal').classList.remove('open'); },

  getLocation() {
    if (!navigator.geolocation) return Toast.error('Error', 'Geolocation not supported');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        document.getElementById('ci-lat').value = pos.coords.latitude.toFixed(6);
        document.getElementById('ci-lng').value = pos.coords.longitude.toFixed(6);
        Toast.success('Location', 'GPS coordinates captured');
      },
      () => Toast.error('Error', 'Could not get location')
    );
  },

  searchDebounce: null,
  async searchEmployee(val) {
    clearTimeout(this.searchDebounce);
    const sug = document.getElementById('emp-suggestions');
    if (val.length < 2) { sug.style.display = 'none'; return; }
    this.searchDebounce = setTimeout(async () => {
      const res = await API.getWithParams('/employees', { search: val, limit: 8 });
      if (!res?.success || !res.data.length) { sug.style.display = 'none'; return; }
      sug.style.display = 'block';
      sug.innerHTML = res.data.map(e => `
        <div style="padding:10px 14px;cursor:pointer;font-size:0.875rem;border-bottom:1px solid var(--border-light)"
          onmousedown="AttendanceModule.selectEmployee(${e.id}, '${Utils.jsArg(e.first_name + ' ' + e.last_name)}')"
          onmouseover="this.style.background='var(--bg)'" onmouseout="this.style.background=''">
          <strong>${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}</strong>
          <span style="color:var(--text-muted);margin-left:6px">${Utils.esc(e.staff_id)}</span>
        </div>`).join('');
    }, 250);
  },

  selectEmployee(id, name) {
    document.getElementById('ci-emp-id').value = id;
    document.getElementById('ci-emp-search').value = name;
    document.getElementById('emp-suggestions').style.display = 'none';
  },

  async submitCheckIn() {
    const empId = document.getElementById('ci-emp-id').value;
    const lat   = document.getElementById('ci-lat').value;
    const lng   = document.getElementById('ci-lng').value;
    if (!empId) return Toast.error('Error', 'Please select an employee');
    if (!lat || !lng) return Toast.error('Error', 'Please provide GPS coordinates');

    const body = {
      employee_id:        parseInt(empId),
      latitude:           parseFloat(lat),
      longitude:          parseFloat(lng),
      is_manual_override: true,   // tells server to skip face verification & log as HR override
    };

    const res = await API.post('/attendance/check-in', body);
    if (res?.success) {
      Toast.success('Check-In Recorded', res.message);
      this.closeCheckInModal();
      await this.loadTodaySummary();
      await this.loadData();
    }
  },

  async manualCheckOut(empId) {
    if (!confirm('Record check-out for this employee? This will be logged as an HR manual override.')) return;
    const res = await API.post('/attendance/check-out', {
      employee_id:        empId,
      latitude:           0,
      longitude:          0,
      is_manual_override: true,   // server skips face verification, marks as HR override
    });
    if (res?.success) {
      Toast.success('Check-Out Recorded', res.message);
      await this.loadData();
    }
  },

  openCorrectModal(id, name, checkIn, checkOut, status) {
    // Inject correction modal if not present
    if (!document.getElementById('correct-modal')) {
      const modal = document.createElement('div');
      modal.innerHTML = `
        <div class="modal-overlay" id="correct-modal">
          <div class="modal modal-sm">
            <div class="modal-header">
              <span class="modal-title">Correct Attendance</span>
              <button class="modal-close" onclick="AttendanceModule.closeCorrectModal()">✕</button>
            </div>
            <div class="modal-body">
              <p class="text-muted text-sm mb-4" id="correct-emp-name"></p>
              <input type="hidden" id="correct-log-id">
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Check In</label>
                  <input type="datetime-local" id="correct-checkin" class="form-control">
                </div>
                <div class="form-group">
                  <label class="form-label">Check Out</label>
                  <input type="datetime-local" id="correct-checkout" class="form-control">
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Status</label>
                <select id="correct-status" class="form-control">
                  <option value="present">Present</option>
                  <option value="late">Late</option>
                  <option value="absent">Absent</option>
                  <option value="half_day">Half Day</option>
                  <option value="on_leave">On Leave</option>
                  <option value="remote">Remote</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Notes</label>
                <input type="text" id="correct-notes" class="form-control" placeholder="Reason for correction…">
              </div>
            </div>
            <div class="modal-footer">
              <button class="btn btn-secondary" onclick="AttendanceModule.closeCorrectModal()">Cancel</button>
              <button class="btn btn-primary" onclick="AttendanceModule.submitCorrection()">
                <i data-lucide="check" style="width:16px;height:16px"></i> Save Correction
              </button>
            </div>
          </div>
        </div>`;
      document.body.appendChild(modal.firstElementChild);
    }

    document.getElementById('correct-log-id').value = id;
    document.getElementById('correct-emp-name').textContent = `Employee: ${name}`;
    document.getElementById('correct-checkin').value  = checkIn  ? checkIn.replace(' ', 'T').slice(0,16) : '';
    document.getElementById('correct-checkout').value = checkOut ? checkOut.replace(' ', 'T').slice(0,16) : '';
    document.getElementById('correct-status').value   = status || 'present';
    document.getElementById('correct-notes').value    = '';
    document.getElementById('correct-modal').classList.add('open');
    safeIcons();
  },

  closeCorrectModal() {
    document.getElementById('correct-modal')?.classList.remove('open');
  },

  async submitCorrection() {
    const id       = document.getElementById('correct-log-id').value;
    const checkIn  = document.getElementById('correct-checkin').value;
    const checkOut = document.getElementById('correct-checkout').value;
    const status   = document.getElementById('correct-status').value;
    const notes    = document.getElementById('correct-notes').value;

    const body = { status };
    if (checkIn)  body.check_in  = checkIn.replace('T', ' ') + ':00';
    if (checkOut) body.check_out = checkOut.replace('T', ' ') + ':00';
    if (notes)    body.notes     = notes;

    const res = await API.patch(`/attendance/${id}/correct`, body);
    if (res?.success) {
      Toast.success('Corrected', 'Attendance record updated successfully');
      this.closeCorrectModal();
      await this.loadData();
    }
  },

  /* ================================================================
     FIELD WORKER LOCATION MAP
  ================================================================ */
  async viewOnMap(logId, empName) {
    const res = await API.get(`/attendance/${logId}/location`);
    if (!res?.success) return;
    const d = res.data;

    // Remove existing modal
    document.getElementById('location-map-modal')?.remove();

    const ciLat = parseFloat(d.check_in_lat) || 0;
    const ciLng = parseFloat(d.check_in_lng) || 0;
    const coLat = parseFloat(d.check_out_lat) || 0;
    const coLng = parseFloat(d.check_out_lng) || 0;
    const hasCO = d.check_out && coLat && coLng;

    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="location-map-modal">
        <div class="modal" style="max-width:720px;width:96vw">
          <div class="modal-header">
            <span class="modal-title">
              <i data-lucide="map-pin" style="width:18px;height:18px;color:var(--primary)"></i>
              Location — ${Utils.esc(empName)}
            </span>
            <div style="display:flex;gap:8px;align-items:center">
              ${d.location_flagged
                ? `<span class="badge badge-absent" style="margin-right:4px">⚠ Flagged</span>
                   <button class="btn btn-ghost btn-sm" style="color:var(--text-muted);font-size:0.78rem"
                     onclick="AttendanceModule.flagLocation(${logId}, false)">
                     <i data-lucide="flag-off" style="width:12px;height:12px"></i> Remove Flag
                   </button>`
                : `<button class="btn btn-ghost btn-sm" style="color:var(--warning);font-size:0.78rem"
                    onclick="AttendanceModule.flagLocation(${logId}, true)">
                    <i data-lucide="flag" style="width:12px;height:12px"></i> Flag Suspicious
                  </button>`}
              <button class="modal-close" onclick="document.getElementById('location-map-modal')?.remove()">✕</button>
            </div>
          </div>
          <div class="modal-body" style="padding:0">
            <!-- Map -->
            <div style="width:100%;height:350px;background:var(--bg);position:relative" id="loc-map-container">
              <iframe
                width="100%" height="100%" frameborder="0" scrolling="no" style="border:0"
                src="https://www.openstreetmap.org/export/embed.html?bbox=${(ciLng - 0.005).toFixed(6)}%2C${(ciLat - 0.005).toFixed(6)}%2C${(Math.max(ciLng, coLng || ciLng) + 0.005).toFixed(6)}%2C${(Math.max(ciLat, coLat || ciLat) + 0.005).toFixed(6)}&layer=mapnik&marker=${ciLat}%2C${ciLng}">
              </iframe>
            </div>

            <!-- Location Details -->
            <div style="padding:16px 20px">
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
                <!-- Clock In -->
                <div style="background:rgba(34,197,94,0.06);border:1px solid rgba(34,197,94,0.2);border-radius:10px;padding:14px">
                  <div style="font-weight:700;color:#166534;margin-bottom:8px;display:flex;align-items:center;gap:6px">
                    <i data-lucide="log-in" style="width:14px;height:14px"></i> Clock In
                  </div>
                  <div class="text-sm" style="margin-bottom:4px">
                    <strong>Time:</strong> ${d.check_in ? Utils.formatTime(d.check_in) : '—'}
                  </div>
                  <div class="text-sm" style="margin-bottom:4px">
                    <strong>GPS:</strong> ${ciLat.toFixed(6)}, ${ciLng.toFixed(6)}
                    ${d.check_in_accuracy ? ` (±${Math.round(d.check_in_accuracy)}m)` : ''}
                  </div>
                  ${d.check_in_address ? `<div class="text-sm" style="margin-bottom:4px">
                    <strong>Address:</strong> ${Utils.esc(d.check_in_address)}
                  </div>` : ''}
                  ${d.check_in_device ? `<div class="text-sm text-muted" style="font-size:0.75rem">
                    Device: ${Utils.esc(d.check_in_device)}
                  </div>` : ''}
                  <a href="https://www.google.com/maps?q=${ciLat},${ciLng}" target="_blank" rel="noopener"
                    class="btn btn-ghost btn-sm" style="margin-top:8px;font-size:0.75rem">
                    <i data-lucide="external-link" style="width:11px;height:11px"></i> Google Maps
                  </a>
                </div>

                <!-- Clock Out -->
                <div style="background:${hasCO ? 'rgba(239,68,68,0.06)' : 'var(--bg)'};border:1px solid ${hasCO ? 'rgba(239,68,68,0.2)' : 'var(--border)'};border-radius:10px;padding:14px">
                  <div style="font-weight:700;color:${hasCO ? '#991B1B' : 'var(--text-muted)'};margin-bottom:8px;display:flex;align-items:center;gap:6px">
                    <i data-lucide="log-out" style="width:14px;height:14px"></i> Clock Out
                  </div>
                  ${hasCO ? `
                    <div class="text-sm" style="margin-bottom:4px">
                      <strong>Time:</strong> ${Utils.formatTime(d.check_out)}
                    </div>
                    <div class="text-sm" style="margin-bottom:4px">
                      <strong>GPS:</strong> ${coLat.toFixed(6)}, ${coLng.toFixed(6)}
                      ${d.check_out_accuracy ? ` (±${Math.round(d.check_out_accuracy)}m)` : ''}
                    </div>
                    ${d.check_out_address ? `<div class="text-sm" style="margin-bottom:4px">
                      <strong>Address:</strong> ${Utils.esc(d.check_out_address)}
                    </div>` : ''}
                    ${d.check_out_device ? `<div class="text-sm text-muted" style="font-size:0.75rem">
                      Device: ${Utils.esc(d.check_out_device)}
                    </div>` : ''}
                    <a href="https://www.google.com/maps?q=${coLat},${coLng}" target="_blank" rel="noopener"
                      class="btn btn-ghost btn-sm" style="margin-top:8px;font-size:0.75rem">
                      <i data-lucide="external-link" style="width:11px;height:11px"></i> Google Maps
                    </a>
                  ` : '<div class="text-muted text-sm">Not yet clocked out</div>'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>`;

    document.body.appendChild(modal.firstElementChild);
    safeIcons();
  },

  async flagLocation(logId, flagged) {
    const res = await API.patch(`/attendance/${logId}/flag-location`, { flagged });
    if (res?.success) {
      Toast.success('Flagged', res.message);
      document.getElementById('location-map-modal')?.remove();
      await this.loadData();
    }
  },
};
