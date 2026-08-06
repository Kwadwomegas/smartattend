/* ============================================================
   SmartAttend — Leave Management Module
============================================================ */

const LeavesModule = {
  currentPage:  1,
  _holidays:    [],  // cached holiday list for current (+next in Dec) year
  _holidayYear: 0,   // year the cache was populated for
  _leaveMap:    {},  // leave rows keyed by id (avoids unsafe inline onclick data)

  _lvTab: 'list',

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Leave Management</h1>
          <p class="page-subtitle">Review and manage employee leave requests</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-primary" onclick="LeavesModule.openRequestModal()">
            <i data-lucide="plus" style="width:16px;height:16px"></i> New Leave Request
          </button>
          <button class="btn btn-secondary" onclick="LeavesModule.openSelfLeaveModal()" title="Submit a leave request for yourself">
            <i data-lucide="user" style="width:16px;height:16px"></i> Apply for Self
          </button>
        </div>
      </div>

      <!-- Sub-tabs -->
      <div class="tabs" style="margin-bottom:20px">
        <button class="tab-btn active" onclick="LeavesModule.switchLvTab('list',this)">
          <i data-lucide="list" style="width:14px;height:14px;vertical-align:middle;margin-right:4px"></i>Requests
        </button>
        ${['supervisor','hr_manager','org_admin','super_admin'].includes(AuthModule.getUser()?.role) ? `
        <button class="tab-btn" onclick="LeavesModule.switchLvTab('team',this)">
          <i data-lucide="users" style="width:14px;height:14px;vertical-align:middle;margin-right:4px"></i>My Team
        </button>` : ''}
        <button class="tab-btn" onclick="LeavesModule.switchLvTab('balances',this)">
          <i data-lucide="wallet" style="width:14px;height:14px;vertical-align:middle;margin-right:4px"></i>Entitlements
        </button>
        <button class="tab-btn" onclick="LeavesModule.switchLvTab('calendar',this)">
          <i data-lucide="calendar" style="width:14px;height:14px;vertical-align:middle;margin-right:4px"></i>Calendar
        </button>
      </div>

      <div id="lv-tab-content">
        <!-- list view rendered below -->
      </div>

      <!-- Filters (shown in list tab only) -->
      <div class="toolbar" id="lv-filters" style="display:none">
        <select class="form-control" id="lv-status-filter" style="width:160px"
          onchange="LeavesModule.onFilter()">
          <option value="">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="pending_supervisor">Pending (Supervisor)</option>
          <option value="approved">Approved</option>
          <option value="returned">Returned</option>
          <option value="rejected">Rejected</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      <!-- Table (shown in list tab only) -->
      <div class="card" id="lv-table-card" style="display:none">
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Leave Type</th>
                <th>From</th>
                <th>To</th>
                <th>Days</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Requested</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="lv-table-body">
              <tr><td colspan="9" style="text-align:center;padding:40px">
                <div class="flex justify-center"><div class="spinner"></div></div>
              </td></tr>
            </tbody>
          </table>
        </div>
        <div id="lv-pagination"></div>
      </div>

      <!-- Leave Request Modal -->
      <div class="modal-overlay" id="leave-modal">
        <div class="modal">
          <div class="modal-header">
            <span class="modal-title">New Leave Request</span>
            <button class="modal-close" onclick="LeavesModule.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Employee <span class="required">*</span></label>
              <input type="text" id="lv-emp-search" class="form-control" placeholder="Search employee…"
                oninput="LeavesModule.searchEmployee(this.value)">
              <div id="lv-emp-suggestions" style="border:1px solid var(--border);border-radius:var(--radius-md);margin-top:4px;display:none;max-height:180px;overflow-y:auto;background:var(--surface);box-shadow:var(--shadow-md)"></div>
              <input type="hidden" id="lv-emp-id">
            </div>
            <div class="form-group">
              <label class="form-label">Leave Type <span class="required">*</span></label>
              <select id="lv-type" class="form-control">
                <option value="annual">Annual Leave</option>
                <option value="sick">Sick Leave</option>
                <option value="casual">Casual Leave</option>
                <option value="maternity">Maternity Leave</option>
                <option value="paternity">Paternity Leave</option>
                <option value="emergency">Emergency Leave</option>
                <option value="unpaid">Unpaid Leave</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Start Date <span class="required">*</span></label>
                <input type="date" id="lv-start" class="form-control"
                  oninput="LeavesModule.updateDayCount()">
              </div>
              <div class="form-group">
                <label class="form-label">End Date <span class="required">*</span></label>
                <input type="date" id="lv-end" class="form-control"
                  oninput="LeavesModule.updateDayCount()">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label" style="display:flex;align-items:center;gap:6px">
                Chargeable Days
                <span style="font-size:0.75rem;color:var(--text-muted);font-weight:400">(weekends &amp; holidays excluded)</span>
              </label>
              <div id="lv-end-display" class="form-control"
                style="background:var(--bg);color:var(--text-secondary);cursor:default;user-select:none">
                —
              </div>
              <input type="hidden" id="lv-days">
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="lv-reason" class="form-control" rows="3" placeholder="Reason for leave…"
                style="resize:vertical"></textarea>
            </div>
            <div class="form-group">
              <label class="form-label">Supporting Document <span style="color:var(--text-muted);font-weight:400">(optional)</span></label>
              <input type="file" id="lv-attachment" class="form-control" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx">
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:4px">PDF, JPG, PNG, DOC, DOCX (max 5MB)</div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="LeavesModule.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="LeavesModule.submitRequest()">Submit Request</button>
          </div>
        </div>
      </div>

      <!-- Review Modal -->
      <div class="modal-overlay" id="review-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Review Leave Request</span>
            <button class="modal-close" onclick="LeavesModule.closeReviewModal()">✕</button>
          </div>
          <div class="modal-body">
            <div id="review-details" class="mb-4"></div>
            <div class="form-group">
              <label class="form-label">Review Note (optional)</label>
              <textarea id="review-note" class="form-control" rows="3" placeholder="Add a note…"
                style="resize:vertical"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="LeavesModule.closeReviewModal()">Cancel</button>
            <button class="btn btn-danger" onclick="LeavesModule.submitReview('rejected')">Reject</button>
            <button class="btn btn-primary" onclick="LeavesModule.submitReview('approved')">Approve</button>
          </div>
        </div>
      </div>

      <!-- Supervisor Review Modal -->
      <div class="modal-overlay" id="supervisor-review-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Review Team Leave Request</span>
            <button class="modal-close" onclick="LeavesModule.closeSupervisorModal()">✕</button>
          </div>
          <div class="modal-body">
            <div id="sup-review-details" class="mb-4"></div>
            <div class="form-group">
              <label class="form-label">Comment <span style="font-size:0.75rem;color:var(--text-muted);font-weight:400">(required to reject or return)</span></label>
              <textarea id="sup-review-note" class="form-control" rows="3" placeholder="Add a comment…"
                style="resize:vertical"></textarea>
            </div>
          </div>
          <div class="modal-footer" style="flex-wrap:wrap;gap:8px">
            <button class="btn btn-secondary" onclick="LeavesModule.closeSupervisorModal()">Cancel</button>
            <button class="btn btn-warning" onclick="LeavesModule.submitSupervisorReview('returned')">Return for Correction</button>
            <button class="btn btn-danger" onclick="LeavesModule.submitSupervisorReview('rejected')">Reject</button>
            <button class="btn btn-primary" onclick="LeavesModule.submitSupervisorReview('approved')">Approve</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    this._lvTab = 'list';
    await Promise.all([this._loadHolidays(), this._showListTab()]);
  },

  switchLvTab(tab, btn) {
    this._lvTab = tab;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    if (tab === 'list') {
      this._showListTab();
    } else if (tab === 'team') {
      this._showTeamTab();
    } else if (tab === 'balances') {
      this._showBalancesTab();
    } else {
      this._showCalendarTab();
    }
  },

  _balMap: {},
  async _showBalancesTab() {
    document.getElementById('lv-filters').style.display = 'none';
    document.getElementById('lv-table-card').style.display = 'none';
    const tc = document.getElementById('lv-tab-content');
    tc.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px">
      <div class="flex justify-center"><div class="spinner"></div></div></div></div>`;

    const [dashRes, balRes] = await Promise.all([
      API.get('/leaves/dashboard').catch(() => null),
      API.get('/leaves/balances').catch(() => null),
    ]);
    if (!balRes?.success) { tc.innerHTML = `<div class="card"><div class="card-body">Failed to load entitlements.</div></div>`; return; }

    const rows = balRes.data?.balances || [];
    this._balMap = {};
    rows.forEach(b => { this._balMap[b.employee_id] = b; });

    // remaining = total − used; render a "used / total (left)" cell with a colour cue
    const cell = (used, total) => {
      used = +used || 0; total = +total || 0;
      const left = Math.max(0, total - used);
      const pct  = total > 0 ? Math.round((used / total) * 100) : 0;
      const color = pct >= 90 ? 'var(--danger,#ef4444)' : pct >= 70 ? 'var(--warning,#f59e0b)' : 'var(--success,#10b981)';
      return `<div style="min-width:104px">
        <div style="font-size:0.82rem"><strong>${left}</strong> left
          <span class="text-muted" style="font-size:0.72rem">· ${used}/${total}</span></div>
        <div style="height:5px;background:var(--border-light);border-radius:999px;overflow:hidden;margin-top:3px">
          <div style="height:100%;width:${pct}%;background:${color};border-radius:999px"></div>
        </div></div>`;
    };

    // ── Leave Dashboard band ──
    const d = dashRes?.success ? dashRes.data : null;
    const dcard = (val, label, cls, icon) => `
      <div class="stat-card" style="padding:14px">
        <div class="stat-icon ${cls}"><i data-lucide="${icon}" style="width:18px;height:18px"></i></div>
        <div class="stat-info"><div class="stat-value">${val}</div><div class="stat-label">${label}</div></div>
      </div>`;
    const band = d ? `
      <div class="stat-grid" style="grid-template-columns:repeat(6,1fr);margin-bottom:18px">
        ${dcard(d.total_staff, 'Total Staff', 'blue', 'users')}
        ${dcard(d.total_allocated, 'Days Allocated', 'blue', 'calendar')}
        ${dcard(d.total_used, 'Days Used', 'yellow', 'calendar-check')}
        ${dcard(d.total_remaining, 'Days Remaining', 'green', 'calendar-range')}
        ${dcard(d.on_leave_today, 'On Leave Today', 'purple', 'plane')}
        ${dcard(d.low_balance, 'Low Balance', 'red', 'alert-triangle')}
      </div>` : '';

    tc.innerHTML = `
      ${band}
      <div class="card">
        <div class="card-header">
          <div><span class="card-title">Leave Entitlements — ${balRes.data.year}</span>
            <span class="card-subtitle">${rows.length} staff</span></div>
          <div style="display:flex;gap:8px">
            <button class="btn btn-secondary btn-sm" onclick="LeavesModule.openBulkModal()">
              <i data-lucide="layers" style="width:14px;height:14px"></i> Bulk apply</button>
            <button class="btn btn-ghost btn-sm" onclick="LeavesModule.resetLeaveYear()"
              ${[0,1].includes(new Date().getMonth()) ? '' : 'disabled style="opacity:.5;cursor:not-allowed"'}
              title="${[0,1].includes(new Date().getMonth()) ? "Reset everyone's used days to 0 for the new leave year" : 'Available only in January–February (start of the leave year)'}">
              <i data-lucide="rotate-ccw" style="width:14px;height:14px"></i> Reset year</button>
          </div>
        </div>
        <div class="table-wrapper">
          <table>
            <thead>
              <tr><th>Employee</th><th>Annual</th><th>Sick</th><th>Casual</th><th>Emergency</th><th>Requests</th><th></th></tr>
            </thead>
            <tbody>
              ${rows.map(b => {
                const name = `${Utils.esc(b.first_name)} ${Utils.esc(b.last_name)}`;
                return `<tr>
                  <td><div class="emp-row">${Utils.avatar(`${b.first_name} ${b.last_name}`, b.photo)}
                    <div><div class="emp-name">${name}</div>
                    <div class="emp-id">${Utils.esc(b.staff_id || '')}${b.dept_name ? ' · ' + Utils.esc(b.dept_name) : ''}</div></div></div></td>
                  <td>${cell(b.annual_used, b.annual_total)}</td>
                  <td>${cell(b.sick_used, b.sick_total)}</td>
                  <td>${cell(b.casual_used, b.casual_total)}</td>
                  <td>${cell(b.emergency_used, b.emergency_total)}</td>
                  <td><div style="display:flex;gap:4px;flex-wrap:wrap">
                    <span class="badge badge-pending" title="Pending">${+b.pending_cnt} P</span>
                    <span class="badge badge-present" title="Approved">${+b.approved_cnt} A</span>
                    <span class="badge badge-rejected" title="Rejected">${+b.rejected_cnt} R</span>
                  </div></td>
                  <td><button class="btn btn-ghost btn-sm" onclick="LeavesModule.openEntitlementModal(${b.employee_id})" title="Edit entitlement">
                    <i data-lucide="pencil" style="width:14px;height:14px"></i></button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    safeIcons();
  },

  // ── Edit a single employee's entitlement ──
  openEntitlementModal(empId) {
    const b = this._balMap[empId];
    if (!b) return;
    const name = `${Utils.esc(b.first_name)} ${Utils.esc(b.last_name)}`;
    const fld = (id, label, used, total) => `
      <div class="form-group">
        <label class="form-label">${label} <span class="text-muted" style="font-weight:400;font-size:0.72rem">(${used} used)</span></label>
        <input type="number" id="ent-${id}" class="form-control" min="${used}" max="255" value="${total}">
      </div>`;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'entitlement-modal';
    overlay.innerHTML = `
      <div class="modal modal-sm">
        <div class="modal-header">
          <span class="modal-title">Leave Entitlement — ${name}</span>
          <button class="modal-close" onclick="document.getElementById('entitlement-modal').remove()">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-row">${fld('annual','Annual',+b.annual_used,+b.annual_total)}${fld('sick','Sick',+b.sick_used,+b.sick_total)}</div>
          <div class="form-row">${fld('casual','Casual',+b.casual_used,+b.casual_total)}${fld('emergency','Emergency',+b.emergency_used,+b.emergency_total)}</div>
          <div class="form-hint">You can't set an entitlement below the days already used. Use "Reset used" to clear usage first.</div>
        </div>
        <div class="modal-footer" style="justify-content:space-between">
          <button class="btn btn-ghost btn-sm" style="color:var(--danger)" onclick="LeavesModule.resetEmployeeUsage(${empId})">
            <i data-lucide="rotate-ccw" style="width:14px;height:14px"></i> Reset used → 0</button>
          <div style="display:flex;gap:8px">
            <button class="btn btn-secondary" onclick="document.getElementById('entitlement-modal').remove()">Cancel</button>
            <button class="btn btn-primary" onclick="LeavesModule.saveEntitlement(${empId})">Save</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    safeIcons();
  },

  async saveEntitlement(empId) {
    const payload = {
      annual_total:    parseInt(document.getElementById('ent-annual').value) || 0,
      sick_total:      parseInt(document.getElementById('ent-sick').value) || 0,
      casual_total:    parseInt(document.getElementById('ent-casual').value) || 0,
      emergency_total: parseInt(document.getElementById('ent-emergency').value) || 0,
    };
    const res = await API.patch(`/leaves/entitlements/${empId}`, payload);
    if (res?.success) {
      Toast.success('Saved', 'Leave entitlement updated');
      document.getElementById('entitlement-modal')?.remove();
      this._showBalancesTab();
    }
  },

  async resetEmployeeUsage(empId) {
    if (!confirm("Reset this employee's used leave days to 0 for the year?")) return;
    const res = await API.post(`/leaves/entitlements/reset/${empId}`, {});
    if (res?.success) {
      Toast.success('Reset', 'Leave usage cleared');
      document.getElementById('entitlement-modal')?.remove();
      this._showBalancesTab();
    }
  },

  // ── Bulk apply to a department / role ──
  async openBulkModal() {
    const deptRes = await API.get('/departments').catch(() => null);
    const depts = deptRes?.success ? (deptRes.data || []) : [];
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay open';
    overlay.id = 'bulk-ent-modal';
    overlay.innerHTML = `
      <div class="modal modal-sm">
        <div class="modal-header">
          <span class="modal-title">Bulk Apply Entitlement</span>
          <button class="modal-close" onclick="document.getElementById('bulk-ent-modal').remove()">✕</button>
        </div>
        <div class="modal-body">
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Leave Type</label>
              <select id="bulk-type" class="form-control">
                <option value="annual">Annual</option><option value="sick">Sick</option>
                <option value="casual">Casual</option><option value="emergency">Emergency</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Days</label>
              <input type="number" id="bulk-days" class="form-control" min="0" max="255" value="21">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Apply to Department <span class="text-muted" style="font-weight:400;font-size:0.72rem">(optional)</span></label>
            <select id="bulk-dept" class="form-control"><option value="">All departments</option>
              ${depts.map(d => `<option value="${d.id}">${Utils.esc(d.name)}</option>`).join('')}</select>
          </div>
          <div class="form-group">
            <label class="form-label">Apply to Role <span class="text-muted" style="font-weight:400;font-size:0.72rem">(optional)</span></label>
            <select id="bulk-role" class="form-control"><option value="">All roles</option>
              <option value="employee">Employee</option><option value="supervisor">Supervisor</option><option value="hr_manager">HR Manager</option></select>
          </div>
          <div class="form-hint">Employees already using more than the new value are skipped.</div>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="document.getElementById('bulk-ent-modal').remove()">Cancel</button>
          <button class="btn btn-primary" onclick="LeavesModule.applyBulk()">Apply</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
  },

  async applyBulk() {
    const payload = {
      leave_type:    document.getElementById('bulk-type').value,
      total:         parseInt(document.getElementById('bulk-days').value) || 0,
      department_id: document.getElementById('bulk-dept').value || null,
      role:          document.getElementById('bulk-role').value || null,
    };
    const res = await API.post('/leaves/entitlements/bulk', payload);
    if (res?.success) {
      Toast.success('Applied', res.message);
      document.getElementById('bulk-ent-modal')?.remove();
      this._showBalancesTab();
    }
  },

  async resetLeaveYear() {
    if (![0, 1].includes(new Date().getMonth())) {
      return Toast.warning('Not available', 'The annual reset can only be run in January–February (start of the leave year).');
    }
    if (!confirm("Reset ALL staff used leave days to 0 for this year? Entitlement totals are kept. This cannot be undone.")) return;
    const res = await API.post('/leaves/entitlements/reset', {});
    if (res?.success) { Toast.success('Reset complete', res.message); this._showBalancesTab(); }
  },

  _showListTab() {
    const tc = document.getElementById('lv-tab-content');
    if (tc) tc.innerHTML = '';
    document.getElementById('lv-filters')?.style && (document.getElementById('lv-filters').style.display = '');
    document.getElementById('lv-table-card')?.style && (document.getElementById('lv-table-card').style.display = '');
    this.loadData();
  },

  _showCalendarTab() {
    document.getElementById('lv-filters').style.display = 'none';
    document.getElementById('lv-table-card').style.display = 'none';
    const tc = document.getElementById('lv-tab-content');
    LeaveCalendarModule.render(tc);
  },

  _teamMap: {},
  async _showTeamTab() {
    document.getElementById('lv-filters').style.display = 'none';
    document.getElementById('lv-table-card').style.display = 'none';
    const tc = document.getElementById('lv-tab-content');
    tc.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px">
      <div class="flex justify-center"><div class="spinner"></div></div></div></div>`;

    const res = await API.getWithParams('/leaves', { supervisor_queue: 1, limit: 50 });
    if (!res?.success) { tc.innerHTML = `<div class="card"><div class="card-body">Failed to load team requests.</div></div>`; return; }

    const rows = res.data || [];
    this._teamMap = {};
    rows.forEach(l => { this._teamMap[l.id] = l; });

    if (!rows.length) {
      tc.innerHTML = `<div class="card"><div class="card-body">
        <div class="empty-state"><div class="empty-state-icon">✅</div>
        <h3>No pending requests from your team</h3>
        <p class="text-muted">Leave requests from your subordinates awaiting your review will appear here.</p></div>
      </div></div>`;
      return;
    }

    tc.innerHTML = `
      <div class="card">
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Employee</th><th>Leave Type</th><th>From</th><th>To</th>
                <th>Days</th><th>Reason</th><th>Requested</th><th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map(l => {
                const name      = `${Utils.esc(l.first_name)} ${Utils.esc(l.last_name)}`;
                const leaveType = Utils.esc(l.leave_type.replace(/_/g, ' '));
                const reasonF   = Utils.esc(l.reason);
                const reasonS   = Utils.esc(l.reason.slice(0, 40)) + (l.reason.length > 40 ? '…' : '');
                return `<tr>
                  <td><div class="emp-row">${Utils.avatar(`${l.first_name} ${l.last_name}`, l.photo)}
                    <div><div class="emp-name">${name}</div><div class="emp-id">${Utils.esc(l.staff_id)}</div></div></div></td>
                  <td><span class="badge badge-leave">${leaveType}</span></td>
                  <td><span class="text-sm">${Utils.formatDate(l.start_date)}</span></td>
                  <td><span class="text-sm">${Utils.formatDate(l.end_date)}</span></td>
                  <td><strong>${l.days}</strong></td>
                  <td style="max-width:200px"><span class="text-sm truncate" title="${reasonF}">${reasonS}</span></td>
                  <td><span class="text-sm text-muted">${Utils.timeAgo(l.created_at)}</span></td>
                  <td><button class="btn btn-primary btn-sm" onclick="LeavesModule.openSupervisorModal(${l.id})">Review</button></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
    safeIcons();
  },

  supTeamId: null,
  openSupervisorModal(id) {
    const leave = this._teamMap[id];
    if (!leave) return;
    this.supTeamId = id;
    const name = `${Utils.esc(leave.first_name)} ${Utils.esc(leave.last_name)}`;
    const type = Utils.esc(leave.leave_type.replace(/_/g, ' '));
    document.getElementById('sup-review-details').innerHTML = `
      <div class="card" style="background:var(--bg);border:1px solid var(--border)">
        <div class="card-body" style="padding:14px">
          <strong>${name}</strong> — ${type} (${leave.days} day${leave.days > 1 ? 's' : ''})<br>
          <span class="text-sm text-muted">${Utils.formatDate(leave.start_date)} → ${Utils.formatDate(leave.end_date)}</span><br>
          <span class="text-sm">${Utils.esc(leave.reason)}</span>
        </div>
      </div>`;
    document.getElementById('sup-review-note').value = '';
    document.getElementById('supervisor-review-modal').classList.add('open');
  },
  closeSupervisorModal() { document.getElementById('supervisor-review-modal').classList.remove('open'); },

  async submitSupervisorReview(status) {
    const note = document.getElementById('sup-review-note').value.trim();
    if ((status === 'rejected' || status === 'returned') && !note) {
      return Toast.error('Comment required', 'Please add a comment when rejecting or returning a request');
    }
    const res = await API.patch(`/leaves/${this.supTeamId}/supervisor-review`, { status, note });
    if (res?.success) {
      const verb = status === 'approved' ? 'approved' : status === 'returned' ? 'returned for correction' : 'rejected';
      Toast.success('Review submitted', `Leave request ${verb}`);
      this.closeSupervisorModal();
      this._showTeamTab();
    }
  },

  async loadData() {
    const status = document.getElementById('lv-status-filter')?.value || '';
    const params = { page: this.currentPage, limit: 15 };
    if (status) params.status = status;

    const res = await API.getWithParams('/leaves', params);
    if (!res?.success) return;
    const { data, pagination } = res;
    const tbody = document.getElementById('lv-table-body');

    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="9">
        <div class="empty-state"><div class="empty-state-icon">🏖️</div>
        <h3>No leave requests found</h3></div>
      </td></tr>`;
      document.getElementById('lv-pagination').innerHTML = '';
      return;
    }

    // Build a quick-access map for safe openReviewModal lookups
    this._leaveMap = {};
    data.forEach(l => { this._leaveMap[l.id] = l; });

    tbody.innerHTML = data.map(l => {
      const name        = `${Utils.esc(l.first_name)} ${Utils.esc(l.last_name)}`;
      const staffId     = Utils.esc(l.staff_id);
      const leaveType   = Utils.esc(l.leave_type.replace(/_/g, ' '));
      const reasonFull  = Utils.esc(l.reason);
      const reasonShort = Utils.esc(l.reason.slice(0, 40)) + (l.reason.length > 40 ? '…' : '');
      return `
      <tr>
        <td>
          <div class="emp-row">
            ${Utils.avatar(`${l.first_name} ${l.last_name}`, l.photo)}
            <div>
              <div class="emp-name">${name}</div>
              <div class="emp-id">${staffId}</div>
            </div>
          </div>
        </td>
        <td><span class="badge badge-leave">${leaveType}</span></td>
        <td><span class="text-sm">${Utils.formatDate(l.start_date)}</span></td>
        <td><span class="text-sm">${Utils.formatDate(l.end_date)}</span></td>
        <td><strong>${l.days}</strong></td>
        <td style="max-width:200px"><span class="text-sm truncate" title="${reasonFull}">${reasonShort}</span></td>
        <td>${Utils.statusBadge(l.status)}</td>
        <td><span class="text-sm text-muted">${Utils.timeAgo(l.created_at)}</span></td>
        <td>
          <div class="table-actions">
            ${l.status === 'pending' ? `
              <button class="btn btn-primary btn-sm" onclick="LeavesModule.openReviewModal(${l.id})">
                Review
              </button>
              <button class="btn btn-ghost btn-sm" title="Cancel leave" onclick="LeavesModule.cancelLeave(${l.id})">
                <i data-lucide="x-circle" style="width:14px;height:14px"></i>
              </button>` : ''}
            ${l.status === 'pending_supervisor' ? `
              <button class="btn btn-ghost btn-sm" title="Cancel leave" onclick="LeavesModule.cancelLeave(${l.id})">
                <i data-lucide="x-circle" style="width:14px;height:14px"></i>
              </button>
              <span class="badge badge-leave" style="font-size:0.72rem">Awaiting Supervisor</span>` : ''}
          </div>
        </td>
      </tr>`;
    }).join('');

    document.getElementById('lv-pagination').innerHTML = Utils.pagination(
      pagination.current_page, pagination.last_page, pagination.total, pagination.per_page,
      `(p) => { LeavesModule.currentPage = p; LeavesModule.loadData(); }`
    );
    safeIcons();
  },

  onFilter() { this.currentPage = 1; this.loadData(); },

  // Clear all leave-form inputs so a reopened modal never shows stale values.
  _resetLeaveForm() {
    ['lv-type','lv-start','lv-end','lv-days','lv-reason','lv-attachment'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const disp = document.getElementById('lv-end-display');
    if (disp) { disp.textContent = '—'; disp.style.color = ''; }
    const sug = document.getElementById('lv-emp-suggestions');
    if (sug) sug.style.display = 'none';
  },

  openRequestModal() {
    this._resetLeaveForm();
    document.getElementById('lv-emp-search').disabled = false;
    document.getElementById('lv-emp-search').value = '';
    document.getElementById('lv-emp-id').value = '';
    document.getElementById('leave-modal').classList.add('open');
  },

  openSelfLeaveModal() {
    const user = AuthModule.getUser();
    const emp = user?.employee;
    if (!emp) return Toast.error('Error', 'Your employee profile was not found');
    this._resetLeaveForm();
    const name = `${emp.first_name} ${emp.last_name}`;
    document.getElementById('lv-emp-id').value = emp.id;
    document.getElementById('lv-emp-search').value = name;
    document.getElementById('lv-emp-search').disabled = true;
    document.getElementById('leave-modal').classList.add('open');
  },

  closeModal() {
    document.getElementById('leave-modal').classList.remove('open');
    document.getElementById('lv-emp-search').disabled = false;
  },

  searchDebounce: null,
  async searchEmployee(val) {
    clearTimeout(this.searchDebounce);
    const sug = document.getElementById('lv-emp-suggestions');
    if (val.length < 2) { sug.style.display = 'none'; return; }
    this.searchDebounce = setTimeout(async () => {
      const res = await API.getWithParams('/employees', { search: val, limit: 8 });
      if (!res?.success || !res.data.length) { sug.style.display = 'none'; return; }
      sug.style.display = 'block';
      sug.innerHTML = res.data.map(e => {
        const name = Utils.esc(`${e.first_name} ${e.last_name}`);
        const sid  = Utils.esc(e.staff_id || '');
        return `<div style="padding:10px 14px;cursor:pointer;font-size:0.875rem;border-bottom:1px solid var(--border-light)"
          onmousedown="LeavesModule.selectEmployee(${parseInt(e.id)}, '${name.replace(/'/g,"&#39;")}')"
          onmouseover="this.style.background='var(--bg)'" onmouseout="this.style.background=''">
          <strong>${name}</strong>
          <span style="color:var(--text-muted);margin-left:6px">${sid}</span>
        </div>`;
      }).join('');
    }, 250);
  },

  selectEmployee(id, name) {
    document.getElementById('lv-emp-id').value = id;
    document.getElementById('lv-emp-search').value = name;
    document.getElementById('lv-emp-suggestions').style.display = 'none';
  },

  async submitRequest() {
    const empId  = document.getElementById('lv-emp-id').value;
    const type   = document.getElementById('lv-type').value;
    const start  = document.getElementById('lv-start').value;
    const end    = document.getElementById('lv-end').value;
    const days   = parseInt(document.getElementById('lv-days').value);
    const reason = document.getElementById('lv-reason').value;
    if (!empId)                   return Toast.error('Error', 'Select an employee');
    if (!start)                   return Toast.error('Error', 'Start date is required');
    if (!end)                     return Toast.error('Error', 'End date is required');
    if (end < start)              return Toast.error('Error', 'End date cannot be before the start date');
    if (!Utils.isWorkingDay(start, this._holidays)) {
      const dow = new Date(start + 'T00:00:00').getDay();
      return Toast.error('Invalid start date',
        (dow === 0 || dow === 6)
          ? 'Start date falls on a weekend. Please choose a working day.'
          : 'Start date falls on a public holiday. Please choose a working day.');
    }
    if (!days || days < 1) return Toast.error('Error', 'The selected range has no working days (only weekends/holidays).');
    if (!reason || reason.length < 10) return Toast.error('Error', 'Reason must be at least 10 characters');
    const fd = new FormData();
    fd.append('employee_id', parseInt(empId));
    fd.append('leave_type', type);
    fd.append('start_date', start);
    fd.append('end_date', end);
    fd.append('num_days', days);
    fd.append('reason', reason);
    const fileInput = document.getElementById('lv-attachment');
    if (fileInput?.files?.[0]) {
      if (fileInput.files[0].size > 5 * 1024 * 1024) return Toast.error('Error', 'Attachment must be under 5 MB');
      fd.append('attachment', fileInput.files[0]);
    }
    const res = await API.upload('/leaves', fd);
    if (res?.success) { Toast.success('Leave Submitted', res.message); this.closeModal(); await this.loadData(); }
  },

  updateDayCount() {
    const start = document.getElementById('lv-start')?.value;
    const end   = document.getElementById('lv-end')?.value;
    const disp  = document.getElementById('lv-end-display');
    const hidden= document.getElementById('lv-days');
    if (!disp) return;
    if (hidden) hidden.value = '';

    if (!start || !end) { disp.textContent = '—'; disp.style.color = ''; return; }

    if (end < start) {
      disp.textContent = '⚠ End date is before start date';
      disp.style.color = 'var(--danger, #ef4444)';
      return;
    }

    const days = Utils.calcWorkingDays(start, end, this._holidays);
    if (hidden) hidden.value = days;
    if (!days) {
      disp.textContent = '⚠ No working days in this range (weekends/holidays only)';
      disp.style.color = 'var(--danger, #ef4444)';
      return;
    }
    disp.style.color = '';
    disp.textContent = `${days} working day${days > 1 ? 's' : ''}`;
  },

  // ── Holiday helpers ────────────────────────────────────────────────

  async _loadHolidays() {
    const now  = new Date();
    const year = now.getFullYear();
    if (this._holidays.length > 0 && this._holidayYear === year) return; // already cached
    this._holidayYear = year;
    // In December also pre-fetch next year so year-end leaves calculate correctly
    const years = now.getMonth() === 11 ? [year, year + 1] : [year];
    const results = await Promise.all(
      years.map(y => API.getWithParams('/holidays', { year: y }).catch(() => null))
    );
    this._holidays = results.flatMap(r => r?.success ? (r.data || []) : []);
  },

  reviewingId: null,
  async openReviewModal(id) {
    const leave = this._leaveMap[id];
    if (!leave) return;
    this.reviewingId = id;
    const name = `${Utils.esc(leave.first_name)} ${Utils.esc(leave.last_name)}`;
    const type = Utils.esc(leave.leave_type.replace(/_/g, ' '));
    const days = leave.days;
    document.getElementById('review-details').innerHTML = `
      <div class="card" style="background:var(--bg);border:1px solid var(--border)">
        <div class="card-body" style="padding:14px">
          <strong>${name}</strong> — ${type} (${days} day${days > 1 ? 's' : ''})
          <div id="review-balance" class="text-sm text-muted" style="margin-top:8px">Loading balance…</div>
        </div>
      </div>`;
    document.getElementById('review-note').value = '';
    document.getElementById('review-modal').classList.add('open');

    // Show the employee's balance for the requested leave type so HR can decide.
    const balEl = document.getElementById('review-balance');
    const res = await API.get(`/leaves/balance/${leave.employee_id}`).catch(() => null);
    if (!balEl) return;
    if (!res?.success) { balEl.textContent = ''; return; }
    const b = res.data;
    const map = {
      annual:    ['annual_total', 'annual_used'],
      sick:      ['sick_total', 'sick_used'],
      emergency: ['emergency_total', 'emergency_used'],
    };
    const t = leave.leave_type;
    if (map[t]) {
      const [tot, used] = map[t];
      const total = +b[tot], usedN = +b[used], left = Math.max(0, total - usedN);
      const after = Math.max(0, left - (+days));
      const short = (+days) > left;
      balEl.innerHTML = `
        <span style="font-weight:600;color:${short ? 'var(--danger,#ef4444)' : 'var(--text)'}">
          ${type}: ${left} of ${total} day${total === 1 ? '' : 's'} left</span>
        <span class="text-muted"> · ${usedN} used</span>
        ${short
          ? `<div style="color:var(--danger,#ef4444);font-size:0.78rem;margin-top:2px">⚠ Only ${left} left — this request is ${days} day${days > 1 ? 's' : ''}.</div>`
          : `<div style="font-size:0.78rem;margin-top:2px">${after} day${after === 1 ? '' : 's'} would remain after approval.</div>`}`;
    } else {
      balEl.innerHTML = `<span class="text-muted">${type} — no balance cap (tracked for records).</span>`;
    }
  },
  closeReviewModal() { document.getElementById('review-modal').classList.remove('open'); },

  async submitReview(status) {
    const note = document.getElementById('review-note').value;
    const res  = await API.patch(`/leaves/${this.reviewingId}/review`, { status, note });
    if (res?.success) { Toast.success('Review Submitted', `Leave ${status}`); this.closeReviewModal(); await this.loadData(); }
  },

  async cancelLeave(id) {
    if (!confirm('Cancel this leave request? This action cannot be undone.')) return;
    const res = await API.patch(`/leaves/${id}/cancel`, {});
    if (res?.success) {
      Toast.success('Cancelled', 'Leave request has been cancelled');
      await this.loadData();
    }
  },
};
