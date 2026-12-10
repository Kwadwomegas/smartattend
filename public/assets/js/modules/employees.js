/* ============================================================
   SmartAttend — Employees Module
============================================================ */

const EmployeesModule = {
  currentPage: 1,
  editingId: null,
  _saving: false,           // in-flight guard — prevents double-submit
  _viewingEmployee: null,   // employee shown in the view modal; used by _fromView* handlers
  _supervisors: [],
  _branches: [],

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Employees</h1>
          <p class="page-subtitle">Manage your workforce — add, edit, and track employees</p>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-secondary btn-sm" onclick="EmployeesModule.openImportModal()">
            <i data-lucide="upload" style="width:14px;height:14px"></i> Import CSV
          </button>
          <button class="btn btn-primary" onclick="EmployeesModule.openAddModal()">
            <i data-lucide="user-plus" style="width:16px;height:16px"></i> Add Employee
          </button>
        </div>
      </div>

      <!-- Filters -->
      <div class="toolbar">
        <div class="search-box input-group">
          <i data-lucide="search" class="input-icon" style="width:16px;height:16px"></i>
          <input type="text" class="form-control" placeholder="Search by name, staff ID, phone…"
            oninput="EmployeesModule.onSearch(this.value)">
        </div>
        <select class="form-control" id="emp-branch-filter" style="width:160px"
          onchange="EmployeesModule.onFilter()">
          <option value="">All Branches</option>
        </select>
        <select class="form-control" id="emp-dept-filter" style="width:160px"
          onchange="EmployeesModule.onFilter()">
          <option value="">All Departments</option>
        </select>
        <select class="form-control" id="emp-status-filter" style="width:150px"
          onchange="EmployeesModule.onFilter()">
          <option value="">All Status</option>
          <option value="1">Active</option>
          <option value="0">Inactive</option>
        </select>
      </div>

      <!-- Table -->
      <div class="card">
        <div class="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Employee</th>
                <th>Staff ID</th>
                <th>Department</th>
                <th>Branch</th>
                <th>Position</th>
                <th>Shift</th>
                <th>Face</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="emp-table-body">
              <tr><td colspan="9" style="text-align:center;padding:40px">
                <div class="flex justify-center"><div class="spinner"></div></div>
              </td></tr>
            </tbody>
          </table>
        </div>
        <div id="emp-pagination"></div>
      </div>

      <!-- Add/Edit Employee Modal -->
      <div class="modal-overlay" id="emp-modal">
        <div class="modal modal-lg">
          <div class="modal-header">
            <span class="modal-title" id="emp-modal-title">Add Employee</span>
            <button class="modal-close" onclick="EmployeesModule.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="tabs">
              <button class="tab-btn active" onclick="EmployeesModule.switchTab('basic', this)">Basic Info</button>
              <button class="tab-btn" onclick="EmployeesModule.switchTab('work', this)">Work Details</button>
              <button class="tab-btn" onclick="EmployeesModule.switchTab('account', this)">Account</button>
            </div>
            <!-- Tab: Basic -->
            <div id="tab-basic">
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">First Name <span class="required">*</span></label>
                  <input type="text" id="ef-first" class="form-control" placeholder="John">
                </div>
                <div class="form-group">
                  <label class="form-label">Last Name <span class="required">*</span></label>
                  <input type="text" id="ef-last" class="form-control" placeholder="Doe">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Staff ID <span class="required">*</span></label>
                  <input type="text" id="ef-staffid" class="form-control" placeholder="EMP-001">
                </div>
                <div class="form-group">
                  <label class="form-label">Phone</label>
                  <input type="tel" id="ef-phone" class="form-control" placeholder="+234 800 000 0000">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Gender</label>
                  <select id="ef-gender" class="form-control">
                    <option value="">Select</option>
                    <option value="male">Male</option>
                    <option value="female">Female</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div class="form-group">
                  <label class="form-label">Date of Birth</label>
                  <input type="date" id="ef-dob" class="form-control">
                </div>
              </div>
            </div>
            <!-- Tab: Work -->
            <div id="tab-work" style="display:none">
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Position</label>
                  <input type="text" id="ef-position" class="form-control" placeholder="Software Engineer">
                </div>
                <div class="form-group">
                  <label class="form-label">Employment Type</label>
                  <select id="ef-emp-type" class="form-control">
                    <option value="full_time">Full Time</option>
                    <option value="part_time">Part Time</option>
                    <option value="contract">Contract</option>
                    <option value="intern">Intern</option>
                  </select>
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Department</label>
                  <select id="ef-dept" class="form-control"><option value="">Loading…</option></select>
                </div>
                <div class="form-group">
                  <label class="form-label">Branch</label>
                  <select id="ef-branch" class="form-control"><option value="">Loading…</option></select>
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Shift</label>
                  <select id="ef-shift" class="form-control"><option value="">Loading…</option></select>
                </div>
                <div class="form-group">
                  <label class="form-label">Date Hired</label>
                  <input type="date" id="ef-hired" class="form-control">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label">Supervisor</label>
                  <select id="ef-supervisor" class="form-control">
                    <option value="">— None —</option>
                  </select>
                  <div class="form-hint">Any active employee can be a supervisor — HoDs are auto-promoted when assigned</div>
                </div>
                <div class="form-group" style="display:flex;flex-direction:column;gap:10px;padding-bottom:6px">
                  <label class="form-label" style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-bottom:0">
                    <input type="checkbox" id="ef-remote" style="width:16px;height:16px">
                    Allow remote check-in
                  </label>
                  <label class="form-label" style="display:flex;align-items:center;gap:8px;cursor:pointer;margin-bottom:0">
                    <input type="checkbox" id="ef-field-worker" style="width:16px;height:16px"
                      onchange="document.getElementById('ef-field-worker-hint').style.display=this.checked?'block':'none'">
                    <span style="display:flex;align-items:center;gap:6px">
                      <i data-lucide="map-pin" style="width:14px;height:14px;color:var(--primary)"></i>
                      Field Worker
                    </span>
                  </label>
                  <div class="form-hint" id="ef-field-worker-hint" style="margin-left:24px;display:none">
                    GPS location will be captured and recorded with each clock in/out
                  </div>
                </div>
              </div>
            </div>
            <!-- Tab: Account -->
            <div id="tab-account" style="display:none">
              <div class="form-group">
                <label class="form-label">Email Address <span class="required">*</span></label>
                <div class="input-group">
                  <i data-lucide="mail" class="input-icon" style="width:16px;height:16px"></i>
                  <input type="email" id="ef-email" class="form-control" placeholder="john.doe@company.com">
                </div>
              </div>
              <div class="form-group">
                <label class="form-label">Password <span class="required">*</span></label>
                <input type="password" id="ef-password" class="form-control"
                  placeholder="Leave blank to use default (Password@123)" value="">
                <div class="form-hint">Default password is <strong>Password@123</strong> if left blank</div>
              </div>
              <div class="form-group">
                <label class="form-label">Role</label>
                <select id="ef-role" class="form-control">
                  <option value="employee">Employee</option>
                  <option value="supervisor">Supervisor</option>
                  <option value="hr_manager">HR Manager</option>
                </select>
              </div>

              <div id="ef-entitlement-section">
                <div class="section-label" style="margin:18px 0 8px">Leave Entitlement (days / year)</div>
                <div class="form-row">
                  <div class="form-group">
                    <label class="form-label">Annual</label>
                    <input type="number" id="ef-annual" class="form-control" min="0" max="255" value="21">
                  </div>
                  <div class="form-group">
                    <label class="form-label">Sick</label>
                    <input type="number" id="ef-sick" class="form-control" min="0" max="255" value="10">
                  </div>
                </div>
                <div class="form-row">
                  <div class="form-group">
                    <label class="form-label">Casual</label>
                    <input type="number" id="ef-casual" class="form-control" min="0" max="255" value="7">
                  </div>
                  <div class="form-group">
                    <label class="form-label">Emergency</label>
                    <input type="number" id="ef-emergency" class="form-control" min="0" max="255" value="5">
                  </div>
                </div>
                <div class="form-hint">Maternity, paternity and other leave are tracked without a cap. Entitlements can be changed later from Leave → Entitlements.</div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeesModule.closeModal()">Cancel</button>
            <button class="btn btn-primary" id="emp-save-btn" onclick="EmployeesModule.saveEmployee()">
              <i data-lucide="save" style="width:16px;height:16px"></i> Save Employee
            </button>
          </div>
        </div>
      <!-- Transfer Employee Modal -->
      <div class="modal-overlay" id="transfer-modal">
        <div class="modal" style="max-width:480px">
          <div class="modal-header">
            <span class="modal-title">Transfer Employee</span>
            <button class="modal-close" onclick="EmployeesModule.closeTransferModal()">✕</button>
          </div>
          <div class="modal-body">
            <div id="transfer-employee-info"
              style="background:var(--bg);border-radius:var(--radius);padding:12px 14px;
                     margin-bottom:18px;display:flex;align-items:center;gap:12px">
            </div>
            <div class="form-group">
              <label class="form-label">Transfer To Branch <span class="required">*</span></label>
              <select id="tf-branch" class="form-control">
                <option value="">Select branch…</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Effective Date <span class="required">*</span></label>
              <input type="date" id="tf-date" class="form-control">
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="text-muted" style="font-weight:400">(optional)</span></label>
              <textarea id="tf-reason" class="form-control" rows="2"
                placeholder="e.g. Restructuring, promotion, employee request…"
                style="resize:vertical"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeesModule.closeTransferModal()">Cancel</button>
            <button class="btn btn-primary" id="transfer-save-btn" onclick="EmployeesModule.saveTransfer()">
              <i data-lucide="arrow-right-left" style="width:16px;height:16px"></i> Transfer
            </button>
          </div>
        </div>
      </div>
      </div>`;

    safeIcons();
    // Run filter-option population and table data fetch in parallel —
    // they target different DOM nodes and have no dependency on each other.
    await Promise.all([this.loadFilterOptions(), this.loadData()]);
  },

  async loadFilterOptions() {
    // Use cachedGet so re-navigating to this page doesn't re-fetch lists
    // that change at most a few times a day. TTL = 5 minutes.
    const [depts, branches, shifts, sups] = await Promise.all([
      API.cachedGet('/departments'),
      API.cachedGet('/branches'),
      API.cachedGet('/shifts'),
      API.cachedGet('/employees/supervisors'),
    ]);

    if (depts?.success) {
      const opts = depts.data.map(d => `<option value="${d.id}">${Utils.esc(d.name)}</option>`).join('');
      document.getElementById('emp-dept-filter').innerHTML += opts;
      document.getElementById('ef-dept').innerHTML = '<option value="">None</option>' + opts;
    }
    if (branches?.success) {
      this._branches = branches.data;   // cache for transfer modal
      const opts = branches.data.map(b => `<option value="${b.id}">${Utils.esc(b.name)}</option>`).join('');
      document.getElementById('emp-branch-filter').innerHTML =
        '<option value="">All Branches</option>' + opts;
      document.getElementById('ef-branch').innerHTML = '<option value="">None</option>' + opts;
      document.getElementById('tf-branch').innerHTML = '<option value="">Select branch…</option>' + opts;
    }
    if (shifts?.success) {
      const opts = shifts.data.map(s => `<option value="${s.id}">${Utils.esc(s.name)}</option>`).join('');
      document.getElementById('ef-shift').innerHTML = '<option value="">None</option>' + opts;
    }
    if (sups?.success) {
      this._supervisors = sups.data;   // cache so editEmployee() can re-populate without a refetch
      this._buildSupervisorOpts();
    }
  },

  _buildSupervisorOpts(selectedId = '') {
    const roleLabelMap = {
      org_admin:   'Admin',
      hr_manager:  'HR Manager',
      supervisor:  'Supervisor',
      employee:    'Employee',
    };
    // Group: management roles first, then plain employees
    const mgmt = (this._supervisors || []).filter(s => s.role !== 'employee');
    const emps = (this._supervisors || []).filter(s => s.role === 'employee');

    const toOption = (s, excludeId) => {
      if (s.id === excludeId) return '';
      return `<option value="${s.id}" ${parseInt(selectedId) === s.id ? 'selected' : ''}>
        ${Utils.esc(s.first_name)} ${Utils.esc(s.last_name)}${s.position ? ' — ' + Utils.esc(s.position) : ''}
        (${roleLabelMap[s.role] || s.role})
      </option>`;
    };

    const mgmtHtml = mgmt.map(s => toOption(s)).join('');
    const empsHtml = emps.map(s => toOption(s)).join('');

    let html = '<option value="">— None —</option>';
    if (mgmtHtml) html += `<optgroup label="Managers &amp; Supervisors">${mgmtHtml}</optgroup>`;
    if (empsHtml) html += `<optgroup label="Employees (HoD / Team Lead)">${empsHtml}</optgroup>`;

    const el = document.getElementById('ef-supervisor');
    if (el) el.innerHTML = html;
  },

  async loadData() {
    const search  = document.querySelector('#page-content input[type=text]')?.value || '';
    const branch  = document.getElementById('emp-branch-filter')?.value || '';
    const dept    = document.getElementById('emp-dept-filter')?.value || '';
    const status  = document.getElementById('emp-status-filter')?.value;
    const params  = { page: this.currentPage, limit: 15 };
    if (search) params.search = search;
    if (branch) params.branch_id = branch;
    if (dept) params.dept_id = dept;
    if (status !== undefined && status !== '') params.is_active = status;

    const res = await API.getWithParams('/employees', params);
    if (!res?.success) return;

    const { data, pagination } = res;
    const tbody = document.getElementById('emp-table-body');

    if (!data.length) {
      tbody.innerHTML = `<tr><td colspan="9">
        <div class="empty-state"><div class="empty-state-icon">👥</div>
        <h3>No employees found</h3>
        <p>Add your first employee to get started</p></div>
      </td></tr>`;
      document.getElementById('emp-pagination').innerHTML = '';
      return;
    }

    tbody.innerHTML = data.map(e => `
      <tr>
        <td>
          <div class="emp-row">
            ${Utils.avatar(`${e.first_name} ${e.last_name}`, e.photo)}
            <div>
              <div class="emp-name">${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}</div>
              <div class="emp-id">${Utils.esc(e.email)}</div>
              ${e.supervisor_name ? `<div class="text-muted" style="font-size:0.72rem;margin-top:2px">👤 ${Utils.esc(e.supervisor_name)}</div>` : ''}
            </div>
          </div>
        </td>
        <td><span class="text-sm">${e.staff_id}</span></td>
        <td><span class="text-sm">${e.dept_name || '—'}</span></td>
        <td><span class="text-sm">${e.branch_name || '—'}</span></td>
        <td><span class="text-sm">${e.position || '—'}</span></td>
        <td><span class="text-sm">${e.shift_name || '—'}</span></td>
        <td>
          ${e.face_registered
            ? '<span class="badge badge-approved">✓ Registered</span>'
            : '<span class="badge badge-absent">✗ None</span>'}
          ${e.is_field_worker ? '<span class="badge" style="background:rgba(59,130,246,0.1);color:#2563eb;margin-left:4px"><i data-lucide="map-pin" style="width:10px;height:10px"></i> Field</span>' : ''}
        </td>
        <td>
          ${e.is_active
            ? '<span class="badge badge-present">Active</span>'
            : '<span class="badge badge-absent">Inactive</span>'}
        </td>
        <td>
          <div class="table-actions">
            <button class="btn btn-ghost btn-sm btn-icon" title="View profile"
              onclick="EmployeesModule.viewEmployee(${e.id})">
              <i data-lucide="eye" style="width:14px;height:14px"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" title="Edit"
              onclick="EmployeesModule.editEmployee(${e.id})">
              <i data-lucide="pencil" style="width:14px;height:14px"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" title="Transfer Branch"
              data-tr-id="${e.id}"
              data-tr-name="${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}"
              data-tr-branch-id="${e.branch_id || ''}"
              data-tr-branch-name="${Utils.esc(e.branch_name || '')}"
              onclick="EmployeesModule._trClick(this)">
              <i data-lucide="arrow-right-left" style="width:14px;height:14px;color:var(--primary)"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon"
              title="${e.supervisor_name ? 'Change supervisor (' + Utils.esc(e.supervisor_name) + ')' : 'Assign supervisor'}"
              data-sup-id="${e.id}"
              data-sup-name="${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}"
              data-sup-current="${e.supervisor_id || ''}"
              onclick="EmployeesModule._supClick(this)">
              <i data-lucide="user-check" style="width:14px;height:14px;color:${e.supervisor_id ? 'var(--success)' : 'var(--text-muted)'}"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon"
              title="${e.face_registered ? 'Re-register face' : 'Register face'}"
              data-rf-id="${e.id}"
              data-rf-name="${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}"
              onclick="EmployeesModule._rfClick(this)">
              <i data-lucide="scan-face" style="width:14px;height:14px;color:${e.face_registered ? 'var(--success)' : 'var(--warning)'}"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon" title="Resend login credentials"
              data-rc-id="${e.id}"
              data-rc-name="${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}"
              data-rc-email="${Utils.esc(e.email)}"
              onclick="EmployeesModule._rcClick(this)">
              <i data-lucide="key-round" style="width:14px;height:14px;color:var(--warning)"></i>
            </button>
            <button class="btn btn-ghost btn-sm btn-icon ${e.is_active ? '' : 'text-success'}" title="${e.is_active ? 'Deactivate' : 'Activate'}"
              onclick="EmployeesModule.toggleActive(${e.id}, ${e.is_active})">
              <i data-lucide="${e.is_active ? 'user-x' : 'user-check'}" style="width:14px;height:14px"></i>
            </button>
          </div>
        </td>
      </tr>`).join('');

    document.getElementById('emp-pagination').innerHTML = Utils.pagination(
      pagination.current_page,
      pagination.last_page,
      pagination.total,
      pagination.per_page,
      `(p) => { EmployeesModule.currentPage = p; EmployeesModule.loadData(); }`
    );
    safeIcons();
  },

  onSearch: Utils.debounce(function() {
    EmployeesModule.currentPage = 1;
    EmployeesModule.loadData();
  }, 400),

  onFilter() {
    this.currentPage = 1;
    this.loadData();
  },

  switchTab(tab, btn) {
    ['basic', 'work', 'account'].forEach(t => {
      document.getElementById(`tab-${t}`).style.display = t === tab ? 'block' : 'none';
    });
    document.querySelectorAll('#emp-modal .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  },

  openAddModal() {
    this.editingId = null;
    document.getElementById('emp-modal-title').textContent = 'Add Employee';
    // Clear all text / number inputs
    ['ef-first','ef-last','ef-staffid','ef-phone','ef-position','ef-email','ef-password'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    // Reset all selects to first option
    ['ef-gender','ef-emp-type','ef-dept','ef-branch','ef-shift','ef-role','ef-supervisor'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.selectedIndex = 0;
    });
    document.getElementById('ef-hired').value = '';
    document.getElementById('ef-dob').value = '';
    document.getElementById('ef-remote').checked = false;
    document.getElementById('ef-field-worker').checked = false;
    document.getElementById('ef-field-worker-hint').style.display = 'none';
    // Entitlement fields apply only at registration — show + reset to defaults
    const entSec = document.getElementById('ef-entitlement-section');
    if (entSec) entSec.style.display = '';
    Object.entries({ 'ef-annual': 21, 'ef-sick': 10, 'ef-casual': 7, 'ef-emergency': 5 })
      .forEach(([id, v]) => { const el = document.getElementById(id); if (el) el.value = v; });
    document.getElementById('emp-save-btn').innerHTML =
      '<i data-lucide="save" style="width:16px;height:16px"></i> Save Employee';
    document.getElementById('emp-modal').classList.add('open');
    this.switchTab('basic', document.querySelector('#emp-modal .tab-btn'));
    safeIcons();
  },

  closeModal() {
    document.getElementById('emp-modal').classList.remove('open');
  },

  async saveEmployee() {
    // In-flight guard — prevents double-submit on slow networks
    if (this._saving) return;

    // Validate before locking (pure client checks, no API needed)
    const body = {
      first_name:      document.getElementById('ef-first').value.trim(),
      last_name:       document.getElementById('ef-last').value.trim(),
      staff_id:        document.getElementById('ef-staffid').value.trim(),
      email:           document.getElementById('ef-email').value.trim(),
      phone:           document.getElementById('ef-phone').value.trim(),
      position:        document.getElementById('ef-position').value.trim(),
      employment_type: document.getElementById('ef-emp-type').value,
      department_id:   document.getElementById('ef-dept').value || null,
      branch_id:       document.getElementById('ef-branch').value || null,
      shift_id:        document.getElementById('ef-shift').value || null,
      supervisor_id:   document.getElementById('ef-supervisor').value || null,
      date_hired:      document.getElementById('ef-hired').value,
      date_of_birth:   document.getElementById('ef-dob').value || null,
      gender:          document.getElementById('ef-gender').value,
      can_remote:      document.getElementById('ef-remote').checked ? 1 : 0,
      is_field_worker: document.getElementById('ef-field-worker').checked ? 1 : 0,
      role:            document.getElementById('ef-role').value,
    };

    if (!body.first_name || !body.last_name || !body.staff_id) {
      return Toast.error('Validation', 'First name, last name, and staff ID are required');
    }
    if (!this.editingId) {
      if (!body.email) return Toast.error('Validation', 'Email is required');
      body.password = document.getElementById('ef-password').value || 'Password@123';
      // Leave entitlements are set only at registration (managed later via Leave → Entitlements)
      body.annual_leave    = document.getElementById('ef-annual').value;
      body.sick_leave      = document.getElementById('ef-sick').value;
      body.casual_leave    = document.getElementById('ef-casual').value;
      body.emergency_leave = document.getElementById('ef-emergency').value;
    }

    this._saving = true;
    const btn = document.getElementById('emp-save-btn');
    if (btn) btn.disabled = true;

    try {
      const res = this.editingId
        ? await API.put(`/employees/${this.editingId}`, body)
        : await API.post('/employees', body);

      if (res?.success) {
        this.closeModal();
        // Supervisors list may have changed (new employee, role change) — bust the cache
        API.clearCache('/employees/supervisors');
        await this.loadData();
        if (!this.editingId && res.data?.email_sent === false) {
          // Creation succeeded but welcome email bounced — show credentials in UI
          this._showCredentialsModal(
            body.email,
            `${body.first_name} ${body.last_name}`,
            null,    // temp_password not returned on create; use Resend to get one
            false
          );
          Toast.warning('Employee Added — Email Failed', 'The welcome email could not be sent. See the credentials box below.');
        } else {
          Toast.success(this.editingId ? 'Employee Updated' : 'Employee Added', res.message);
        }
      }
    } finally {
      this._saving = false;
      if (btn) btn.disabled = false;
    }
  },

  // ── Resend / reset credentials ───────────────────────────────
  async resendCredentials(id, name, email) {
    document.getElementById('resend-modal')?.remove();

    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="resend-modal">
        <div class="modal" style="max-width:440px">
          <div class="modal-header">
            <span class="modal-title">
              <i data-lucide="key-round" style="width:16px;height:16px;vertical-align:-2px"></i>
              Resend Login Credentials
            </span>
            <button class="modal-close" onclick="document.getElementById('resend-modal').remove()">✕</button>
          </div>
          <div class="modal-body">
            <p class="text-sm text-muted mb-3">
              This will generate a <strong>new temporary password</strong> for
              <strong>${Utils.esc(name)}</strong> and attempt to email it to
              <strong>${Utils.esc(email)}</strong>.
            </p>
            <p class="text-sm text-muted">
              Their current password will be replaced immediately. They will be
              required to set a new password on next login.
            </p>
            <div id="resend-result" class="mt-3"></div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('resend-modal').remove()">Cancel</button>
            <button class="btn btn-warning" id="resend-confirm-btn"
              onclick="EmployeesModule._doResend(${id}, '${Utils.esc(name)}', '${Utils.esc(email)}')">
              <i data-lucide="send" style="width:15px;height:15px"></i>
              Reset &amp; Send
            </button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal.firstElementChild);
    safeIcons();
  },

  async _doResend(id, name, email) {
    const btn = document.getElementById('resend-confirm-btn');
    if (btn) { btn.disabled = true; btn.textContent = 'Sending…'; }

    const res = await API.post(`/employees/${id}/resend-credentials`, {});

    if (res?.success) {
      const d = res.data;
      this._showCredentialsModal(d.email, name, d.temp_password, d.email_sent);
      document.getElementById('resend-modal')?.remove();
    } else {
      if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="send" style="width:15px;height:15px"></i> Reset &amp; Send'; safeIcons(); }
    }
  },

  _showCredentialsModal(email, name, tempPassword, emailSent) {
    document.getElementById('credentials-modal')?.remove();
    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="credentials-modal">
        <div class="modal" style="max-width:460px">
          <div class="modal-header">
            <span class="modal-title">Login Credentials</span>
            <button class="modal-close" onclick="document.getElementById('credentials-modal').remove()">✕</button>
          </div>
          <div class="modal-body">
            ${emailSent
              ? `<div class="alert alert-success mb-3" style="display:flex;gap:8px;align-items:flex-start;background:#dcfce7;border:1px solid #86efac;border-radius:8px;padding:12px 14px">
                   <i data-lucide="mail-check" style="width:16px;height:16px;color:#16a34a;flex-shrink:0;margin-top:1px"></i>
                   <span class="text-sm" style="color:#15803d">Credentials emailed to <strong>${Utils.esc(email)}</strong>. Shown here for your reference.</span>
                 </div>`
              : `<div style="background:#fef9c3;border:1px solid #fde047;border-radius:8px;padding:12px 14px;margin-bottom:16px;display:flex;gap:8px;align-items:flex-start">
                   <i data-lucide="alert-triangle" style="width:16px;height:16px;color:#ca8a04;flex-shrink:0;margin-top:1px"></i>
                   <span class="text-sm" style="color:#854d0e">Email delivery failed. Copy and share these credentials manually — they will not be shown again.</span>
                 </div>`}
            <div style="background:var(--bg);border:1px solid var(--border);border-radius:8px;padding:16px">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
                <span class="text-muted text-sm">Email</span>
                <strong class="text-sm">${Utils.esc(email)}</strong>
              </div>
              ${tempPassword ? `
              <div style="display:flex;justify-content:space-between;align-items:center;border-top:1px solid var(--border);padding-top:10px">
                <span class="text-muted text-sm">Temp Password</span>
                <div style="display:flex;align-items:center;gap:8px">
                  <code id="cred-pwd" style="font-size:1rem;letter-spacing:2px;color:var(--primary)">${Utils.esc(tempPassword)}</code>
                  <button class="btn btn-ghost btn-sm btn-icon" title="Copy password"
                    onclick="navigator.clipboard.writeText('${Utils.esc(tempPassword)}').then(()=>Toast.info('Copied','Password copied to clipboard'))">
                    <i data-lucide="copy" style="width:13px;height:13px"></i>
                  </button>
                </div>
              </div>` : ''}
            </div>
            <p class="text-muted text-sm mt-3">
              <i data-lucide="info" style="width:12px;height:12px;vertical-align:-1px"></i>
              ${Utils.esc(name)} must change this password on first login.
            </p>
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" onclick="document.getElementById('credentials-modal').remove()">Done</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal.firstElementChild);
    safeIcons();
  },

  async editEmployee(id) {
    const res = await API.get(`/employees/${id}`);
    if (!res?.success) return;
    const e = res.data.employee;
    this.editingId = id;
    document.getElementById('emp-modal-title').textContent = 'Edit Employee';
    document.getElementById('ef-first').value    = e.first_name || '';
    document.getElementById('ef-last').value     = e.last_name || '';
    document.getElementById('ef-staffid').value  = e.staff_id || '';
    document.getElementById('ef-phone').value    = e.phone || '';
    document.getElementById('ef-position').value = e.position || '';
    document.getElementById('ef-email').value    = e.email || '';
    document.getElementById('ef-dept').value     = e.department_id || '';
    document.getElementById('ef-branch').value   = e.branch_id || '';
    document.getElementById('ef-shift').value    = e.shift_id || '';
    document.getElementById('ef-hired').value    = e.date_hired || '';
    document.getElementById('ef-dob').value      = e.date_of_birth || '';
    document.getElementById('ef-gender').value   = e.gender || '';
    document.getElementById('ef-emp-type').value = e.employment_type || 'full_time';
    document.getElementById('ef-remote').checked = !!e.can_remote;
    document.getElementById('ef-field-worker').checked = !!e.is_field_worker;
    document.getElementById('ef-field-worker-hint').style.display = e.is_field_worker ? 'block' : 'none';
    // Entitlements aren't edited here — they're managed on Leave → Entitlements
    const entSecEdit = document.getElementById('ef-entitlement-section');
    if (entSecEdit) entSecEdit.style.display = 'none';
    // Build supervisor options with the current employee's supervisor pre-selected,
    // excluding themselves from the list
    const supSelect = document.getElementById('ef-supervisor');
    if (supSelect) {
      const roleLabelMap = { org_admin: 'Admin', hr_manager: 'HR Manager', supervisor: 'Supervisor', employee: 'Employee' };
      const pool = (this._supervisors || []).filter(s => s.id !== id);
      const mgmt = pool.filter(s => s.role !== 'employee');
      const emps = pool.filter(s => s.role === 'employee');
      const toOpt = s => `<option value="${s.id}" ${parseInt(e.supervisor_id) === s.id ? 'selected' : ''}>
        ${Utils.esc(s.first_name)} ${Utils.esc(s.last_name)}${s.position ? ' — ' + Utils.esc(s.position) : ''} (${roleLabelMap[s.role] || s.role})
      </option>`;
      let html = '<option value="">— None —</option>';
      if (mgmt.length) html += `<optgroup label="Managers &amp; Supervisors">${mgmt.map(toOpt).join('')}</optgroup>`;
      if (emps.length) html += `<optgroup label="Employees (HoD / Team Lead)">${emps.map(toOpt).join('')}</optgroup>`;
      supSelect.innerHTML = html;
    }
    document.getElementById('emp-modal').classList.add('open');
    this.switchTab('basic', document.querySelector('#emp-modal .tab-btn'));
    safeIcons();
  },

  async toggleActive(id, current) {
    const action = current ? 'deactivate' : 'activate';
    if (!confirm(`Are you sure you want to ${action} this employee?`)) return;
    const res = await API.patch(`/employees/${id}/toggle`, {});
    if (res?.success) {
      Toast.success('Updated', res.message);
      await this.loadData();
    }
  },

  // ── Employee Profile Tabs ────────────────────────────────────
  async _profileTab(tab, btn, empId) {
    document.querySelectorAll('#emp-view-modal .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const el = document.getElementById('emp-profile-tab');
    if (!el) return;

    if (tab === 'transfers') {
      const res = await API.get(`/employees/${empId}/transfers`);
      const transfers = res?.success ? (res.data || []) : [];
      el.innerHTML = `
        <div class="section-label mb-2">Branch Transfer History</div>
        <div style="max-height:200px;overflow-y:auto">
          ${transfers.length ? transfers.map(t => `
            <div style="display:flex;gap:10px;padding:10px 0;border-bottom:1px solid var(--border-light)">
              <div style="flex-shrink:0;width:32px;height:32px;border-radius:50%;background:var(--primary-light);display:flex;align-items:center;justify-content:center;color:var(--primary)">→</div>
              <div>
                <div class="text-sm" style="font-weight:600">${t.from_branch||'—'} → <span style="color:var(--primary)">${t.to_branch}</span></div>
                <div class="text-muted text-sm">Effective ${t.effective_date}${t.reason?' • '+Utils.esc(t.reason):''}</div>
              </div>
            </div>`).join('')
          : '<p class="text-sm text-muted">No transfer history yet.</p>'}
        </div>`;
    } else if (tab === 'documents') {
      el.innerHTML = '<div style="padding:8px 0" id="doc-tab-inner"></div>';
      Promise.resolve(DocumentsModule.renderTab(empId, document.getElementById('doc-tab-inner')))
        .catch(err => {
          console.error('[Documents] tab failed', err);
          const inner = document.getElementById('doc-tab-inner');
          if (inner) inner.innerHTML = '<p class="text-muted text-sm" style="padding:24px;text-align:center">Could not load documents. Please reopen the profile.</p>';
        });
    } else if (tab === 'analytics') {
      el.innerHTML = '<div style="text-align:center;padding:24px"><div class="spinner" style="margin:0 auto"></div></div>';
      const res = await API.get(`/analytics/employee/${empId}`);
      if (!res?.success || !res.data.length) {
        el.innerHTML = '<p class="text-muted text-sm text-center" style="padding:24px">No trend data yet</p>';
        return;
      }
      // Fixed-height wrapper is REQUIRED: with maintainAspectRatio:false a canvas
      // in an auto-height container feeds its own resize back in and grows every
      // frame ("keeps moving"). A constrained relative box stops the loop.
      el.innerHTML = `
        <div class="section-label mb-2">12-Month Attendance Trend</div>
        <div style="position:relative;height:200px;width:100%">
          <canvas id="emp-trend-chart"></canvas>
        </div>`;
      const labels  = res.data.map(r => r.month);
      const present = res.data.map(r => (parseInt(r.present)||0) + (parseInt(r.late)||0));
      const absent  = res.data.map(r => parseInt(r.absent)||0);

      // Destroy any prior instance so re-opening the tab doesn't stack charts.
      if (this._empTrendChart) { this._empTrendChart.destroy(); this._empTrendChart = null; }

      setTimeout(() => {
        const ctx = document.getElementById('emp-trend-chart')?.getContext('2d');
        if (!ctx || typeof Chart === 'undefined') return;
        this._empTrendChart = new Chart(ctx, {
          type: 'bar',
          data: { labels, datasets: [
            { label: 'Present', data: present, backgroundColor: 'rgba(34,197,94,0.7)', borderRadius: 4 },
            { label: 'Absent',  data: absent,  backgroundColor: 'rgba(239,68,68,0.7)', borderRadius: 4 },
          ]},
          options: { responsive: true, maintainAspectRatio: false, animation: false, resizeDelay: 100,
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, font: { size: 10 } } } },
            scales: { y: { beginAtZero: true, ticks: { font: { size: 10 } } }, x: { ticks: { font: { size: 9 } } } }
          },
        });
      }, 50);
    }
  },

  // ── Supervisor Assignment ────────────────────────────────────
  _supervisorTargetId: null,

  openSupervisorModal(empId, empName, currentSupervisorId) {
    this._supervisorTargetId = empId;

    // Remove any existing modal
    document.getElementById('supervisor-modal')?.remove();

    const roleLabelMap = { org_admin: 'Admin', hr_manager: 'HR Manager', supervisor: 'Supervisor', employee: 'Employee' };
    const pool = (this._supervisors || []).filter(s => s.id !== empId);
    const mgmt = pool.filter(s => s.role !== 'employee');
    const emps = pool.filter(s => s.role === 'employee');
    const toOpt = s => `<option value="${s.id}" ${s.id === currentSupervisorId ? 'selected' : ''}>
      ${Utils.esc(s.first_name)} ${Utils.esc(s.last_name)}${s.position ? ' — ' + Utils.esc(s.position) : ''} (${roleLabelMap[s.role] || s.role})
    </option>`;
    let opts = '';
    if (mgmt.length) opts += `<optgroup label="Managers &amp; Supervisors">${mgmt.map(toOpt).join('')}</optgroup>`;
    if (emps.length) opts += `<optgroup label="Employees (HoD / Team Lead)">${emps.map(toOpt).join('')}</optgroup>`;

    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="supervisor-modal">
        <div class="modal" style="max-width:460px">
          <div class="modal-header">
            <span class="modal-title">
              <i data-lucide="user-check" style="width:16px;height:16px;vertical-align:-2px"></i>
              Assign Supervisor
            </span>
            <button class="modal-close" onclick="document.getElementById('supervisor-modal').remove()">✕</button>
          </div>
          <div class="modal-body">
            <p class="text-sm text-muted mb-3">
              Assigning a supervisor to <strong>${Utils.esc(empName)}</strong> means their
              leave requests will go to that supervisor for first-level approval before
              reaching HR.
            </p>
            <div class="form-group">
              <label class="form-label">Supervisor</label>
              <select id="sup-select" class="form-control">
                <option value="">— None (leaves go directly to HR) —</option>
                ${opts}
              </select>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary"
              onclick="document.getElementById('supervisor-modal').remove()">Cancel</button>
            <button class="btn btn-primary" id="sup-save-btn"
              onclick="EmployeesModule.saveSupervisor()">
              <i data-lucide="save" style="width:15px;height:15px"></i> Save
            </button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal.firstElementChild);
    safeIcons();
  },

  async saveSupervisor() {
    const supId  = document.getElementById('sup-select').value || null;
    const btn    = document.getElementById('sup-save-btn');
    btn.disabled = true;

    const res = await API.patch(`/employees/${this._supervisorTargetId}/supervisor`, {
      supervisor_id: supId ? parseInt(supId) : null,
    });

    btn.disabled = false;

    if (res?.success) {
      Toast.success('Supervisor updated', res.message);
      document.getElementById('supervisor-modal').remove();
      // Refresh supervisors list in case a new supervisor role was added
      const sups = await API.get('/employees/supervisors');
      if (sups?.success) {
        this._supervisors = sups.data;
        this._buildSupervisorOpts();
      }
      await this.loadData();
    }
  },

  // ── Branch Transfer ──────────────────────────────────────────
  _transferId: null,

  openTransferModal(id, name, currentBranchId, currentBranchName) {
    this._transferId = id;

    // Show current branch info
    document.getElementById('transfer-employee-info').innerHTML = `
      <div style="width:36px;height:36px;border-radius:50%;background:var(--primary-light);
                  display:flex;align-items:center;justify-content:center;
                  font-weight:700;color:var(--primary);flex-shrink:0">
        ${name.split(' ').map(n => n[0]).slice(0,2).join('')}
      </div>
      <div>
        <div style="font-weight:600">${Utils.esc(name)}</div>
        <div class="text-sm text-muted">
          Current branch: <strong>${currentBranchName ? Utils.esc(currentBranchName) : '<em>Not assigned</em>'}</strong>
        </div>
      </div>`;

    // Pre-exclude current branch from the dropdown
    const sel = document.getElementById('tf-branch');
    Array.from(sel.options).forEach(opt => {
      opt.disabled = (opt.value && parseInt(opt.value) === currentBranchId);
    });
    sel.value = '';

    // Default effective date to today
    document.getElementById('tf-date').value = new Date().toISOString().split('T')[0];
    document.getElementById('tf-reason').value = '';

    document.getElementById('transfer-modal').classList.add('open');
    safeIcons();
  },

  closeTransferModal() {
    document.getElementById('transfer-modal').classList.remove('open');
    this._transferId = null;
  },

  async saveTransfer() {
    const branchId = document.getElementById('tf-branch')?.value;
    const date     = document.getElementById('tf-date')?.value;
    const reason   = (document.getElementById('tf-reason')?.value || '').trim();

    if (!branchId) return Toast.error('Validation', 'Please select a branch to transfer to');
    if (!date)     return Toast.error('Validation', 'Please set an effective date');
    if (!this._transferId) return Toast.error('Error', 'No employee selected for transfer');

    const btn = document.getElementById('transfer-save-btn');
    if (btn) btn.disabled = true;

    try {
      const res = await API.post(`/employees/${this._transferId}/transfer`, {
        branch_id:      parseInt(branchId),
        effective_date: date,
        reason:         reason || null,
      });

      if (res?.success) {
        Toast.success('Transfer Complete', res.message);
        this.closeTransferModal();
        await this.loadData();
      }
    } catch (err) {
      console.error('[Transfer] unexpected error:', err);
      Toast.error('Transfer Failed', 'An unexpected error occurred. Please try again.');
    } finally {
      // Always re-enable the button — even if API call throws, times out, etc.
      if (btn) btn.disabled = false;
    }
  },

  _empTrendChart: null,
  _closeEmpView() {
    if (this._empTrendChart) { this._empTrendChart.destroy(); this._empTrendChart = null; }
    document.getElementById('emp-view-modal')?.remove();
  },

  async viewEmployee(id) {
    const [profileRes, transferRes, balanceRes] = await Promise.all([
      API.get(`/employees/${id}`),
      API.get(`/employees/${id}/transfers`),
      API.get(`/leaves/balance/${id}`).catch(() => null),
    ]);
    if (!profileRes?.success) return;
    const e = profileRes.data.employee;
    const s = profileRes.data.stats || {};

    // Store for use by _fromView* handlers — avoids passing string args through onclick
    this._viewingEmployee = e;
    const transfers = transferRes?.success ? (transferRes.data || []) : [];

    // Leave balance summary (total / used / remaining per type)
    const bal = balanceRes?.success ? balanceRes.data : null;
    const balCard = (label, used, total) => {
      used = +used || 0; total = +total || 0;
      const left = Math.max(0, total - used);
      const pct  = total > 0 ? Math.round((used / total) * 100) : 0;
      const color = pct >= 90 ? 'var(--danger,#ef4444)' : pct >= 70 ? 'var(--warning,#f59e0b)' : 'var(--success,#10b981)';
      return `
        <div style="flex:1;min-width:120px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md);padding:12px 14px">
          <div style="display:flex;align-items:baseline;gap:5px">
            <span style="font-size:1.5rem;font-weight:800;color:${color};line-height:1">${left}</span>
            <span style="font-size:0.72rem;color:var(--text-muted)">left of ${total}</span>
          </div>
          <div style="font-size:0.8rem;font-weight:600;margin:4px 0 6px">${label}</div>
          <div style="height:4px;background:var(--border-light);border-radius:999px;overflow:hidden">
            <div style="height:100%;width:${pct}%;background:${color};border-radius:999px"></div>
          </div>
          <div style="font-size:0.7rem;color:var(--text-muted);margin-top:4px">${used} used</div>
        </div>`;
    };
    const leaveBalanceHtml = bal ? `
      <div class="section-label mb-2">Leave Balance${bal.year ? ' (' + bal.year + ')' : ''}</div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:20px">
        ${balCard('Annual', bal.annual_used, bal.annual_total)}
        ${balCard('Sick', bal.sick_used, bal.sick_total)}
        ${balCard('Casual', bal.casual_used, bal.casual_total)}
        ${balCard('Emergency', bal.emergency_used, bal.emergency_total)}
        <div style="flex:1;min-width:120px;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-md);padding:12px 14px">
          <div style="display:flex;align-items:baseline;gap:5px">
            <span style="font-size:1.5rem;font-weight:800;line-height:1">${+bal.unpaid_used || 0}</span>
            <span style="font-size:0.72rem;color:var(--text-muted)">taken</span>
          </div>
          <div style="font-size:0.8rem;font-weight:600;margin:4px 0 6px">Unpaid</div>
          <div style="font-size:0.7rem;color:var(--text-muted)">no cap — tracked for records</div>
        </div>
      </div>`
      : `<div class="section-label mb-2">Leave Balance</div>
         <p class="text-sm text-muted" style="margin-bottom:20px">No leave balance configured for this staff yet.</p>`;

    const transferHistory = transfers.length
      ? transfers.map(t => `
          <div style="display:flex;gap:10px;padding:10px 0;border-bottom:1px solid var(--border-light)">
            <div style="flex-shrink:0;width:32px;height:32px;border-radius:50%;
                        background:var(--primary-light);display:flex;align-items:center;
                        justify-content:center;color:var(--primary)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                stroke-width="2"><path d="M8 3L4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/></svg>
            </div>
            <div style="flex:1;min-width:0">
              <div class="text-sm" style="font-weight:600">
                ${t.from_branch ? Utils.esc(t.from_branch) : '<em>No branch</em>'}
                &nbsp;→&nbsp;
                <span style="color:var(--primary)">${Utils.esc(t.to_branch)}</span>
              </div>
              <div class="text-sm text-muted">
                Effective ${t.effective_date}
                ${t.reason ? '&nbsp;•&nbsp;' + Utils.esc(t.reason) : ''}
              </div>
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:2px">
                By ${Utils.esc(t.done_by_name || t.done_by_email)} &nbsp;•&nbsp;
                ${new Date(t.created_at).toLocaleDateString()}
              </div>
            </div>
          </div>`).join('')
      : `<p class="text-sm text-muted" style="padding:12px 0">No transfer history yet.</p>`;

    const drawer = document.createElement('div');
    drawer.innerHTML = `
      <div class="modal-overlay open" id="emp-view-modal">
        <div class="modal modal-lg">
          <div class="modal-header">
            <span class="modal-title">Employee Profile</span>
            <button class="modal-close" onclick="EmployeesModule._closeEmpView()">✕</button>
          </div>
          <div class="modal-body">
            <!-- Identity -->
            <div class="flex gap-4 mb-6" style="align-items:center">
              ${Utils.avatar(`${e.first_name} ${e.last_name}`, e.photo, 'lg')}
              <div>
                <div style="font-size:1.2rem;font-weight:700">${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}</div>
                <div class="text-muted text-sm">${Utils.esc(e.position || '—')} &nbsp;•&nbsp; ${Utils.esc(e.staff_id)}</div>
                <div class="flex gap-2 mt-2">
                  ${e.is_active ? '<span class="badge badge-present">Active</span>' : '<span class="badge badge-absent">Inactive</span>'}
                  ${e.face_registered ? '<span class="badge badge-approved">Face Registered</span>' : '<span class="badge badge-absent">No Face</span>'}
                  ${e.is_field_worker ? '<span class="badge" style="background:rgba(59,130,246,0.1);color:#2563eb"><i data-lucide="map-pin" style="width:10px;height:10px"></i> Field Worker</span>' : ''}
                  <span class="badge">${(e.employment_type||'').replace(/_/g,' ')}</span>
                </div>
              </div>
            </div>

            <!-- Stats + Contact -->
            <div class="grid-2" style="gap:16px;margin-bottom:20px">
              <div>
                <div class="section-label mb-2">Contact &amp; Assignment</div>
                <div class="text-sm mb-2">📧 ${Utils.esc(e.email || '—')}</div>
                <div class="text-sm mb-2">📞 ${Utils.esc(e.phone || '—')}</div>
                <div class="text-sm mb-2" style="font-weight:500">
                  🏢 <span style="color:var(--primary)">${Utils.esc(e.branch_name || 'Not assigned')}</span>
                  &nbsp;
                  <button class="btn btn-ghost btn-sm" style="padding:2px 8px;font-size:0.75rem"
                    onclick="EmployeesModule._fromViewTransfer()">
                    Transfer
                  </button>
                </div>
                <div class="text-sm mb-2">📁 ${Utils.esc(e.dept_name || '—')}</div>
                <div class="text-sm mb-2">⏰ ${Utils.esc(e.shift_name || '—')}${e.start_time ? ' (' + e.start_time + ' – ' + e.end_time + ')' : ''}</div>
                <div class="text-sm" style="font-weight:500">
                  👤 Supervisor:&nbsp;
                  <span style="color:var(--primary)">${Utils.esc(e.supervisor_name || 'Not assigned')}</span>
                  &nbsp;
                  <button class="btn btn-ghost btn-sm" style="padding:2px 8px;font-size:0.75rem"
                    onclick="EmployeesModule._fromViewSupervisor()">
                    Change
                  </button>
                </div>
              </div>
              <div>
                <div class="section-label mb-2">This Month</div>
                <div class="stat-grid" style="grid-template-columns:1fr 1fr;gap:8px">
                  <div class="stat-card" style="padding:10px">
                    <div class="stat-info"><div class="stat-value" style="font-size:1.4rem">${s.present||0}</div><div class="stat-label">Present</div></div>
                  </div>
                  <div class="stat-card" style="padding:10px">
                    <div class="stat-info"><div class="stat-value" style="font-size:1.4rem">${s.late||0}</div><div class="stat-label">Late</div></div>
                  </div>
                  <div class="stat-card" style="padding:10px">
                    <div class="stat-info"><div class="stat-value" style="font-size:1.4rem">${s.absent||0}</div><div class="stat-label">Absent</div></div>
                  </div>
                  <div class="stat-card" style="padding:10px">
                    <div class="stat-info"><div class="stat-value" style="font-size:1.4rem">${parseFloat(s.total_hours||0).toFixed(0)}h</div><div class="stat-label">Hours</div></div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Leave Balance -->
            ${leaveBalanceHtml}

            <!-- Profile Tabs -->
            <div class="tabs" style="margin-top:12px;margin-bottom:0">
              <button class="tab-btn active" onclick="EmployeesModule._profileTab('transfers',this,${e.id})">Transfers</button>
              <button class="tab-btn" onclick="EmployeesModule._profileTab('documents',this,${e.id})">Documents</button>
              <button class="tab-btn" onclick="EmployeesModule._profileTab('analytics',this,${e.id})">Trend</button>
            </div>
            <div id="emp-profile-tab" style="margin-top:16px">
              <!-- Transfer History (default) -->
              <div class="section-label mb-2">Branch Transfer History</div>
              <div style="max-height:200px;overflow-y:auto">${transferHistory}</div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EmployeesModule._fromViewTransfer()">
              <i data-lucide="arrow-right-left" style="width:16px;height:16px"></i> Transfer
            </button>
            <button class="btn btn-primary" onclick="EmployeesModule._fromViewEdit()">
              <i data-lucide="pencil" style="width:16px;height:16px"></i> Edit
            </button>
            <button class="btn btn-secondary" onclick="EmployeesModule._fromViewRegisterFace()">
              <i data-lucide="scan-face" style="width:16px;height:16px"></i>
              ${e.face_registered ? 'Re-register Face' : 'Register Face'}
            </button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(drawer.firstElementChild);
    safeIcons();
  },

  /**
   * Register (or re-register) an employee's face using face recognition.
   * Opens the FaceRecognition registration modal — shows live detection with
   * bounding box, lets HR capture when face is detected.
   * Sends the captured photos; the server builds the face template from them.
   */
  async registerFace(id, name) {
    // FaceRecognition module handles model loading internally
    const result = await FaceRecognition.openRegistration(name);
    if (!result) return; // HR cancelled or no face detected

    const btn = document.querySelector(`button[onclick*="registerFace(${id},"]`);
    if (btn) btn.disabled = true;

    const res = await API.post(`/employees/${id}/face`, {
      // The server builds the face template from these photos (ArcFace) and
      // refuses a face that is already registered to another employee.
      face_data:   result.photo,
      face_frames: result.frames || [],
    });

    if (btn) btn.disabled = false;

    if (res?.success) {
      Toast.success('Face Registered ✅', `${name}'s face has been registered successfully`);
      await this.loadData(); // Refresh table so the scan-face badge updates
    }
  },

  openImportModal() {
    // Build a simple CSV import modal
    const modal = document.createElement('div');
    modal.innerHTML = `
      <div class="modal-overlay open" id="import-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Bulk Import Employees</span>
            <button class="modal-close" onclick="document.getElementById('import-modal').remove()">✕</button>
          </div>
          <div class="modal-body">
            <p class="text-sm text-muted mb-4">
              Upload a CSV file with columns: <code>first_name, last_name, email, staff_id, phone, position, department_id, branch_id, date_hired</code>
            </p>
            <div class="form-group">
              <label class="form-label">CSV File</label>
              <input type="file" id="import-file" class="form-control" accept=".csv">
            </div>
            <div id="import-preview" style="display:none">
              <div style="font-size:0.8rem;color:var(--text-muted)" id="import-preview-text"></div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('import-modal').remove()">Cancel</button>
            <button class="btn btn-primary" onclick="EmployeesModule.submitImport()">
              <i data-lucide="upload" style="width:16px;height:16px"></i> Import
            </button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(modal.firstElementChild);

    document.getElementById('import-file').addEventListener('change', function() {
      const file = this.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (e) => {
        const lines = e.target.result.split('\n').filter(Boolean);
        document.getElementById('import-preview').style.display = '';
        document.getElementById('import-preview-text').textContent =
          `${lines.length - 1} employees detected in file`;
      };
      reader.readAsText(file);
    });
    safeIcons();
  },

  async submitImport() {
    const file = document.getElementById('import-file')?.files[0];
    if (!file) return Toast.error('Error', 'Please select a CSV file');

    const text = await file.text();
    const lines = text.split('\n').filter(Boolean);
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/"/g,''));
    const employees = [];

    for (let i = 1; i < lines.length; i++) {
      const vals = lines[i].split(',').map(v => v.trim().replace(/^"|"$/g,''));
      const row  = {};
      headers.forEach((h, idx) => { row[h] = vals[idx] || ''; });
      if (row.email && row.first_name && row.staff_id) employees.push(row);
    }

    if (!employees.length) return Toast.error('Error', 'No valid rows found in CSV');

    const res = await API.post('/employees/bulk', { employees });
    if (res?.success) {
      document.getElementById('import-modal')?.remove();
      Toast.success('Import Complete', `${res.data.created} employee(s) imported`);
      if (res.data.failed?.length) {
        Toast.warning('Some rows failed', `${res.data.failed.length} row(s) could not be imported`);
      }
      await this.loadData();
    }
  },

  // ── Data-attribute click handlers (table row buttons) ────────
  // These read all parameters from data-* attributes so that special
  // characters in names / emails never break the JS call site.

  _trClick(btn) {
    this.openTransferModal(
      parseInt(btn.dataset.trId, 10),
      btn.dataset.trName,
      btn.dataset.trBranchId ? parseInt(btn.dataset.trBranchId, 10) : null,
      btn.dataset.trBranchName || ''
    );
  },

  _supClick(btn) {
    this.openSupervisorModal(
      parseInt(btn.dataset.supId, 10),
      btn.dataset.supName,
      btn.dataset.supCurrent ? parseInt(btn.dataset.supCurrent, 10) : null
    );
  },

  _rfClick(btn) {
    this.registerFace(
      parseInt(btn.dataset.rfId, 10),
      btn.dataset.rfName
    );
  },

  _rcClick(btn) {
    this.resendCredentials(
      parseInt(btn.dataset.rcId, 10),
      btn.dataset.rcName,
      btn.dataset.rcEmail
    );
  },

  // ── View-modal action handlers (use _viewingEmployee state) ──
  // Avoid closing via .remove() — use the same close pattern so any
  // cleanup listeners attached to the overlay also fire.

  _fromViewTransfer() {
    const e = this._viewingEmployee;
    if (!e) return;
    document.getElementById('emp-view-modal')?.remove();
    this.openTransferModal(
      e.id,
      `${e.first_name} ${e.last_name}`,
      e.branch_id   || null,
      e.branch_name || ''
    );
  },

  _fromViewSupervisor() {
    const e = this._viewingEmployee;
    if (!e) return;
    document.getElementById('emp-view-modal')?.remove();
    this.openSupervisorModal(
      e.id,
      `${e.first_name} ${e.last_name}`,
      e.supervisor_id || null
    );
  },

  _fromViewRegisterFace() {
    const e = this._viewingEmployee;
    if (!e) return;
    document.getElementById('emp-view-modal')?.remove();
    this.registerFace(e.id, `${e.first_name} ${e.last_name}`);
  },

  _fromViewEdit() {
    const e = this._viewingEmployee;
    if (!e) return;
    document.getElementById('emp-view-modal')?.remove();
    this.editEmployee(e.id);
  },
};
