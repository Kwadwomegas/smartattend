// SmartAttend — Announcements Module
// v1

const AnnouncementsModule = {
  isManager: false,
  page: 1,
  limit: 20,

  render() {
    const role = AuthModule.getUser()?.role || '';
    this.isManager = ['org_admin','super_admin','hr_manager'].includes(role);
    const content = document.getElementById('page-content');
    content.innerHTML = `
      <div style="max-width:900px;margin:0 auto">
        ${this.isManager ? `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <div></div>
          <button class="btn btn-primary btn-sm" onclick="AnnouncementsModule.openForm()">
            <i data-lucide="plus" style="width:14px;height:14px;margin-right:4px"></i>New Announcement
          </button>
        </div>` : ''}
        <div id="ann-list"><div class="loading-state"><div class="spinner"></div><p>Loading…</p></div></div>
      </div>`;
    safeIcons();
    this.load();
  },

  async load() {
    const manage = this.isManager ? '&manage=1' : '';
    const data = await API.get(`/announcements?page=${this.page}&limit=${this.limit}${manage}`);
    if (!data?.success) { document.getElementById('ann-list').innerHTML = '<p class="text-muted">Failed to load announcements.</p>'; return; }
    const list = data.data.announcements || [];
    if (!list.length) {
      document.getElementById('ann-list').innerHTML = '<p class="text-muted" style="text-align:center;padding:40px">No announcements found.</p>';
      return;
    }
    document.getElementById('ann-list').innerHTML = list.map(a => this._card(a)).join('');
    safeIcons();
  },

  _priorityBadge(p) {
    const map = { urgent: 'badge-danger', high: 'badge-warning', normal: 'badge-secondary' };
    return `<span class="badge ${map[p] || 'badge-secondary'}">${Utils.esc(p)}</span>`;
  },

  _card(a) {
    const read = a.is_read > 0;
    const expired = a.expires_at && new Date(a.expires_at) < new Date();
    const borderColor = a.priority === 'urgent' ? '#ef4444' : a.priority === 'high' ? '#f59e0b' : '#4F6CF7';
    return `
    <div class="card mb-3" style="border-left:4px solid ${borderColor};${read ? 'opacity:.8' : ''}">
      <div class="card-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
          <div style="flex:1">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px">
              ${this._priorityBadge(a.priority)}
              ${expired ? '<span class="badge badge-secondary">Expired</span>' : ''}
              ${!read && !this.isManager ? '<span class="badge" style="background:#4F6CF7;color:#fff">New</span>' : ''}
              <strong style="font-size:1rem">${Utils.esc(a.title)}</strong>
            </div>
            <p style="margin:0 0 8px;color:var(--text-secondary);white-space:pre-line">${Utils.esc(a.body)}</p>
            <small class="text-muted">
              Posted by ${Utils.esc(a.poster_name || 'HR')} &bull;
              ${Utils.esc(a.created_at?.slice(0, 10) || '')}
              ${a.expires_at ? ` &bull; Expires ${Utils.esc(a.expires_at)}` : ''}
            </small>
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0">
            ${!read && !this.isManager ? `<button class="btn btn-xs btn-secondary" onclick="AnnouncementsModule.markRead(${Utils.esc(a.id)})">Mark Read</button>` : ''}
            ${this.isManager ? `
              <button class="btn btn-xs btn-secondary" onclick="AnnouncementsModule.openForm(${a.id})">Edit</button>
              <button class="btn btn-xs btn-danger" onclick="AnnouncementsModule.del(${a.id})">Delete</button>
            ` : ''}
          </div>
        </div>
      </div>
    </div>`;
  },

  async markRead(id) {
    await API.post(`/announcements/${id}/read`, {});
    this.load();
  },

  async del(id) {
    if (!confirm('Delete this announcement?')) return;
    const r = await API.delete(`/announcements/${id}`);
    if (r?.success) { Toast.success('Deleted', ''); this.load(); }
  },

  // Store loaded announcements for edit pre-fill
  _data: [],

  async openForm(id = null) {
    const roles = ['employee','supervisor','hr_manager','org_admin','super_admin'];
    let ann = null;
    if (id) {
      const r = await API.get(`/announcements?manage=1&limit=200`);
      ann = r?.data?.announcements?.find(a => a.id === id) || null;
    }
    const savedRoles = ann?.target_roles ? JSON.parse(ann.target_roles) : [];
    const roleOpts = roles.map(r =>
      `<label style="display:inline-flex;align-items:center;gap:4px;margin-right:10px">
        <input type="checkbox" name="target_roles" value="${Utils.esc(r)}" ${savedRoles.includes(r) ? 'checked' : ''}>
        ${Utils.esc(r.replace(/_/g, ' '))}
      </label>`
    ).join('');

    Modal.show(`
      <h3 style="margin-bottom:16px">${ann ? 'Edit' : 'New'} Announcement</h3>
      <form id="ann-form" onsubmit="AnnouncementsModule.save(event, ${id || 'null'})">
        <div class="form-group">
          <label class="form-label">Title *</label>
          <input class="form-control" id="ann-title" required maxlength="200" value="${Utils.esc(ann?.title || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Body *</label>
          <textarea class="form-control" id="ann-body" rows="5" required>${Utils.esc(ann?.body || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label">Priority</label>
          <select class="form-control" id="ann-priority">
            ${['normal','high','urgent'].map(p => `<option value="${Utils.esc(p)}" ${ann?.priority === p ? 'selected' : ''}>${Utils.esc(p)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Target Roles <small>(leave all unchecked = all roles)</small></label>
          <div id="ann-roles">${roleOpts}</div>
        </div>
        <div class="form-group">
          <label class="form-label">Expires On (optional)</label>
          <input type="date" class="form-control" id="ann-expires" value="${Utils.esc(ann?.expires_at || '')}">
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>
    `);
  },

  async save(e, id) {
    e.preventDefault();
    const checkedRoles = [...document.querySelectorAll('#ann-roles input[name="target_roles"]:checked')].map(x => x.value);
    const body = {
      title:        document.getElementById('ann-title').value.trim(),
      body:         document.getElementById('ann-body').value.trim(),
      priority:     document.getElementById('ann-priority').value,
      target_roles: checkedRoles.length ? checkedRoles : null,
      expires_at:   document.getElementById('ann-expires').value || null,
    };
    const r = id ? await API.put(`/announcements/${id}`, body) : await API.post('/announcements', body);
    if (r?.success) { Modal.hide(); Toast.success(id ? 'Updated' : 'Announcement posted', ''); this.load(); }
  },
};
