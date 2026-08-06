/* ============================================================
   SmartAttend — Branches & Departments Modules
============================================================ */

const BranchesModule = {
  editingId: null,
  _branches: [],

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Branches</h1>
          <p class="page-subtitle">Manage your organization's office locations</p>
        </div>
        <button class="btn btn-primary" onclick="BranchesModule.openModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> Add Branch
        </button>
      </div>
      <div id="branches-grid" class="grid-3">
        <div class="loading-state" style="grid-column:1/-1"><div class="spinner"></div></div>
      </div>
      <!-- Modal -->
      <div class="modal-overlay" id="branch-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Add Branch</span>
            <button class="modal-close" onclick="BranchesModule.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Branch Name <span class="required">*</span></label>
              <input type="text" id="br-name" class="form-control" placeholder="Head Office">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Code</label>
                <input type="text" id="br-code" class="form-control" placeholder="HQ">
              </div>
              <div class="form-group">
                <label class="form-label">City</label>
                <input type="text" id="br-city" class="form-control" placeholder="Lagos">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Address</label>
              <input type="text" id="br-address" class="form-control" placeholder="123 Main Street">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Latitude</label>
                <input type="number" id="br-lat" class="form-control" step="any" placeholder="6.5244">
              </div>
              <div class="form-group">
                <label class="form-label">Longitude</label>
                <input type="number" id="br-lng" class="form-control" step="any" placeholder="3.3792">
              </div>
            </div>
            <button class="btn btn-secondary btn-sm" onclick="BranchesModule.getLocation()">
              <i data-lucide="map-pin" style="width:14px;height:14px"></i> Use My Current Location
            </button>
            <p class="text-muted text-sm" style="margin:8px 0 2px">📍 Click the map to set the branch location</p>
            <div id="br-map" class="map-pick"></div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Phone</label>
                <input type="text" id="br-phone" class="form-control">
              </div>
              <div class="form-group">
                <label class="form-label">Email</label>
                <input type="email" id="br-email" class="form-control">
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="BranchesModule.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="BranchesModule.save()">Save Branch</button>
          </div>
        </div>
      </div>`;
    safeIcons();
    await this.loadData();
  },

  async loadData() {
    const res = await API.get('/branches');
    if (!res?.success) return;
    this._branches = res.data || [];
    const grid = document.getElementById('branches-grid');
    if (!res.data.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <div class="empty-state-icon">🏢</div>
        <h3>No branches configured yet</h3>
        <p>Add your first branch to get started</p>
      </div>`;
      return;
    }
    grid.innerHTML = res.data.map(b => `
      <div class="card">
        <div class="card-body">
          <div class="flex items-center justify-between mb-3">
            <div class="stat-icon blue" style="width:42px;height:42px">
              <i data-lucide="building-2" style="width:20px;height:20px"></i>
            </div>
            <span class="badge badge-primary">${b.employee_count} staff</span>
          </div>
          <h3 style="font-weight:700;margin-bottom:4px">${Utils.esc(b.name)}</h3>
          ${b.code ? `<span class="badge badge-leave" style="margin-bottom:8px">${Utils.esc(b.code)}</span>` : ''}
          ${b.city ? `<p class="text-sm text-muted"><i data-lucide="map-pin" style="width:12px;height:12px;display:inline-block"></i> ${Utils.esc(b.city)}${b.state?', '+Utils.esc(b.state):''}</p>` : ''}
          ${b.address ? `<p class="text-sm text-muted mt-1">${Utils.esc(b.address)}</p>` : ''}
          ${b.phone ? `<p class="text-sm mt-2"><i data-lucide="phone" style="width:12px;height:12px;display:inline-block"></i> ${Utils.esc(b.phone)}</p>` : ''}
          <div class="flex gap-2 mt-4">
            <button class="btn btn-secondary btn-sm" onclick="BranchesModule.editBranch(${b.id})">
              <i data-lucide="pencil" style="width:12px;height:12px"></i> Edit
            </button>
            <button class="btn btn-danger btn-sm" onclick="BranchesModule.deactivate(${b.id})">
              <i data-lucide="trash-2" style="width:12px;height:12px"></i>
            </button>
          </div>
        </div>
      </div>`).join('');
    safeIcons();
  },

  // Open in "add" mode — reset edit state and clear the form.
  openModal() {
    this.editingId = null;
    document.querySelector('#branch-modal .modal-title').textContent = 'Add Branch';
    document.querySelector('#branch-modal .modal-footer .btn-primary').textContent = 'Save Branch';
    ['br-name','br-code','br-city','br-address','br-lat','br-lng','br-phone','br-email']
      .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    document.getElementById('branch-modal').classList.add('open');
    this._mountMap();
  },

  _mountMap() {
    MapPicker?.mount('br-map', {
      lat: document.getElementById('br-lat').value,
      lng: document.getElementById('br-lng').value,
      onPick: (la, lo) => {
        document.getElementById('br-lat').value = la;
        document.getElementById('br-lng').value = lo;
      },
    });
  },
  closeModal() { document.getElementById('branch-modal').classList.remove('open'); },

  getLocation() {
    navigator.geolocation?.getCurrentPosition(
      pos => {
        const la = pos.coords.latitude.toFixed(6);
        const lo = pos.coords.longitude.toFixed(6);
        document.getElementById('br-lat').value = la;
        document.getElementById('br-lng').value = lo;
        MapPicker?.setLatLng('br-map', la, lo);
        Toast.success('Location', 'GPS coordinates captured');
      },
      () => Toast.error('Error', 'Could not get location')
    );
  },

  editBranch(id) {
    const b = this._branches.find(x => x.id === id);
    if (!b) return Toast.error('Error', 'Branch not found');
    this.editingId = id;
    document.querySelector('#branch-modal .modal-title').textContent = 'Edit Branch';
    document.querySelector('#branch-modal .modal-footer .btn-primary').textContent = 'Update Branch';
    document.getElementById('br-name').value    = b.name || '';
    document.getElementById('br-code').value    = b.code || '';
    document.getElementById('br-city').value    = b.city || '';
    document.getElementById('br-address').value = b.address || '';
    document.getElementById('br-lat').value     = b.latitude || '';
    document.getElementById('br-lng').value     = b.longitude || '';
    document.getElementById('br-phone').value   = b.phone || '';
    document.getElementById('br-email').value   = b.email || '';
    document.getElementById('branch-modal').classList.add('open');
    this._mountMap();
  },

  async save() {
    const name = document.getElementById('br-name').value;
    if (!name) return Toast.error('Error', 'Branch name is required');
    const body = {
      name,
      code:      document.getElementById('br-code').value || null,
      city:      document.getElementById('br-city').value || null,
      address:   document.getElementById('br-address').value || null,
      latitude:  document.getElementById('br-lat').value || null,
      longitude: document.getElementById('br-lng').value || null,
      phone:     document.getElementById('br-phone').value || null,
      email:     document.getElementById('br-email').value || null,
    };
    const res = this.editingId
      ? await API.put(`/branches/${this.editingId}`, body)
      : await API.post('/branches', body);
    if (res?.success) {
      Toast.success(this.editingId ? 'Branch Updated' : 'Branch Added', name);
      this.editingId = null;
      this.closeModal();
      await this.loadData();
    }
  },

  async deactivate(id) {
    if (!confirm('Deactivate this branch?')) return;
    const res = await API.delete(`/branches/${id}`);
    if (res?.success) { Toast.success('Deactivated', res.message); await this.loadData(); }
  },
};

