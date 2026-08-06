// SmartAttend — Scheduled Reports Module
// v1

const ScheduledReportsModule = {
  validTypes: ['daily','late','absentee','overtime','leave'],

  render() {
    document.getElementById('page-content').innerHTML = `
      <div style="max-width:900px;margin:0 auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <p class="text-muted text-sm" style="margin:0">Automatically email attendance reports on a schedule.</p>
          <button class="btn btn-primary btn-sm" onclick="ScheduledReportsModule.openForm()">
            <i data-lucide="plus" style="width:14px;height:14px;margin-right:4px"></i>New Schedule
          </button>
        </div>
        <div id="sr-list"><div class="loading-state"><div class="spinner"></div><p>Loading…</p></div></div>
      </div>`;
    safeIcons();
    this.load();
  },

  _reports: [],

  async load() {
    const r = await API.get('/scheduled-reports');
    if (!r?.success) { document.getElementById('sr-list').innerHTML = '<p class="text-muted">Failed to load.</p>'; return; }
    this.validTypes = r.data.valid_types || this.validTypes;
    this._reports = r.data.reports || [];
    if (!this._reports.length) {
      document.getElementById('sr-list').innerHTML = '<p class="text-muted" style="text-align:center;padding:40px">No scheduled reports. Create one to automate email delivery.</p>';
      return;
    }
    document.getElementById('sr-list').innerHTML = `
      <div class="table-wrapper">
        <table class="table">
          <thead><tr><th>Name</th><th>Type</th><th>Schedule</th><th>Recipients</th><th>Status</th><th></th></tr></thead>
          <tbody>${this._reports.map(s => this._row(s)).join('')}</tbody>
        </table>
      </div>`;
  },

  _row(s) {
    const recips = JSON.parse(s.recipients || '[]');
    const freq = s.frequency === 'weekly'  ? `Weekly (day ${s.day_of_week})` :
                 s.frequency === 'monthly' ? `Monthly (day ${s.day_of_month})` : 'Daily';
    return `<tr>
      <td><strong>${Utils.esc(s.name)}</strong></td>
      <td>${Utils.esc(s.report_type)}</td>
      <td>${Utils.esc(freq)} at ${Utils.esc(s.send_time?.slice(0, 5) || '')}</td>
      <td><small class="text-muted">${recips.map(e => Utils.esc(e)).join('<br>')}</small></td>
      <td><span class="badge ${s.is_active ? 'badge-success' : 'badge-secondary'}">${s.is_active ? 'Active' : 'Paused'}</span></td>
      <td style="white-space:nowrap">
        <button class="btn btn-xs btn-secondary" onclick="ScheduledReportsModule.toggle(${s.id},${s.is_active})">${s.is_active ? 'Pause' : 'Resume'}</button>
        <button class="btn btn-xs btn-secondary" onclick="ScheduledReportsModule.openForm(${s.id})" style="margin-left:4px">Edit</button>
        <button class="btn btn-xs btn-danger" onclick="ScheduledReportsModule.del(${s.id})" style="margin-left:4px">Delete</button>
      </td>
    </tr>`;
  },

  async toggle(id, active) {
    const r = await API.put(`/scheduled-reports/${id}`, { is_active: active ? 0 : 1 });
    if (r?.success) { Toast.success('Updated', ''); this.load(); }
  },

  async del(id) {
    if (!confirm('Delete this scheduled report?')) return;
    const r = await API.delete(`/scheduled-reports/${id}`);
    if (r?.success) { Toast.success('Deleted', ''); this.load(); }
  },

  openForm(id = null) {
    const sr = id ? (this._reports.find(s => s.id === id) || null) : null;
    const recips = sr ? JSON.parse(sr.recipients || '[]').join(', ') : '';

    Modal.show(`
      <h3 style="margin-bottom:16px">${sr ? 'Edit' : 'New'} Scheduled Report</h3>
      <form id="sr-form" onsubmit="ScheduledReportsModule.save(event, ${id || 'null'})">
        <div class="form-group">
          <label class="form-label">Name *</label>
          <input class="form-control" id="sr-name" required maxlength="100" value="${Utils.esc(sr?.name || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Report Type *</label>
          <select class="form-control" id="sr-type">
            ${this.validTypes.map(t => `<option value="${Utils.esc(t)}" ${sr?.report_type === t ? 'selected' : ''}>${Utils.esc(t)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label class="form-label">Frequency *</label>
          <select class="form-control" id="sr-freq" onchange="ScheduledReportsModule.onFreqChange()">
            ${['daily','weekly','monthly'].map(f => `<option value="${Utils.esc(f)}" ${sr?.frequency === f ? 'selected' : ''}>${Utils.esc(f)}</option>`).join('')}
          </select>
        </div>
        <div id="sr-dow-row" class="form-group" style="display:none">
          <label class="form-label">Day of Week <small>(1=Mon … 7=Sun)</small></label>
          <input type="number" class="form-control" id="sr-dow" min="1" max="7" value="${sr?.day_of_week || 1}">
        </div>
        <div id="sr-dom-row" class="form-group" style="display:none">
          <label class="form-label">Day of Month <small>(1–28)</small></label>
          <input type="number" class="form-control" id="sr-dom" min="1" max="28" value="${sr?.day_of_month || 1}">
        </div>
        <div class="form-group">
          <label class="form-label">Send Time *</label>
          <input type="time" class="form-control" id="sr-time" value="${Utils.esc(sr?.send_time?.slice(0, 5) || '08:00')}" required>
        </div>
        <div class="form-group">
          <label class="form-label">Recipients * <small>(comma-separated emails)</small></label>
          <input class="form-control" id="sr-recipients" value="${Utils.esc(recips)}" placeholder="hr@company.com, ceo@company.com" required>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">Save</button>
        </div>
      </form>
    `);
    this.onFreqChange();
  },

  onFreqChange() {
    const freq = document.getElementById('sr-freq')?.value;
    const dowRow = document.getElementById('sr-dow-row');
    const domRow = document.getElementById('sr-dom-row');
    if (dowRow) dowRow.style.display = freq === 'weekly'  ? '' : 'none';
    if (domRow) domRow.style.display = freq === 'monthly' ? '' : 'none';
  },

  async save(e, id) {
    e.preventDefault();
    const freq = document.getElementById('sr-freq').value;
    const recipients = document.getElementById('sr-recipients').value
      .split(',').map(s => s.trim()).filter(s => s.includes('@'));
    if (!recipients.length) { Toast.warning('No recipients', 'Enter at least one valid email address.'); return; }
    const body = {
      name:         document.getElementById('sr-name').value.trim(),
      report_type:  document.getElementById('sr-type').value,
      frequency:    freq,
      day_of_week:  freq === 'weekly'  ? parseInt(document.getElementById('sr-dow').value, 10) : null,
      day_of_month: freq === 'monthly' ? parseInt(document.getElementById('sr-dom').value, 10) : null,
      send_time:    document.getElementById('sr-time').value + ':00',
      recipients,
    };
    const r = id ? await API.put(`/scheduled-reports/${id}`, body) : await API.post('/scheduled-reports', body);
    if (r?.success) { Modal.hide(); Toast.success(id ? 'Updated' : 'Scheduled report created', ''); this.load(); }
  },
};
