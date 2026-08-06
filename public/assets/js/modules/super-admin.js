/* ============================================================
   SmartAttend — Super Admin Module
   Platform-level management: organisations, stats, user control.
   Only loaded / reachable when user.role === 'super_admin'.
============================================================ */

const SuperAdmin = (() => {

  // ── State ─────────────────────────────────────────────────────────────────
  let _user         = null;
  let _currentPage  = 'overview';
  let _orgPage      = 1;
  let _orgSearch    = '';
  let _orgStatus    = '';
  let _searchTimer  = null;
  let _editingOrgId    = null;
  let _currentViewOrg  = null;   // set when view modal opens; used by _credFromView / _editFromView
  let _currentViewAdmins = [];

  // ── Boot ──────────────────────────────────────────────────────────────────

  let _sidebarCollapsed = false;

  function init(user) {
    _user = user;
    // Remove any previous listener before adding a fresh one (handles re-login without page reload)
    window.removeEventListener('resize', _handleResize);
    window.addEventListener('resize', _handleResize);
    _handleResize();
    showPage('overview');
  }

  function showPage(page) {
    _currentPage = page;

    // Update sidebar active state
    document.querySelectorAll('.sa-nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.page === page);
    });

    // Close mobile sidebar on navigation
    closeMobileSidebar();

    if (page === 'overview')  _renderOverview();
    else if (page === 'orgs') _renderOrganizations();
  }

  // ── Sidebar collapse (desktop) ───────────────────────────────────────────

  function toggleSidebar() {
    _sidebarCollapsed = !_sidebarCollapsed;
    const sidebar  = document.getElementById('sa-sidebar');
    const mainCol  = document.getElementById('sa-main-col');
    const icon     = document.getElementById('sa-collapse-icon');
    if (_sidebarCollapsed) {
      sidebar.classList.add('collapsed');
      mainCol.classList.add('sidebar-collapsed');
      icon?.setAttribute('data-lucide', 'panel-left-open');
    } else {
      sidebar.classList.remove('collapsed');
      mainCol.classList.remove('sidebar-collapsed');
      icon?.setAttribute('data-lucide', 'panel-left-close');
    }
    safeIcons();
  }

  // ── Mobile sidebar ────────────────────────────────────────────────────────

  function openMobileSidebar() {
    document.getElementById('sa-sidebar')?.classList.add('mobile-open');
    document.getElementById('sa-sidebar-overlay')?.classList.remove('hidden');
  }

  function closeMobileSidebar() {
    document.getElementById('sa-sidebar')?.classList.remove('mobile-open');
    document.getElementById('sa-sidebar-overlay')?.classList.add('hidden');
  }

  function _handleResize() {
    const mobileBtn = document.getElementById('sa-mobile-menu-btn');
    if (!mobileBtn) return;
    if (window.innerWidth <= 768) {
      mobileBtn.style.display = 'flex';
      // Auto-close sidebar on small screens
      document.getElementById('sa-sidebar')?.classList.remove('mobile-open');
      document.getElementById('sa-sidebar-overlay')?.classList.add('hidden');
    } else {
      mobileBtn.style.display = 'none';
    }
  }

  // ── Overview ──────────────────────────────────────────────────────────────

  async function _renderOverview() {
    const container = document.getElementById('sa-content');
    container.innerHTML = `
      <div class="sa-page-header">
        <h1 class="sa-page-title">Platform Overview</h1>
        <p class="sa-page-subtitle">Live snapshot of all organisations on SmartAttend</p>
      </div>

      <div class="sa-stat-grid" id="sa-stat-grid">
        ${_statCardSkeleton(4)}
      </div>

      <div class="card mt-4">
        <div class="card-header">
          <h3 class="card-title">Top Organisations by Headcount</h3>
        </div>
        <div class="card-body p-0" id="sa-top-orgs-body">
          <div class="sa-loading">Loading…</div>
        </div>
      </div>`;

    safeIcons();

    try {
      const res = await API.get('/super-admin/stats');
      if (!res?.success) throw new Error(res?.message || 'Failed to load stats');
      // Guard: user may have navigated away during the await
      if (!document.getElementById('sa-stat-grid')) return;
      _renderStatCards(res.data);
      _renderTopOrgs(res.data.top_orgs || []);
    } catch (err) {
      Toast.error('Error', err.message);
      const grid = document.getElementById('sa-stat-grid');
      if (grid) grid.innerHTML =
        `<p class="text-muted" style="grid-column:1/-1">Could not load platform stats.</p>`;
    }
  }

  function _statCardSkeleton(n) {
    return Array.from({ length: n }).map(() =>
      `<div class="sa-stat-card skeleton" style="height:100px"></div>`
    ).join('');
  }

  function _renderStatCards(d) {
    const grid = document.getElementById('sa-stat-grid');
    const cards = [
      { label: 'Total Organisations', value: d.total_orgs,     icon: 'building-2',   color: 'var(--primary)' },
      { label: 'Active',              value: d.active_orgs,    icon: 'circle-check',  color: '#16a34a' },
      { label: 'Suspended',           value: d.suspended_orgs, icon: 'circle-x',      color: '#dc2626' },
      { label: 'Total Employees',     value: d.total_employees,icon: 'users',          color: '#d97706' },
    ];
    grid.innerHTML = cards.map(c => `
      <div class="sa-stat-card">
        <div class="sa-stat-icon" style="background:${c.color}20;color:${c.color}">
          <i data-lucide="${c.icon}" style="width:22px;height:22px"></i>
        </div>
        <div class="sa-stat-body">
          <div class="sa-stat-value">${c.value.toLocaleString()}</div>
          <div class="sa-stat-label">${c.label}</div>
        </div>
      </div>`).join('');

    // New-this-month badge
    if (d.new_this_month > 0) {
      grid.innerHTML += `
        <div class="sa-stat-card sa-stat-highlight" style="grid-column:span 4">
          <i data-lucide="trending-up" style="width:18px;height:18px;color:#7c3aed"></i>
          <span><strong>${d.new_this_month}</strong> new organisation${d.new_this_month > 1 ? 's' : ''} registered this month</span>
        </div>`;
    }

    safeIcons();
  }

  function _renderTopOrgs(orgs) {
    const body = document.getElementById('sa-top-orgs-body');
    if (!orgs.length) {
      body.innerHTML = `<p class="text-muted p-4">No data yet.</p>`;
      return;
    }
    body.innerHTML = `
      <table class="sa-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Organisation</th>
            <th>Plan</th>
            <th>Employees</th>
          </tr>
        </thead>
        <tbody>
          ${orgs.map((o, i) => `
            <tr>
              <td class="text-muted">${i + 1}</td>
              <td><strong>${_esc(o.name)}</strong></td>
              <td>${_planBadge(o.plan)}</td>
              <td>${Number(o.emp_count).toLocaleString()}</td>
            </tr>`).join('')}
        </tbody>
      </table>`;
  }

  // ── Organisations list ────────────────────────────────────────────────────

  async function _renderOrganizations() {
    const container = document.getElementById('sa-content');
    container.innerHTML = `
      <div class="sa-page-header">
        <div>
          <h1 class="sa-page-title">Organisations</h1>
          <p class="sa-page-subtitle">Create, edit, activate, or suspend organisations</p>
        </div>
        <button class="btn btn-primary" onclick="SuperAdmin.openCreateOrgModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> New Organisation
        </button>
      </div>

      <!-- Filters -->
      <div class="sa-toolbar">
        <div class="search-box input-group">
          <i data-lucide="search" class="input-icon" style="width:16px;height:16px"></i>
          <input type="text" id="sa-org-search" class="form-control"
            placeholder="Search name, email, slug…"
            oninput="SuperAdmin.onSearch(this.value)" value="${_esc(_orgSearch)}">
        </div>
        <select id="sa-org-status" class="form-control" style="width:150px"
          onchange="SuperAdmin.onStatusFilter(this.value)">
          <option value=""  ${_orgStatus === ''          ? 'selected' : ''}>All Status</option>
          <option value="active"    ${_orgStatus === 'active'    ? 'selected' : ''}>Active</option>
          <option value="suspended" ${_orgStatus === 'suspended' ? 'selected' : ''}>Suspended</option>
        </select>
      </div>

      <!-- Table -->
      <div class="card mt-3">
        <div class="card-body p-0" id="sa-org-table-wrap">
          <div class="sa-loading">Loading…</div>
        </div>
      </div>

      <!-- Pagination -->
      <div id="sa-org-pagination" class="sa-pagination mt-3"></div>`;

    safeIcons();
    await _loadOrgs();
  }

  async function _loadOrgs() {
    const wrap = document.getElementById('sa-org-table-wrap');
    if (!wrap) return;
    wrap.innerHTML = `<div class="sa-loading">Loading…</div>`;

    try {
      const params = new URLSearchParams({ page: _orgPage, limit: 20 });
      if (_orgSearch) params.set('search', _orgSearch);
      if (_orgStatus) params.set('status', _orgStatus);

      const res = await API.get(`/super-admin/organizations?${params}`);
      // Guard: user may have navigated away during the await
      if (!document.getElementById('sa-org-table-wrap')) return;
      if (!res?.success) throw new Error(res?.message || 'Failed to load organisations');

      _renderOrgsTable(res.data, res.meta);
      _renderOrgPagination(res.meta);
    } catch (err) {
      const w = document.getElementById('sa-org-table-wrap');
      if (w) w.innerHTML = `<p class="text-danger p-4">${_esc(err.message)}</p>`;
    }
  }

  function _renderOrgsTable(rows, meta) {
    const wrap = document.getElementById('sa-org-table-wrap');
    if (!wrap) return;

    if (!rows.length) {
      wrap.innerHTML = `<p class="text-muted p-4">No organisations found.</p>`;
      return;
    }

    wrap.innerHTML = `<div class="sa-table-wrap">
      <table class="sa-table">
        <thead>
          <tr>
            <th>Organisation</th>
            <th>Admin Email</th>
            <th>Plan</th>
            <th>Employees</th>
            <th>Status</th>
            <th>Created</th>
            <th style="width:148px">Actions</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map(o => {
            // PDO returns TINYINT as a string; cast to integer so "0" is falsy
            const active = parseInt(o.is_active, 10) === 1;
            return `
            <tr>
              <td>
                <div class="fw-600">${_esc(o.name)}</div>
                <div class="text-muted text-sm">${_esc(o.slug)}</div>
              </td>
              <td>${_esc(o.admin_email || o.email || '—')}</td>
              <td>${_planBadge(o.plan)}</td>
              <td>${Number(o.employee_count || 0).toLocaleString()}</td>
              <td>${_statusBadge(active)}</td>
              <td class="text-muted text-sm">${_fmtDate(o.created_at)}</td>
              <td>
                <div class="flex gap-1">
                  <button class="btn btn-xs btn-secondary" title="View details"
                    onclick="SuperAdmin.viewOrg(${o.id})">
                    <i data-lucide="eye" style="width:12px;height:12px"></i>
                  </button>
                  <button class="btn btn-xs btn-secondary" title="Edit"
                    onclick="SuperAdmin.openEditOrgModal(${o.id})">
                    <i data-lucide="pencil" style="width:12px;height:12px"></i>
                  </button>
                  <button class="btn btn-xs btn-info"
                    title="${o.admin_email ? 'Reset admin credentials' : 'Create admin account'}"
                    data-cred-id="${o.id}"
                    data-cred-name="${_esc(o.name)}"
                    data-cred-email="${_esc(o.admin_email || '')}"
                    onclick="SuperAdmin._credBtnClick(this)">
                    <i data-lucide="key-round" style="width:12px;height:12px"></i>
                  </button>
                  <button class="btn btn-xs ${active ? 'btn-warning' : 'btn-success'}"
                    title="${active ? 'Suspend' : 'Activate'}"
                    data-tog-id="${o.id}"
                    data-tog-name="${_esc(o.name)}"
                    data-tog-active="${active ? 1 : 0}"
                    onclick="SuperAdmin._toggleBtnClick(this)">
                    <i data-lucide="${active ? 'pause-circle' : 'play-circle'}" style="width:12px;height:12px"></i>
                  </button>
                </div>
              </td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;

    safeIcons();
  }

  function _renderOrgPagination(meta) {
    const pag = document.getElementById('sa-org-pagination');
    if (!pag || !meta) return;

    const totalPages = Math.ceil(meta.total / meta.per_page);
    if (totalPages <= 1) { pag.innerHTML = ''; return; }

    let html = `<div class="sa-pag-info">Showing ${meta.from}–${meta.to} of ${meta.total}</div><div class="sa-pag-btns">`;
    if (_orgPage > 1) html += `<button class="btn btn-sm btn-secondary" onclick="SuperAdmin.goPage(${_orgPage - 1})">← Prev</button>`;
    for (let p = Math.max(1, _orgPage - 2); p <= Math.min(totalPages, _orgPage + 2); p++) {
      html += `<button class="btn btn-sm ${p === _orgPage ? 'btn-primary' : 'btn-secondary'}"
        onclick="SuperAdmin.goPage(${p})">${p}</button>`;
    }
    if (_orgPage < totalPages) html += `<button class="btn btn-sm btn-secondary" onclick="SuperAdmin.goPage(${_orgPage + 1})">Next →</button>`;
    html += '</div>';
    pag.innerHTML = html;
  }

  // ── Search / filter ───────────────────────────────────────────────────────

  function onSearch(val) {
    _orgSearch = val;
    _orgPage   = 1;
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(_loadOrgs, 350);
  }

  function onStatusFilter(val) {
    _orgStatus = val;
    _orgPage   = 1;
    _loadOrgs();
  }

  function goPage(p) {
    _orgPage = p;
    _loadOrgs();
  }

  // ── View org detail ───────────────────────────────────────────────────────

  async function viewOrg(id) {
    try {
      const res = await API.get(`/super-admin/organizations/${id}`);
      if (!res?.success) throw new Error(res?.message || 'Could not load organisation');
      _openViewModal(res.data.org, res.data.admins || []);
    } catch (err) {
      Toast.error('Error', err.message);
    }
  }

  function _openViewModal(org, admins) {
    // Store for use by _credFromView() / _editFromView() button handlers
    _currentViewOrg    = org;
    _currentViewAdmins = admins;

    const trialLine = org.trial_ends_at
      ? `<tr><td class="text-muted">Trial ends</td><td>${_fmtDate(org.trial_ends_at)}</td></tr>`
      : '';

    const adminRows = admins.length
      ? admins.map(a => `<tr>
          <td>${_esc(a.email)}</td>
          <td><span class="badge">${_esc(a.role)}</span></td>
          <td>${_statusBadge(a.is_active)}</td>
          <td class="text-muted text-sm">${a.last_login_at ? _fmtDate(a.last_login_at) : 'Never'}</td>
        </tr>`).join('')
      : `<tr><td colspan="4" class="text-muted">No admins found</td></tr>`;

    _showModal('sa-view-modal', `
      <div class="modal-header">
        <h3 class="modal-title">${_esc(org.name)}</h3>
        <button class="modal-close" onclick="SuperAdmin.closeModal('sa-view-modal')">
          <i data-lucide="x" style="width:18px;height:18px"></i>
        </button>
      </div>
      <div class="modal-body">
        <div class="sa-detail-grid">
          <div>
            <h4 class="text-sm fw-600 mb-2">Organisation Details</h4>
            <table class="sa-detail-table">
              <tr><td class="text-muted">Slug</td><td>${_esc(org.slug)}</td></tr>
              <tr><td class="text-muted">Email</td><td>${_esc(org.email || '—')}</td></tr>
              <tr><td class="text-muted">Phone</td><td>${_esc(org.phone || '—')}</td></tr>
              <tr><td class="text-muted">Country</td><td>${_esc(org.country || '—')}</td></tr>
              <tr><td class="text-muted">Timezone</td><td>${_esc(org.timezone || '—')}</td></tr>
              <tr><td class="text-muted">Plan</td><td>${_planBadge(org.plan)}</td></tr>
              <tr><td class="text-muted">Max Employees</td><td>${org.max_employees}</td></tr>
              <tr><td class="text-muted">Employees</td><td>${org.employee_count}</td></tr>
              <tr><td class="text-muted">Users</td><td>${org.user_count}</td></tr>
              <tr><td class="text-muted">Status</td><td>${_statusBadge(org.is_active)}</td></tr>
              ${trialLine}
              <tr><td class="text-muted">Created</td><td>${_fmtDate(org.created_at)}</td></tr>
            </table>
          </div>
          <div>
            <h4 class="text-sm fw-600 mb-2">Admin Users</h4>
            <table class="sa-table">
              <thead><tr><th>Email</th><th>Role</th><th>Active</th><th>Last Login</th></tr></thead>
              <tbody>${adminRows}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="SuperAdmin.closeModal('sa-view-modal')">Close</button>
        <button class="btn btn-info" onclick="SuperAdmin._credFromView()">
          <i data-lucide="key-round" style="width:14px;height:14px;vertical-align:-2px"></i>
          Credentials
        </button>
        <button class="btn btn-primary" onclick="SuperAdmin._editFromView()">Edit</button>
      </div>`);
  }

  // ── Create org modal ──────────────────────────────────────────────────────

  function openCreateOrgModal() {
    _editingOrgId = null;
    _showModal('sa-form-modal', `
      <div class="modal-header">
        <h3 class="modal-title">Create New Organisation</h3>
        <button class="modal-close" onclick="SuperAdmin.closeModal('sa-form-modal')">
          <i data-lucide="x" style="width:18px;height:18px"></i>
        </button>
      </div>
      <div class="modal-body">
        <form id="sa-org-form" onsubmit="SuperAdmin.submitCreateOrg(event)">
          <div class="form-section-title">Organisation Info</div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Organisation Name <span class="text-danger">*</span></label>
              <input type="text" id="sa-org-name" class="form-control" required maxlength="150"
                placeholder="e.g. Acme Corp">
            </div>
            <div class="form-group">
              <label class="form-label">Plan</label>
              <select id="sa-org-plan" class="form-control">
                <option value="basic">Basic</option>
                <option value="school">School</option>
                <option value="enterprise">Enterprise</option>
                <option value="government">Government</option>
              </select>
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Country</label>
              <input type="text" id="sa-org-country" class="form-control" value="Nigeria" maxlength="80">
            </div>
            <div class="form-group">
              <label class="form-label">Timezone</label>
              <input type="text" id="sa-org-timezone" class="form-control" value="Africa/Lagos" maxlength="80">
            </div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">Max Employees</label>
              <input type="number" id="sa-org-max-emp" class="form-control" value="50" min="1">
            </div>
            <div class="form-group">
              <label class="form-label">Org Email</label>
              <input type="email" id="sa-org-email" class="form-control"
                placeholder="Same as admin email if blank">
            </div>
          </div>

          <div class="form-section-title mt-3">First Admin Account</div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label">First Name <span class="text-danger">*</span></label>
              <input type="text" id="sa-admin-first" class="form-control" required maxlength="80">
            </div>
            <div class="form-group">
              <label class="form-label">Last Name <span class="text-danger">*</span></label>
              <input type="text" id="sa-admin-last" class="form-control" required maxlength="80">
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Admin Email <span class="text-danger">*</span></label>
            <input type="email" id="sa-admin-email" class="form-control" required
              placeholder="Admin will receive login credentials here">
          </div>

          <div id="sa-create-result" class="mt-3" style="display:none"></div>
        </form>
      </div>
      <div class="modal-footer">
        <button class="btn btn-secondary" onclick="SuperAdmin.closeModal('sa-form-modal')">Cancel</button>
        <button class="btn btn-primary" id="sa-submit-btn" onclick="SuperAdmin.submitCreateOrg(event)">
          <span id="sa-submit-spinner" class="spinner hidden"></span>
          <span id="sa-submit-text">Create Organisation</span>
        </button>
      </div>`);
  }

  async function submitCreateOrg(event) {
    event.preventDefault();

    const adminEmail = document.getElementById('sa-admin-email')?.value.trim();
    const orgEmail   = document.getElementById('sa-org-email')?.value.trim() || adminEmail;

    const payload = {
      name:          document.getElementById('sa-org-name')?.value.trim(),
      email:         orgEmail,
      admin_email:   adminEmail,
      first_name:    document.getElementById('sa-admin-first')?.value.trim(),
      last_name:     document.getElementById('sa-admin-last')?.value.trim(),
      plan:          document.getElementById('sa-org-plan')?.value,
      country:       document.getElementById('sa-org-country')?.value.trim(),
      timezone:      document.getElementById('sa-org-timezone')?.value.trim(),
      max_employees: parseInt(document.getElementById('sa-org-max-emp')?.value, 10) || 50,
    };

    // Basic client-side guard
    if (!payload.name || !payload.email || !payload.first_name || !payload.last_name) {
      Toast.error('Validation', 'Please fill in all required fields.');
      return;
    }

    _setSubmitLoading(true);
    const resultBox = document.getElementById('sa-create-result');

    try {
      const res = await API.post('/super-admin/organizations', payload);

      if (res?.success) {
        const d = res.data;
        // Show credentials in the modal (visible once, never stored again)
        if (resultBox) {
          resultBox.style.display = 'block';
          resultBox.innerHTML = `
            <div class="sa-credentials-box">
              <div class="sa-cred-title">
                <i data-lucide="check-circle" style="width:16px;height:16px;color:#16a34a"></i>
                Organisation created successfully!
              </div>
              <p class="text-sm mt-1">
                ${d.email_sent
                  ? `A welcome email with login credentials was sent to <strong>${_esc(d.admin_email)}</strong>.`
                  : `<span class="text-warning">⚠ Email delivery failed.</span> Save these credentials now — they will not be shown again.`}
              </p>
              <div class="sa-cred-row">
                <span class="text-muted">Email:</span>
                <code>${_esc(d.admin_email)}</code>
              </div>
              <div class="sa-cred-row">
                <span class="text-muted">Temp Password:</span>
                <code id="sa-temp-pwd">${_esc(d.temp_password)}</code>
                <button class="btn btn-xs btn-secondary ml-1" onclick="SuperAdmin._copyTempPwd()">
                  <i data-lucide="copy" style="width:11px;height:11px"></i>
                </button>
              </div>
              <p class="text-muted text-sm mt-1">The admin must change this password on first login.</p>
            </div>`;
          safeIcons();
        }

        Toast.success('Created', `Organisation "${payload.name}" is ready.`);
        // Replace the submit button with a close + reload
        const footer = document.querySelector('#sa-form-modal .modal-footer');
        if (footer) {
          footer.innerHTML = `
            <button class="btn btn-primary" onclick="SuperAdmin.closeModal('sa-form-modal');SuperAdmin._refreshOrgList()">
              Done
            </button>`;
        }
      }
    } catch (err) {
      Toast.error('Failed', err.message);
      _setSubmitLoading(false);
    }
  }

  function _copyTempPwd() {
    const el = document.getElementById('sa-temp-pwd');
    if (!el) return;
    navigator.clipboard.writeText(el.textContent).then(() => Toast.info('Copied', 'Password copied to clipboard'));
  }

  // ── Edit org modal ────────────────────────────────────────────────────────

  async function openEditOrgModal(id) {
    _editingOrgId = id;
    try {
      const res = await API.get(`/super-admin/organizations/${id}`);
      if (!res?.success) throw new Error(res?.message || 'Could not load organisation');
      const o = res.data.org;
      _showModal('sa-form-modal', `
        <div class="modal-header">
          <h3 class="modal-title">Edit Organisation — ${_esc(o.name)}</h3>
          <button class="modal-close" onclick="SuperAdmin.closeModal('sa-form-modal')">
            <i data-lucide="x" style="width:18px;height:18px"></i>
          </button>
        </div>
        <div class="modal-body">
          <form id="sa-org-form" onsubmit="SuperAdmin.submitEditOrg(event)">
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Name</label>
                <input type="text" id="sa-edit-name" class="form-control"
                  value="${_esc(o.name)}" maxlength="150">
              </div>
              <div class="form-group">
                <label class="form-label">Plan</label>
                <select id="sa-edit-plan" class="form-control">
                  ${['basic','school','enterprise','government'].map(p =>
                    `<option value="${p}" ${o.plan === p ? 'selected' : ''}>${p.charAt(0).toUpperCase() + p.slice(1)}</option>`
                  ).join('')}
                </select>
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Email</label>
                <input type="email" id="sa-edit-email" class="form-control" value="${_esc(o.email || '')}">
              </div>
              <div class="form-group">
                <label class="form-label">Phone</label>
                <input type="text" id="sa-edit-phone" class="form-control" value="${_esc(o.phone || '')}">
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Country</label>
                <input type="text" id="sa-edit-country" class="form-control" value="${_esc(o.country || '')}" maxlength="80">
              </div>
              <div class="form-group">
                <label class="form-label">Timezone</label>
                <input type="text" id="sa-edit-timezone" class="form-control" value="${_esc(o.timezone || '')}" maxlength="80">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Max Employees</label>
              <input type="number" id="sa-edit-max-emp" class="form-control"
                value="${o.max_employees}" min="1">
            </div>
          </form>
        </div>
        <div class="modal-footer">
          <button class="btn btn-secondary" onclick="SuperAdmin.closeModal('sa-form-modal')">Cancel</button>
          <button class="btn btn-primary" id="sa-submit-btn" onclick="SuperAdmin.submitEditOrg(event)">
            <span id="sa-submit-spinner" class="spinner hidden"></span>
            <span id="sa-submit-text">Save Changes</span>
          </button>
        </div>`);
    } catch (err) {
      Toast.error('Error', err.message);
    }
  }

  async function submitEditOrg(event) {
    if (event) event.preventDefault();
    if (!_editingOrgId) return;

    const payload = {
      name:          document.getElementById('sa-edit-name')?.value.trim(),
      plan:          document.getElementById('sa-edit-plan')?.value,
      email:         document.getElementById('sa-edit-email')?.value.trim(),
      phone:         document.getElementById('sa-edit-phone')?.value.trim(),
      country:       document.getElementById('sa-edit-country')?.value.trim(),
      timezone:      document.getElementById('sa-edit-timezone')?.value.trim(),
      max_employees: parseInt(document.getElementById('sa-edit-max-emp')?.value, 10) || 1,
    };

    _setSubmitLoading(true);
    try {
      const res = await API.put(`/super-admin/organizations/${_editingOrgId}`, payload);
      if (res?.success) {
        Toast.success('Updated', 'Organisation updated successfully.');
        closeModal('sa-form-modal');
        _refreshOrgList();
      } else {
        throw new Error(res?.message || 'Update failed');
      }
    } catch (err) {
      Toast.error('Failed', err.message);
      _setSubmitLoading(false);
    }
  }

  // ── Generate / reset credentials ─────────────────────────────────────────

  function openCredentialsModal(orgId, orgName, existingAdminEmail) {
    // existingAdminEmail is '' or null when the org has no admin yet
    const hasAdmin = !!existingAdminEmail;

    _showModal('sa-cred-modal', `
      <div class="modal-header">
        <h3 class="modal-title">
          <i data-lucide="key-round" style="width:18px;height:18px;vertical-align:-3px"></i>
          ${hasAdmin ? 'Reset Admin Credentials' : 'Create Admin Account'}
        </h3>
        <button class="modal-close" onclick="SuperAdmin.closeModal('sa-cred-modal')">
          <i data-lucide="x" style="width:18px;height:18px"></i>
        </button>
      </div>
      <div class="modal-body">
        ${hasAdmin ? `
          <div class="alert alert-warning mb-3" style="background:#fef9c3;border:1px solid #fde047;border-radius:8px;padding:12px 16px;font-size:13px">
            <strong>⚠ This will immediately invalidate the current password</strong> for
            <strong>${_esc(existingAdminEmail)}</strong> and force a password change on next login.
          </div>
          <p class="text-sm text-muted">Organisation: <strong>${_esc(orgName)}</strong></p>
          <div id="sa-cred-result" class="mt-3" style="display:none"></div>
        ` : `
          <p class="text-sm mb-3">No admin account exists for <strong>${_esc(orgName)}</strong>. Enter the details below to create one.</p>
          <form id="sa-cred-form" onsubmit="SuperAdmin.submitCredentials(event, ${orgId}, '')">
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">First Name</label>
                <input type="text" id="sa-cred-first" class="form-control" maxlength="80" placeholder="Optional">
              </div>
              <div class="form-group">
                <label class="form-label">Last Name</label>
                <input type="text" id="sa-cred-last" class="form-control" maxlength="80" placeholder="Optional">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Admin Email <span class="text-danger">*</span></label>
              <input type="email" id="sa-cred-email" class="form-control" required
                placeholder="Admin will receive login credentials here">
            </div>
          </form>
          <div id="sa-cred-result" class="mt-3" style="display:none"></div>
        `}
      </div>
      <div class="modal-footer" id="sa-cred-footer">
        <button class="btn btn-secondary" onclick="SuperAdmin.closeModal('sa-cred-modal')">Cancel</button>
        <button class="btn btn-primary" id="sa-cred-submit-btn"
          onclick="SuperAdmin.submitCredentials(event, ${orgId}, '${_esc(existingAdminEmail)}')">
          <span id="sa-cred-spinner" class="spinner hidden"></span>
          <span id="sa-cred-text">${hasAdmin ? 'Reset Password' : 'Create Admin'}</span>
        </button>
      </div>`);
  }

  async function submitCredentials(event, orgId, existingEmail) {
    if (event) event.preventDefault();

    // If no existing admin, read email from form
    const adminEmail = existingEmail || document.getElementById('sa-cred-email')?.value.trim();
    if (!adminEmail) {
      Toast.error('Required', 'Please enter the admin email address.');
      return;
    }

    const btn     = document.getElementById('sa-cred-submit-btn');
    const spinner = document.getElementById('sa-cred-spinner');
    const text    = document.getElementById('sa-cred-text');
    if (btn) btn.disabled = true;
    spinner?.classList.remove('hidden');

    const payload = {
      admin_email: adminEmail,
      first_name:  document.getElementById('sa-cred-first')?.value.trim() || '',
      last_name:   document.getElementById('sa-cred-last')?.value.trim()  || '',
    };

    try {
      const res = await API.post(`/super-admin/organizations/${orgId}/reset-credentials`, payload);

      if (res?.success) {
        const d = res.data;
        const resultBox = document.getElementById('sa-cred-result');
        if (resultBox) {
          resultBox.style.display = 'block';
          resultBox.innerHTML = `
            <div class="sa-credentials-box">
              <div class="sa-cred-title">
                <i data-lucide="check-circle" style="width:16px;height:16px;color:#16a34a"></i>
                ${d.action === 'create' ? 'Admin account created!' : 'Password reset successfully!'}
              </div>
              <p class="text-sm mt-1">
                ${d.email_sent
                  ? `A welcome email with login credentials was sent to <strong>${_esc(d.admin_email)}</strong>.`
                  : `<span class="text-warning">⚠ Email delivery failed.</span> Save these credentials now — they will not be shown again.`}
              </p>
              <div class="sa-cred-row">
                <span class="text-muted">Email:</span>
                <code>${_esc(d.admin_email)}</code>
              </div>
              <div class="sa-cred-row">
                <span class="text-muted">Temp Password:</span>
                <code id="sa-temp-pwd-cred">${_esc(d.temp_password)}</code>
                <button class="btn btn-xs btn-secondary ml-1" onclick="SuperAdmin._copyCredPwd()">
                  <i data-lucide="copy" style="width:11px;height:11px"></i>
                </button>
              </div>
              <p class="text-muted text-sm mt-1">The admin must change this password on first login.</p>
            </div>`;
          safeIcons();
        }

        Toast.success('Done', res.message);

        // Replace footer with a close button only
        const footer = document.getElementById('sa-cred-footer');
        if (footer) {
          footer.innerHTML = `<button class="btn btn-primary" onclick="SuperAdmin.closeModal('sa-cred-modal')">Close</button>`;
        }
      }
    } catch (err) {
      Toast.error('Failed', err.message);
      if (btn) btn.disabled = false;
      spinner?.classList.add('hidden');
      if (text) text.textContent = existingEmail ? 'Reset Password' : 'Create Admin';
    }
  }

  function _copyCredPwd() {
    const el = document.getElementById('sa-temp-pwd-cred');
    if (!el) return;
    navigator.clipboard.writeText(el.textContent)
      .then(() => Toast.info('Copied', 'Password copied to clipboard'));
  }

  // ── Toggle (activate / suspend) ───────────────────────────────────────────

  async function toggleOrg(id, name, currentlyActive) {
    const action = currentlyActive ? 'suspend' : 'activate';
    const confirmed = confirm(
      `Are you sure you want to ${action} "${name}"?\n\n` +
      (currentlyActive
        ? 'Suspending will immediately block all users in this organisation from logging in.'
        : 'Activating will restore access for all users in this organisation.')
    );
    if (!confirmed) return;

    try {
      const res = await API.patch(`/super-admin/organizations/${id}/toggle`, {});
      if (res?.success) {
        Toast.success('Done', res.message || `Organisation ${action}d.`);
        _refreshOrgList();
      } else {
        throw new Error(res?.message || 'Action failed');
      }
    } catch (err) {
      Toast.error('Failed', err.message);
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  function _refreshOrgList() {
    if (_currentPage === 'orgs') _loadOrgs();
  }

  function _setSubmitLoading(loading) {
    const btn     = document.getElementById('sa-submit-btn');
    const spinner = document.getElementById('sa-submit-spinner');
    const text    = document.getElementById('sa-submit-text');
    if (!btn) return;
    btn.disabled = loading;
    spinner?.classList.toggle('hidden', !loading);
    if (text) text.textContent = loading ? 'Saving…' : (text.dataset.default || text.textContent);
  }

  // ── Data-attribute click handlers (avoids JS-string injection in onclick) ──

  // Called by the cred (key) button in the orgs table
  function _credBtnClick(btn) {
    openCredentialsModal(
      parseInt(btn.dataset.credId, 10),
      btn.dataset.credName,
      btn.dataset.credEmail
    );
  }

  // Called by the toggle (pause/play) button in the orgs table
  function _toggleBtnClick(btn) {
    toggleOrg(
      parseInt(btn.dataset.togId, 10),
      btn.dataset.togName,
      parseInt(btn.dataset.togActive, 10)
    );
  }

  // Called by the Credentials button inside the view modal
  function _credFromView() {
    if (!_currentViewOrg) return;
    const adminEmail = (_currentViewAdmins || []).find(a => a.role === 'org_admin')?.email || '';
    closeModal('sa-view-modal');
    openCredentialsModal(_currentViewOrg.id, _currentViewOrg.name, adminEmail);
  }

  // Called by the Edit button inside the view modal
  function _editFromView() {
    if (!_currentViewOrg) return;
    closeModal('sa-view-modal');
    openEditOrgModal(_currentViewOrg.id);
  }

  function _showModal(id, html) {
    let overlay = document.getElementById(id);
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id        = id;
      overlay.className = 'modal-overlay';
      overlay.addEventListener('click', e => {
        if (e.target === overlay) closeModal(id);
      });
      document.body.appendChild(overlay);
    }
    overlay.innerHTML = `<div class="modal modal-lg">${html}</div>`;
    // Use the .open class so the CSS opacity transition fires correctly
    requestAnimationFrame(() => overlay.classList.add('open'));
    setTimeout(() => safeIcons(), 40);
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  function _planBadge(plan) {
    const map = {
      basic:      'sa-badge-plan basic',
      school:     'sa-badge-plan school',
      enterprise: 'sa-badge-plan enterprise',
      government: 'sa-badge-plan government',
    };
    return `<span class="${map[plan] || 'sa-badge-plan basic'}">${plan || 'basic'}</span>`;
  }

  function _statusBadge(isActive) {
    // Accept both boolean and integer/string "1"/"0" from the API
    return parseInt(isActive, 10) === 1 || isActive === true
      ? `<span class="badge badge-success">Active</span>`
      : `<span class="badge badge-danger">Suspended</span>`;
  }

  function _fmtDate(dt) {
    if (!dt) return '—';
    try {
      return new Date(dt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } catch { return dt; }
  }

  function _esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  }

  // ── Public API ────────────────────────────────────────────────────────────
  return {
    init,
    showPage,
    toggleSidebar,
    openMobileSidebar,
    closeMobileSidebar,
    onSearch,
    onStatusFilter,
    goPage,
    viewOrg,
    openCreateOrgModal,
    submitCreateOrg,
    openEditOrgModal,
    submitEditOrg,
    toggleOrg,
    openCredentialsModal,
    submitCredentials,
    closeModal,
    _copyTempPwd,
    _copyCredPwd,
    _refreshOrgList,
    _credBtnClick,
    _toggleBtnClick,
    _credFromView,
    _editFromView,
  };

})();