const DepartmentsModule = {
  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Departments</h1>
          <p class="page-subtitle">Organize your workforce into departments</p>
        </div>
        <button class="btn btn-primary" onclick="DepartmentsModule.openModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> Add Department
        </button>
      </div>
      <div id="dept-grid" class="grid-3">
        <div class="loading-state" style="grid-column:1/-1"><div class="spinner"></div></div>
      </div>
      <div class="modal-overlay" id="dept-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Add Department</span>
            <button class="modal-close" onclick="DepartmentsModule.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-group">
              <label class="form-label">Department Name <span class="required">*</span></label>
              <input type="text" id="dt-name" class="form-control" placeholder="Engineering">
            </div>
            <div class="form-group">
              <label class="form-label">Code</label>
              <input type="text" id="dt-code" class="form-control" placeholder="ENG">
            </div>
            <div class="form-group">
              <label class="form-label">Branch</label>
              <select id="dt-branch" class="form-control"><option value="">All Branches</option></select>
            </div>
            <div class="form-group">
              <label class="form-label">Description</label>
              <textarea id="dt-desc" class="form-control" rows="2" style="resize:vertical"></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="DepartmentsModule.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="DepartmentsModule.save()">Save</button>
          </div>
        </div>
      </div>`;
    safeIcons();
    await this.loadData();
  },

  async loadData() {
    const [dRes, bRes] = await Promise.all([API.get('/departments'), API.get('/branches')]);
    if (bRes?.success) {
      const opts = bRes.data.map(b => `<option value="${b.id}">${Utils.esc(b.name)}</option>`).join('');
      const el = document.getElementById('dt-branch');
      if (el) el.innerHTML += opts;
    }
    if (!dRes?.success) return;
    const grid = document.getElementById('dept-grid');
    if (!dRes.data.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1">
        <div class="empty-state-icon">📁</div><h3>No departments yet</h3></div>`;
      return;
    }
    const colors = ['blue','green','yellow','red','purple'];
    grid.innerHTML = dRes.data.map((d, i) => `
      <div class="card">
        <div class="card-body">
          <div class="flex items-center justify-between mb-3">
            <div class="stat-icon ${colors[i % colors.length]}" style="width:42px;height:42px">
              <i data-lucide="folder-open" style="width:20px;height:20px"></i>
            </div>
            <span class="badge badge-primary">${d.employee_count} staff</span>
          </div>
          <h3 style="font-weight:700;margin-bottom:4px">${Utils.esc(d.name)}</h3>
          ${d.code ? `<span class="badge badge-leave">${Utils.esc(d.code)}</span>` : ''}
          ${d.branch_name ? `<p class="text-sm text-muted mt-2">📍 ${Utils.esc(d.branch_name)}</p>` : ''}
          ${d.description ? `<p class="text-sm text-muted mt-2">${d.description}</p>` : ''}
        </div>
      </div>`).join('');
    safeIcons();
  },

  openModal()  { document.getElementById('dept-modal').classList.add('open'); },
  closeModal() { document.getElementById('dept-modal').classList.remove('open'); },

  async save() {
    const name = document.getElementById('dt-name').value;
    if (!name) return Toast.error('Error', 'Department name is required');
    const res = await API.post('/departments', {
      name,
      code:        document.getElementById('dt-code').value || null,
      branch_id:   document.getElementById('dt-branch').value || null,
      description: document.getElementById('dt-desc').value || null,
    });
    if (res?.success) { Toast.success('Department Added', name); this.closeModal(); await this.loadData(); }
  },
};
