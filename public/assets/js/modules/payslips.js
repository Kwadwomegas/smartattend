// SmartAttend — Payslips Module
// v1

const PayslipsModule = {
  isHR: false,

  render() {
    const role = AuthModule.getUser()?.role || '';
    this.isHR = ['org_admin','super_admin','hr_manager'].includes(role);
    const content = document.getElementById('page-content');
    content.innerHTML = `
      <div style="max-width:1000px;margin:0 auto">
        ${this.isHR ? `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <div></div>
          <button class="btn btn-primary btn-sm" onclick="PayslipsModule.openUpload()">
            <i data-lucide="upload" style="width:14px;height:14px;margin-right:4px"></i>Upload Payslip
          </button>
        </div>` : '<p class="text-muted text-sm" style="margin-bottom:12px">Your payslips uploaded by HR appear here.</p>'}
        <div id="ps-list"><div class="loading-state"><div class="spinner"></div><p>Loading…</p></div></div>
      </div>`;
    safeIcons();
    this.load();
  },

  async load() {
    const r = await API.get('/payslips?page=1&limit=50');
    if (!r?.success) { document.getElementById('ps-list').innerHTML = '<p class="text-muted">Failed to load payslips.</p>'; return; }
    const list = r.data.payslips || [];
    if (!list.length) {
      document.getElementById('ps-list').innerHTML = '<p class="text-muted" style="text-align:center;padding:40px">No payslips found.</p>';
      return;
    }
    document.getElementById('ps-list').innerHTML = `
      <div class="table-wrapper">
        <table class="table">
          <thead><tr>
            ${this.isHR ? '<th>Employee</th>' : ''}
            <th>Period</th><th>File</th><th>Uploaded</th><th></th>
          </tr></thead>
          <tbody>${list.map(p => this._row(p)).join('')}</tbody>
        </table>
      </div>`;
    safeIcons();
  },

  _row(p) {
    const size = p.file_size ? `(${Math.round(p.file_size / 1024)}KB)` : '';
    const token = API.getToken() || '';
    const dlUrl = `/Attendance/api/index.php?_path=/payslips/${p.id}/download&_token=${encodeURIComponent(token)}`;
    return `<tr>
      ${this.isHR ? `<td><strong>${Utils.esc(p.employee_name || '')}</strong><br><small class="text-muted">${Utils.esc(p.staff_id || '')}</small></td>` : ''}
      <td><strong>${Utils.esc(p.period_label)}</strong><br><small class="text-muted">${Utils.esc(p.period_start)} – ${Utils.esc(p.period_end)}</small></td>
      <td><i data-lucide="file-text" style="width:14px;height:14px;margin-right:4px;color:#4F6CF7"></i>${Utils.esc(p.file_name)} <span class="text-muted">${Utils.esc(size)}</span></td>
      <td>${Utils.esc(p.created_at?.slice(0, 10) || '')}</td>
      <td style="white-space:nowrap">
        <a href="${Utils.esc(dlUrl)}" target="_blank" class="btn btn-xs btn-secondary">
          <i data-lucide="download" style="width:12px;height:12px"></i> Download
        </a>
        ${this.isHR ? `<button class="btn btn-xs btn-danger" onclick="PayslipsModule.del(${p.id})" style="margin-left:4px">Delete</button>` : ''}
      </td>
    </tr>`;
  },

  async del(id) {
    if (!confirm('Delete this payslip? The file will be permanently removed.')) return;
    const r = await API.delete(`/payslips/${id}`);
    if (r?.success) { Toast.success('Deleted', ''); this.load(); }
  },

  openUpload() {
    Modal.show(`
      <h3 style="margin-bottom:16px">Upload Payslip</h3>
      <form id="ps-upload-form" onsubmit="PayslipsModule.upload(event)">
        <div class="form-group">
          <label class="form-label">Employee *</label>
          <select class="form-control" id="ps-emp-id" required>
            <option value="">— loading employees —</option>
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Period Label * <small>(e.g. June 2026)</small></label>
          <input class="form-control" id="ps-period-label" required placeholder="June 2026">
        </div>
        <div class="form-group" style="display:flex;gap:8px">
          <div style="flex:1">
            <label class="form-label">Period Start *</label>
            <input type="date" class="form-control" id="ps-period-start" required>
          </div>
          <div style="flex:1">
            <label class="form-label">Period End *</label>
            <input type="date" class="form-control" id="ps-period-end" required>
          </div>
        </div>
        <div class="form-group">
          <label class="form-label">PDF File * <small>(max 10 MB)</small></label>
          <input type="file" class="form-control" id="ps-file" accept=".pdf" required>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm" id="ps-submit-btn">Upload</button>
        </div>
      </form>
    `);
    API.get('/employees?is_active=1&limit=500').then(r => {
      const sel = document.getElementById('ps-emp-id');
      if (!sel || !r?.success) return;
      sel.innerHTML = '<option value="">— select employee —</option>' +
        (r.data.employees || []).map(e =>
          `<option value="${e.id}">${Utils.esc(e.first_name + ' ' + e.last_name)} (${Utils.esc(e.staff_id || '')})</option>`
        ).join('');
    });
  },

  async upload(e) {
    e.preventDefault();
    const btn = document.getElementById('ps-submit-btn');
    btn.disabled = true; btn.textContent = 'Uploading…';
    const fd = new FormData();
    fd.append('employee_id',   document.getElementById('ps-emp-id').value);
    fd.append('period_label',  document.getElementById('ps-period-label').value);
    fd.append('period_start',  document.getElementById('ps-period-start').value);
    fd.append('period_end',    document.getElementById('ps-period-end').value);
    fd.append('file',          document.getElementById('ps-file').files[0]);
    const r = await API.upload('/payslips', fd);
    btn.disabled = false; btn.textContent = 'Upload';
    if (r?.success) { Modal.hide(); Toast.success('Payslip uploaded', ''); this.load(); }
  },
};
