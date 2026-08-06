/* ============================================================
   SmartAttend — Reports Module
============================================================ */

const ReportsModule = {
  currentReport: 'daily',

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Reports & Analytics</h1>
          <p class="page-subtitle">Generate detailed attendance insights and export data</p>
        </div>
        <div style="display:flex;gap:8px">
          <button class="btn btn-secondary" onclick="ReportsModule.exportServer('csv')">
            <i data-lucide="file-spreadsheet" style="width:16px;height:16px"></i> Export CSV
          </button>
          <button class="btn btn-primary" onclick="ReportsModule.exportServer('pdf')">
            <i data-lucide="file-text" style="width:16px;height:16px"></i> Export PDF
          </button>
          <button class="btn btn-secondary" onclick="ReportsModule.exportServer('xlsx')">
            <i data-lucide="sheet" style="width:16px;height:16px"></i> Export XLSX
          </button>
        </div>
      </div>

      <!-- Report Type Tabs -->
      <div class="tabs">
        <button class="tab-btn active"  onclick="ReportsModule.switchReport('daily', this)">Daily</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('monthly', this)">Monthly</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('late', this)">Late Arrivals</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('absentee', this)">Absentees</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('overtime', this)">Overtime</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('individual', this)">Individual Staff</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('exceptions', this)">Exceptions</button>
        <button class="tab-btn"         onclick="ReportsModule.switchReport('leave', this)">Leave</button>
      </div>

      <!-- Filters -->
      <div class="toolbar" id="report-filters">
        <input type="date" id="rp-date"  class="form-control" style="width:160px" value="${new Date().toISOString().split('T')[0]}">
        <input type="month" id="rp-month" class="form-control" style="width:160px;display:none" value="${new Date().toISOString().slice(0,7)}">
        <div style="display:flex;gap:8px" id="rp-range-fields" style="display:none">
          <input type="date" id="rp-from" class="form-control" style="width:160px" value="${new Date(Date.now()-30*864e5).toISOString().split('T')[0]}">
          <input type="date" id="rp-to"   class="form-control" style="width:160px" value="${new Date().toISOString().split('T')[0]}">
        </div>
        <select id="rp-field-worker" class="form-control" style="width:160px">
          <option value="">All Workers</option>
          <option value="1">Field Workers</option>
          <option value="0">Office Workers</option>
        </select>
        <select id="rp-employee" class="form-control" style="width:200px;display:none">
          <option value="">Select employee…</option>
        </select>
        <select id="rp-status" class="form-control" style="width:150px;display:none">
          <option value="">All Statuses</option>
          <option value="present">Present</option>
          <option value="late">Late</option>
          <option value="absent">Absent</option>
          <option value="on_leave">On Leave</option>
        </select>
        <select id="rp-exc-type" class="form-control" style="width:210px;display:none">
          <option value="">All Exception Types</option>
          <option value="missing_checkout">Missing Clock-Out</option>
          <option value="late">Late Arrivals</option>
          <option value="early_departure">Early Departures</option>
          <option value="unapproved_correction">Unapproved Corrections</option>
          <option value="unapproved_early_checkout">Unapproved Early Clock-Outs</option>
          <option value="presence_flag">Presence Integrity</option>
        </select>
        <select id="rp-leave-type" class="form-control" style="width:170px;display:none">
          <option value="">All Leave Types</option>
          <option value="annual">Annual</option>
          <option value="sick">Sick</option>
          <option value="casual">Casual</option>
          <option value="emergency">Emergency</option>
          <option value="maternity">Maternity</option>
          <option value="paternity">Paternity</option>
          <option value="unpaid">Unpaid</option>
          <option value="other">Other</option>
        </select>
        <button class="btn btn-primary btn-sm" onclick="ReportsModule.loadReport()">
          <i data-lucide="search" style="width:14px;height:14px"></i> Generate
        </button>
      </div>

      <!-- Summary Cards -->
      <div id="report-summary" class="stat-grid" style="grid-template-columns:repeat(4,1fr);margin-bottom:20px"></div>

      <!-- Report Table -->
      <div class="card">
        <div class="card-header">
          <span class="card-title" id="report-table-title">Daily Attendance Report</span>
          <span class="card-subtitle" id="report-date-label"></span>
        </div>
        <div class="table-wrapper">
          <table id="report-table">
            <thead><tr id="report-thead"></tr></thead>
            <tbody id="report-tbody">
              <tr><td colspan="11" style="text-align:center;padding:60px">
                <p class="text-muted">Select filters and click Generate to load report</p>
              </td></tr>
            </tbody>
          </table>
        </div>
      </div>`;

    safeIcons();
    await this.loadReport();
  },

  switchReport(type, btn) {
    this.currentReport = type;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    const dateField  = document.getElementById('rp-date');
    const monthField = document.getElementById('rp-month');
    const rangeFields= document.getElementById('rp-range-fields');
    const empField   = document.getElementById('rp-employee');
    const statusField= document.getElementById('rp-status');
    const fwField    = document.getElementById('rp-field-worker');
    const excField   = document.getElementById('rp-exc-type');
    const lvField    = document.getElementById('rp-leave-type');

    dateField.style.display   = type === 'daily'   ? '' : 'none';
    monthField.style.display  = type === 'monthly' ? '' : 'none';
    rangeFields.style.display = ['late','absentee','overtime','individual','exceptions','leave'].includes(type) ? 'flex' : 'none';
    empField.style.display    = ['individual','exceptions','leave'].includes(type) ? '' : 'none';
    statusField.style.display = type === 'individual' ? '' : 'none';
    excField.style.display    = type === 'exceptions' ? '' : 'none';
    lvField.style.display     = type === 'leave' ? '' : 'none';
    fwField.style.display     = ['individual','exceptions','leave'].includes(type) ? 'none' : '';

    if (['individual','exceptions','leave'].includes(type) && empField.options.length <= 1) this.loadEmployeeOptions();

    // Leave report spans the whole leave year by default (data is rarely in the
    // current month only), so widen the range to year-to-date when this tab opens.
    if (type === 'leave') {
      const y = new Date().getFullYear();
      const fromEl = document.getElementById('rp-from');
      const toEl   = document.getElementById('rp-to');
      if (fromEl) fromEl.value = `${y}-01-01`;
      if (toEl)   toEl.value   = new Date().toISOString().split('T')[0];
    }

    const titles = {
      daily:    'Daily Attendance Report',
      monthly:  'Monthly Attendance Summary',
      late:     'Late Arrival Report',
      absentee: 'Absentee Report',
      overtime: 'Overtime Report',
      leave:    'Leave Report',
      individual: 'Individual Staff Report',
      exceptions: 'Attendance Exception Report',
    };
    document.getElementById('report-table-title').textContent = titles[type];
    this.loadReport();
  },

  async loadEmployeeOptions() {
    const sel = document.getElementById('rp-employee');
    const res = await API.getWithParams('/employees', { limit: 500 });
    if (sel && res?.data) {
      sel.innerHTML = '<option value="">Select employee…</option>' + res.data
        .map(e => `<option value="${e.id}">${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)} (${Utils.esc(e.staff_id || '')})</option>`)
        .join('');
    }
  },

  async loadReport() {
    const tbody  = document.getElementById('report-tbody');
    const thead  = document.getElementById('report-thead');
    tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:40px">
      <div class="flex justify-center"><div class="spinner"></div></div></td></tr>`;

    let res, params = {};
    const fw = document.getElementById('rp-field-worker')?.value;
    if (fw) params.field_worker = fw;

    if (this.currentReport === 'daily') {
      params.date = document.getElementById('rp-date')?.value;
      document.getElementById('report-date-label').textContent = Utils.formatDate(params.date);
      res = await API.getWithParams('/reports/daily', params);
    } else if (this.currentReport === 'monthly') {
      const month = document.getElementById('rp-month')?.value || new Date().toISOString().slice(0,7);
      const [year, m] = month.split('-');
      params.year = year; params.month = m;
      document.getElementById('report-date-label').textContent = new Date(month).toLocaleDateString('en-NG',{year:'numeric',month:'long'});
      res = await API.getWithParams('/reports/monthly', params);
    } else if (this.currentReport === 'individual') {
      const empId = document.getElementById('rp-employee')?.value;
      if (!empId) {
        document.getElementById('report-summary').innerHTML = '';
        thead.innerHTML = '';
        tbody.innerHTML = `<tr><td colspan="11" style="text-align:center;padding:50px"><p class="text-muted">Select an employee and click Generate</p></td></tr>`;
        return;
      }
      params.employee_id = empId;
      params.from = document.getElementById('rp-from')?.value;
      params.to   = document.getElementById('rp-to')?.value;
      const st = document.getElementById('rp-status')?.value;
      if (st) params.status = st;
      delete params.field_worker;
      document.getElementById('report-date-label').textContent = `${Utils.formatDate(params.from)} — ${Utils.formatDate(params.to)}`;
      res = await API.getWithParams('/reports/employee', params);
    } else if (this.currentReport === 'exceptions') {
      params.from = document.getElementById('rp-from')?.value;
      params.to   = document.getElementById('rp-to')?.value;
      const empId = document.getElementById('rp-employee')?.value;
      if (empId) params.employee_id = empId;
      const excType = document.getElementById('rp-exc-type')?.value;
      if (excType) params.type = excType;
      delete params.field_worker;
      document.getElementById('report-date-label').textContent = `${Utils.formatDate(params.from)} — ${Utils.formatDate(params.to)}`;
      res = await API.getWithParams('/reports/exceptions', params);
    } else if (this.currentReport === 'leave') {
      params.from = document.getElementById('rp-from')?.value;
      params.to   = document.getElementById('rp-to')?.value;
      const empId = document.getElementById('rp-employee')?.value;
      if (empId) params.employee_id = empId;
      const lt = document.getElementById('rp-leave-type')?.value;
      if (lt) params.leave_type = lt;
      delete params.field_worker;
      document.getElementById('report-date-label').textContent = `${Utils.formatDate(params.from)} — ${Utils.formatDate(params.to)}`;
      res = await API.getWithParams('/reports/leave', params);
    } else {
      params.from = document.getElementById('rp-from')?.value;
      params.to   = document.getElementById('rp-to')?.value;
      document.getElementById('report-date-label').textContent = `${Utils.formatDate(params.from)} — ${Utils.formatDate(params.to)}`;
      res = await API.getWithParams(`/reports/${this.currentReport === 'absentee' ? 'absentee' : this.currentReport}`, params);
    }

    if (!res?.success) return;

    this.lastData = res.data;

    if (this.currentReport === 'daily') {
      this.renderDailyReport(res.data, thead, tbody);
    } else if (this.currentReport === 'monthly') {
      this.renderMonthlyReport(res.data, thead, tbody);
    } else if (this.currentReport === 'late') {
      this.renderLateReport(res.data, thead, tbody);
    } else if (this.currentReport === 'absentee') {
      this.renderAbsenteeReport(res.data, thead, tbody);
    } else if (this.currentReport === 'overtime') {
      this.renderOvertimeReport(res.data, thead, tbody);
    } else if (this.currentReport === 'individual') {
      this.renderIndividualReport(res.data, thead, tbody);
    } else if (this.currentReport === 'exceptions') {
      this.renderExceptionsReport(res.data, thead, tbody);
    } else if (this.currentReport === 'leave') {
      this.renderLeaveReport(res.data, thead, tbody);
    }

    safeIcons();
  },

  renderLeaveReport(data, thead, tbody) {
    document.getElementById('report-summary').innerHTML = '';
    const records = data.records || [];
    const statusBadge = (s) => (Utils.statusBadge ? Utils.statusBadge(s) : Utils.esc(s));
    thead.innerHTML = `<tr>
      <th>Employee</th><th>Department</th><th>Leave Type</th><th>Days</th>
      <th>Allocation</th><th>Used</th><th>Remaining</th><th>Status</th>
      <th>Requested</th><th>Approved</th></tr>`;
    tbody.innerHTML = records.map(r => `
      <tr>
        <td><strong>${Utils.esc(r.employee)}</strong>
          <div class="text-muted" style="font-size:0.72rem">${Utils.esc(r.staff_id || '')}</div></td>
        <td>${Utils.esc(r.department) || '—'}</td>
        <td><span class="badge badge-leave">${Utils.esc((r.leave_type || '').replace(/_/g,' '))}</span></td>
        <td><strong>${r.days}</strong></td>
        <td>${r.allocation}</td>
        <td>${r.used}</td>
        <td>${r.remaining === '—' ? '—' : `<strong>${r.remaining}</strong>`}</td>
        <td>${statusBadge(r.status)}</td>
        <td class="text-sm">${r.date_requested ? Utils.formatDate(r.date_requested) : '—'}</td>
        <td class="text-sm">${r.date_approved ? Utils.formatDate(r.date_approved) : '—'}</td>
      </tr>`).join('') || `<tr><td colspan="10"><div class="empty-state"><div class="empty-state-icon">🏖️</div><h3>No leave records in this range</h3></div></td></tr>`;
  },

  renderExceptionsReport(data, thead, tbody) {
    const s = data.summary || {};
    const summaryEl = document.getElementById('report-summary');
    summaryEl.style.gridTemplateColumns = 'repeat(6,1fr)';
    const card = (val, label, icon, cls) => `
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon ${cls}"><i data-lucide="${icon}" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${val}</div><div class="stat-label">${label}</div></div>
      </div>`;
    summaryEl.innerHTML =
      card(s.missing_checkout ?? 0, 'Missing Clock-Out', 'log-out', 'yellow') +
      card(s.late ?? 0, 'Late Arrivals', 'clock', 'red') +
      card(s.early_departure ?? 0, 'Early Departures', 'timer', 'yellow') +
      card(s.unapproved_correction ?? 0, 'Unappr. Corrections', 'edit', 'blue') +
      card(s.unapproved_early_checkout ?? 0, 'Unappr. Early-Outs', 'alert-triangle', 'blue') +
      card(s.presence_flag ?? 0, 'Presence Integrity', 'shield-alert', 'red');
    safeIcons();

    const typeBadge = {
      missing_checkout:          '<span class="badge badge-pending" style="background:rgba(245,158,11,0.15);color:#d97706">Missing Clock-Out</span>',
      late:                      '<span class="badge badge-late">Late Arrival</span>',
      early_departure:           '<span class="badge badge-pending" style="background:rgba(245,158,11,0.15);color:#d97706">Early Departure</span>',
      unapproved_correction:     '<span class="badge badge-primary">Unapproved Correction</span>',
      unapproved_early_checkout: '<span class="badge badge-primary">Unapproved Early Clock-Out</span>',
      presence_flag:             '<span class="badge badge-absent">Presence Integrity</span>',
    };

    thead.innerHTML = `<tr><th>Date</th><th>Employee</th><th>Staff ID</th><th>Department</th><th>Exception</th><th>Details</th></tr>`;
    tbody.innerHTML = (data.records || []).map(r => `
      <tr>
        <td>${Utils.formatDate(r.date)}</td>
        <td><strong>${Utils.esc(r.name)}</strong></td>
        <td>${Utils.esc(r.staff_id)||'—'}</td>
        <td>${Utils.esc(r.department)||'—'}</td>
        <td>${typeBadge[r.type] || Utils.esc(r.type_label)}</td>
        <td style="color:var(--text-muted);font-size:0.82rem">${Utils.esc(r.details)||'—'}</td>
      </tr>`).join('') || `<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">✅</div><h3>No exceptions found in this range</h3></div></td></tr>`;
  },

  renderIndividualReport(data, thead, tbody) {
    const e = data.employee || {};
    const s = data.stats || {};
    document.getElementById('report-date-label').textContent =
      `${Utils.esc(e.name || '')} • ${Utils.esc(e.department || '—')} • ${Utils.esc(e.position || '')}`;

    const card = (val, label, cls) => `
      <div class="stat-card" style="padding:14px">
        <div class="stat-info"><div class="stat-value ${cls||''}">${val}</div><div class="stat-label">${label}</div></div>
      </div>`;
    document.getElementById('report-summary').style.gridTemplateColumns = 'repeat(4,1fr)';
    document.getElementById('report-summary').innerHTML =
      card(`${s.performance_score ?? 0}`, 'Performance Score', 'text-primary') +
      card(`${s.attendance_pct ?? 0}%`, 'Attendance', 'text-success') +
      card(`${s.punctuality_pct ?? 0}%`, 'Punctuality') +
      card(`${s.longest_streak ?? 0}`, 'Longest Streak') +
      card(`${s.present ?? 0}`, 'Present', 'text-success') +
      card(`${s.absent ?? 0}`, 'Absent', 'text-danger') +
      card(`${s.late ?? 0}`, 'Late Arrivals', 'text-warning') +
      card(`${s.on_leave ?? 0}`, 'On Leave') +
      card(`${s.early_arrival ?? 0}`, 'Early Arrivals') +
      card(`${s.early_departure ?? 0}`, 'Early Departures') +
      card(`${s.total_work_hours ?? 0}h`, 'Total Hours') +
      card(`${s.overtime_hours ?? 0}h`, 'Overtime');

    thead.innerHTML = `<tr>
      <th>Date</th><th>Status</th><th>Check In</th><th>Check Out</th><th>Hours</th>
      <th>Geo</th><th>Location</th><th>Device</th><th>Notes</th>
    </tr>`;

    const records = data.records || [];
    if (!records.length) {
      tbody.innerHTML = `<tr><td colspan="9"><div class="empty-state"><div class="empty-state-icon">📋</div><h3>No records in range</h3></div></td></tr>`;
      return;
    }
    tbody.innerHTML = records.map(r => `
      <tr>
        <td>${Utils.formatDate(r.date)}</td>
        <td>${Utils.statusBadge(r.status || 'absent')}</td>
        <td class="${r.is_late ? 'text-warning' : ''}">${r.check_in ? Utils.formatTime(r.check_in) : '—'}</td>
        <td>${r.check_out ? Utils.formatTime(r.check_out) : '—'}</td>
        <td>${r.work_hours ? r.work_hours + 'h' : '—'}</td>
        <td>${r.is_geofence_valid === null || r.is_geofence_valid === undefined ? '—' : r.is_geofence_valid ? '✅' : '❌'}</td>
        <td>${r.check_in_address
          ? `<span class="text-sm" style="max-width:140px;display:inline-block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${Utils.esc(r.check_in_address)}">${Utils.esc(r.check_in_address)}</span>`
          : '—'}</td>
        <td>${r.check_in_device ? Utils.esc(r.check_in_device) : '—'}</td>
        <td>${r.notes ? `<span class="text-sm" title="${Utils.esc(r.notes)}">${Utils.esc(String(r.notes).slice(0,40))}</span>` : '—'}</td>
      </tr>`).join('');
  },

  renderDailyReport(data, thead, tbody) {
    const s = data.summary;
    document.getElementById('report-summary').innerHTML = `
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon blue"><i data-lucide="users" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.total}</div><div class="stat-label">Total</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon green"><i data-lucide="user-check" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.present}</div><div class="stat-label">Present</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon red"><i data-lucide="user-x" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.absent}</div><div class="stat-label">Absent</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon yellow"><i data-lucide="clock" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.late}</div><div class="stat-label">Late</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon green"><i data-lucide="shield-check" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.presence_passed ?? 0}</div><div class="stat-label">Presence Passed</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon red"><i data-lucide="shield-alert" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${s.presence_flagged ?? 0}</div><div class="stat-label">Presence Flagged</div></div>
      </div>`;
    document.getElementById('report-summary').style.gridTemplateColumns = 'repeat(6,1fr)';
    safeIcons();

    thead.innerHTML = `<tr>
      <th>Staff ID</th><th>Name</th><th>Department</th><th>Branch</th>
      <th>Check In</th><th>Check Out</th><th>Hours</th><th>Status</th>
      <th>Geo</th><th>Location</th><th>Face</th><th>Presence</th>
    </tr>`;

    if (!data.records.length) {
      tbody.innerHTML = `<tr><td colspan="12"><div class="empty-state"><div class="empty-state-icon">📋</div><h3>No records</h3></div></td></tr>`;
      return;
    }

    // Presence-integrity cell: passed / flagged / pending checks / n-a.
    const presenceCell = (r) => {
      if (r.presence_status === 'flagged')
        return `<span class="badge badge-absent" title="${Utils.esc(r.presence_flag_reason || 'Flagged')}">⚠ ${(+r.presence_checks_passed||0)}/${(+r.presence_checks_total||0)}</span>`;
      if (r.presence_status === 'passed')
        return `<span class="badge" style="background:rgba(16,185,129,0.14);color:#065f46">✓ ${(+r.presence_checks_passed||0)}/${(+r.presence_checks_total||0)}</span>`;
      if (r.presence_status === 'no_checks')
        return `<span class="text-muted text-sm" title="Clocked in; no checks resolved yet">—</span>`;
      return `<span class="text-muted text-sm">n/a</span>`;
    };

    tbody.innerHTML = data.records.map(r => `
      <tr>
        <td>${Utils.esc(r.staff_id)}</td>
        <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong></td>
        <td>${Utils.esc(r.department) || '—'}</td>
        <td>${Utils.esc(r.branch) || '—'}</td>
        <td class="${r.is_late ? 'text-warning' : ''}">${r.check_in ? Utils.formatTime(r.check_in) : '—'}</td>
        <td>${r.check_out ? Utils.formatTime(r.check_out) : '—'}</td>
        <td>${r.work_hours ? r.work_hours + 'h' : '—'}</td>
        <td>${Utils.statusBadge(r.status || 'absent')}</td>
        <td>${r.is_geofence_valid === null ? '—' : r.is_geofence_valid ? '✅' : '❌'}</td>
        <td>${r.check_in_address
          ? `<span class="text-sm" style="max-width:120px;display:inline-block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${Utils.esc(r.check_in_address)}">${Utils.esc(r.check_in_address)}</span>`
          : (r.is_field_worker ? '<span class="text-muted text-sm">No address</span>' : '—')}</td>
        <td>${r.face_confidence ? Math.round(+r.face_confidence*100) + '%' : '—'}</td>
        <td>${presenceCell(r)}</td>
      </tr>`).join('');
  },

  renderMonthlyReport(data, thead, tbody) {
    document.getElementById('report-summary').innerHTML = '';
    thead.innerHTML = `<tr>
      <th>Staff ID</th><th>Name</th><th>Department</th><th>Branch</th>
      <th>Present</th><th>Absent</th><th>Late</th><th>On Leave</th>
      <th>Work Hours</th><th>Overtime</th>
    </tr>`;
    if (!data.records.length) {
      tbody.innerHTML = `<tr><td colspan="10"><div class="empty-state"><div class="empty-state-icon">📋</div><h3>No records</h3></div></td></tr>`;
      return;
    }
    tbody.innerHTML = data.records.map(r => `
      <tr>
        <td>${Utils.esc(r.staff_id)}</td>
        <td><strong>${Utils.esc(r.name)}</strong></td>
        <td>${Utils.esc(r.department) || '—'}</td>
        <td>${Utils.esc(r.branch) || '—'}</td>
        <td><span class="badge badge-present">${r.present}</span></td>
        <td><span class="badge badge-absent">${r.absent}</span></td>
        <td><span class="badge badge-late">${r.late}</span></td>
        <td><span class="badge badge-leave">${r.on_leave}</span></td>
        <td><strong>${r.work_hours}h</strong></td>
        <td>${r.overtime > 0 ? `<span class="badge badge-primary">${r.overtime}h</span>` : '—'}</td>
      </tr>`).join('');
  },

  renderLateReport(data, thead, tbody) {
    const rankings = data.rankings || [];
    document.getElementById('report-summary').style.gridTemplateColumns = 'repeat(4,1fr)';
    document.getElementById('report-summary').innerHTML = `
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon yellow"><i data-lucide="clock" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${data.total}</div><div class="stat-label">Total Late Arrivals</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon red"><i data-lucide="timer" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${data.total_minutes ?? 0}</div><div class="stat-label">Total Minutes Late</div></div>
      </div>
      ${rankings[0] ? `<div class="stat-card" style="padding:14px;grid-column:3/5">
        <div class="stat-icon blue"><i data-lucide="user" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value" style="font-size:1rem">${Utils.esc(rankings[0].name)}</div><div class="stat-label">Most Late (${rankings[0].late_count}×, ${rankings[0].total_minutes}m)</div></div>
      </div>` : ''}`;
    safeIcons();

    thead.innerHTML = `<tr><th>Date</th><th>Staff ID</th><th>Name</th><th>Department</th><th>Branch</th><th>Check In</th><th>Shift Start</th><th>Min Late</th></tr>`;
    tbody.innerHTML = (data.records || []).map(r => `
      <tr>
        <td>${Utils.formatDate(r.date)}</td>
        <td>${Utils.esc(r.staff_id)}</td>
        <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong></td>
        <td>${Utils.esc(r.department)||'—'}</td>
        <td>${Utils.esc(r.branch)||'—'}</td>
        <td style="color:var(--warning);font-weight:600">${r.check_in ? Utils.formatTime(r.check_in) : '—'}</td>
        <td>${r.shift_start || '—'}</td>
        <td>${r.minutes_late != null ? `<span class="badge badge-late">${r.minutes_late}m</span>` : '—'}</td>
      </tr>`).join('') || `<tr><td colspan="8"><div class="empty-state"><h3>No late arrivals found</h3></div></td></tr>`;
  },

  renderAbsenteeReport(data, thead, tbody) {
    const rankings = data.rankings || [];
    document.getElementById('report-summary').style.gridTemplateColumns = 'repeat(4,1fr)';
    document.getElementById('report-summary').innerHTML = `
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon red"><i data-lucide="user-x" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${data.total}</div><div class="stat-label">Total Absences</div></div>
      </div>
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon yellow"><i data-lucide="users" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${rankings.length}</div><div class="stat-label">Staff Affected</div></div>
      </div>
      ${rankings[0] ? `<div class="stat-card" style="padding:14px;grid-column:3/5">
        <div class="stat-icon blue"><i data-lucide="user" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value" style="font-size:1rem">${Utils.esc(rankings[0].name)}</div><div class="stat-label">Most Absent (${rankings[0].absences}×, max ${rankings[0].max_consecutive} in a row)</div></div>
      </div>` : ''}`;
    safeIcons();

    // Show per-employee summary (with consecutive streaks) when available, else the daily list.
    if (rankings.length) {
      thead.innerHTML = `<tr><th>#</th><th>Staff ID</th><th>Name</th><th>Department</th><th>Total Absences</th><th>Max Consecutive</th></tr>`;
      tbody.innerHTML = rankings.map((r, i) => `
        <tr>
          <td><strong>${i + 1}</strong></td>
          <td>${Utils.esc(r.staff_id)}</td>
          <td><strong>${Utils.esc(r.name)}</strong></td>
          <td>${Utils.esc(r.department)||'—'}</td>
          <td><span class="badge badge-absent">${r.absences}</span></td>
          <td>${r.max_consecutive > 1 ? `<span class="badge badge-late">${r.max_consecutive} days</span>` : r.max_consecutive}</td>
        </tr>`).join('');
      return;
    }
    thead.innerHTML = `<tr><th>Date</th><th>Staff ID</th><th>Name</th><th>Department</th><th>Branch</th></tr>`;
    tbody.innerHTML = (data.records || []).map(r => `
      <tr>
        <td>${Utils.formatDate(r.date)}</td>
        <td>${Utils.esc(r.staff_id)}</td>
        <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong></td>
        <td>${Utils.esc(r.department)||'—'}</td>
        <td>${Utils.esc(r.branch)||'—'}</td>
      </tr>`).join('') || `<tr><td colspan="5"><div class="empty-state"><h3>No absences found</h3></div></td></tr>`;
  },

  renderOvertimeReport(data, thead, tbody) {
    document.getElementById('report-summary').innerHTML = '';
    thead.innerHTML = `<tr><th>Staff ID</th><th>Name</th><th>Department</th><th>Total Overtime</th><th>Days</th></tr>`;
    tbody.innerHTML = data.records.map(r => `
      <tr>
        <td>${Utils.esc(r.staff_id)}</td>
        <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong></td>
        <td>${Utils.esc(r.department)||'—'}</td>
        <td><span class="badge badge-primary">${r.total_overtime}h</span></td>
        <td>${r.days_with_overtime}</td>
      </tr>`).join('') || `<tr><td colspan="5"><div class="empty-state"><h3>No overtime records</h3></div></td></tr>`;
  },

  exportCurrent() {
    if (!this.lastData) return Toast.warning('No Data', 'Generate a report first');
    const records = this.lastData.records || this.lastData;
    if (Array.isArray(records)) Utils.exportCSV(records, `report_${this.currentReport}_${Date.now()}`);
    else Toast.warning('No Data', 'Nothing to export');
  },

  // ── Server-side CSV / PDF export ──────────────────────────────
  exportServer(format) {
    const token  = API.getToken();
    let type = 'monthly';
    if (this.currentReport === 'daily') type = 'daily';
    else if (this.currentReport === 'individual') type = 'employee';
    else if (['late','absentee','overtime','exceptions','leave'].includes(this.currentReport)) type = this.currentReport;

    let from = '', to = '';
    if (this.currentReport === 'daily') {
      const d = document.getElementById('rp-date')?.value || new Date().toISOString().split('T')[0];
      from = d; to = d;
    } else {
      from = document.getElementById('rp-from')?.value || new Date(Date.now()-30*864e5).toISOString().split('T')[0];
      to   = document.getElementById('rp-to')?.value   || new Date().toISOString().split('T')[0];
    }

    const exportParams = { type, format, from, to };
    if (this.currentReport === 'individual') {
      const empId = document.getElementById('rp-employee')?.value;
      if (!empId) return Toast.warning('No Employee', 'Select an employee first');
      exportParams.employee_id = empId;
      const st = document.getElementById('rp-status')?.value;
      if (st) exportParams.status = st;
    }
    if (this.currentReport === 'exceptions') {
      const empId = document.getElementById('rp-employee')?.value;
      if (empId) exportParams.employee_id = empId;
      const excType = document.getElementById('rp-exc-type')?.value;
      if (excType) exportParams.exception_type = excType;
    }
    if (this.currentReport === 'leave') {
      const empId = document.getElementById('rp-employee')?.value;
      if (empId) exportParams.employee_id = empId;
      const lt = document.getElementById('rp-leave-type')?.value;
      if (lt) exportParams.leave_type = lt;
    }
    const fwFilter = document.getElementById('rp-field-worker')?.value;
    if (fwFilter && !['individual','exceptions','leave'].includes(this.currentReport)) exportParams.field_worker = fwFilter;
    const params = new URLSearchParams(exportParams);
    const url = `/Attendance/api/index.php?_path=/reports/export&${params.toString()}`;

    // Open in a new tab — the server streams the file directly
    const a = document.createElement('a');
    a.href   = url;
    a.target = '_blank';
    // Inject token via query string as fallback (for downloads where headers can't be set)
    a.href += `&_token=${encodeURIComponent(token || '')}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  },

  lastData: null,
};
