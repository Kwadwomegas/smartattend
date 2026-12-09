// SmartAttend — Attendance Terminals (Hikvision face terminals)
// v1 — HR / admin page: register terminals, get the push URL, review scans.

const DevicesModule = {
  _devices: [],
  _branches: [],
  _tab: 'devices',

  DIRECTION_LABELS: {
    auto:     'Automatic — first scan in, later scans out',
    in_only:  'Clock-in only (entrance terminal)',
    out_only: 'Clock-out only (exit terminal)',
    key:      'Use the In/Out key pressed on the terminal',
  },

  RESULT_LABELS: {
    check_in: ['Clock-in', 'badge-present'], check_out: ['Clock-out', 'badge-present'],
    break_start: ['Break start', 'badge-warning'], break_end: ['Break end', 'badge-warning'],
    duplicate: ['Repeat', 'badge-secondary'], ignored: ['Ignored', 'badge-secondary'],
    unknown_person: ['Unknown person', 'badge-absent'], on_leave: ['On leave', 'badge-warning'],
    out_of_window: ['Too old', 'badge-warning'], error: ['Error', 'badge-absent'],
  },

  render() {
    document.getElementById('page-content').innerHTML = `
      <div style="max-width:1000px;margin:0 auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;gap:10px;flex-wrap:wrap">
          <p class="text-muted text-sm" style="margin:0">Face terminals send each scan here. Staff can clock in with the app <em>or</em> a terminal.</p>
          <button class="btn btn-primary btn-sm" onclick="DevicesModule.openForm()">
            <i data-lucide="plus" style="width:14px;height:14px;margin-right:4px"></i>Add Terminal
          </button>
        </div>
        <div style="display:flex;gap:6px;margin-bottom:14px">
          <button class="btn btn-sm ${this._tab === 'devices' ? 'btn-primary' : 'btn-secondary'}" onclick="DevicesModule.switchTab('devices')">Terminals</button>
          <button class="btn btn-sm ${this._tab === 'review' ? 'btn-primary' : 'btn-secondary'}" onclick="DevicesModule.switchTab('review')">
            Needs review <span id="dev-review-count"></span></button>
          <button class="btn btn-sm ${this._tab === 'flagged' ? 'btn-primary' : 'btn-secondary'}" onclick="DevicesModule.switchTab('flagged')">Flagged scans</button>
        </div>
        <div id="dev-body"><div class="loading-state"><div class="spinner"></div><p>Loading…</p></div></div>
      </div>`;
    safeIcons();
    this.load();
  },

  switchTab(tab) { this._tab = tab; this.render(); },

  async load() {
    const [r, b] = await Promise.all([API.get('/devices'), this._branches.length ? null : API.get('/branches')]);
    if (b?.success) this._branches = b.data || [];
    if (!r?.success) { document.getElementById('dev-body').innerHTML = '<p class="text-muted">Failed to load terminals.</p>'; return; }
    this._devices = r.data.devices || [];
    const review = this._devices.reduce((n, d) => n + (+d.needs_review || 0), 0);
    const rc = document.getElementById('dev-review-count');
    if (rc && review) rc.innerHTML = `<span class="badge badge-absent" style="margin-left:4px">${review}</span>`;

    if (this._tab === 'devices') return this._renderDevices(r.data.offline_after_minutes);
    return this.loadEvents(this._tab === 'flagged' ? '/device-events?status=flagged' : '/device-events?status=review');
  },

  _renderDevices(offlineMins) {
    const el = document.getElementById('dev-body');
    if (!this._devices.length) {
      el.innerHTML = `<div class="card"><div class="card-body" style="text-align:center;padding:40px">
        <p style="margin-bottom:6px"><strong>No terminals yet.</strong></p>
        <p class="text-muted text-sm" style="margin:0">Add a terminal to get the push URL to enter on the device
        (Configuration → Network → Network Service → HTTP Listening).</p></div></div>`;
      return;
    }
    el.innerHTML = this._devices.map(d => this._card(d, offlineMins)).join('');
    safeIcons();
  },

  _card(d, offlineMins) {
    const state = !+d.is_active ? ['Disabled', '#94a3b8']
      : d.online ? ['Online', '#22c55e']
      : d.last_seen_at ? [`Quiet — no contact for ${offlineMins}+ min`, '#f59e0b']
      : ['Waiting for first contact', '#f59e0b'];
    return `
    <div class="card mb-3"><div class="card-body">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap">
        <div style="flex:1;min-width:220px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
            <span style="width:8px;height:8px;border-radius:50%;background:${state[1]};display:inline-block"></span>
            <strong>${Utils.esc(d.name)}</strong>
            <span class="text-xs text-muted">${Utils.esc(state[0])}</span>
            ${+d.needs_review ? `<span class="badge badge-absent">${+d.needs_review} to review</span>` : ''}
          </div>
          <div class="text-sm text-muted" style="line-height:1.6">
            ${Utils.esc(d.model || '')} · ${d.branch_name ? Utils.esc(d.branch_name) : 'No branch'} ·
            ${Utils.esc(this.DIRECTION_LABELS[d.direction_mode] || d.direction_mode)}<br>
            Last contact: ${d.last_seen_at ? Utils.esc(Utils.timeAgo(d.last_seen_at)) : 'never'}
            ${d.last_ip ? ` from ${Utils.esc(d.last_ip)}` : ''} · Scans today: <strong>${+d.scans_today}</strong>
            ${d.mac_address ? ` · MAC ${Utils.esc(d.mac_address)}` : ''} · URL ends …${Utils.esc(d.ingest_token_hint || '')}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button class="btn btn-xs btn-secondary" onclick="DevicesModule.showEvents(${d.id})">Scans</button>
          <button class="btn btn-xs btn-secondary" onclick="DevicesModule.showReport(${d.id})">Report</button>
          <button class="btn btn-xs btn-secondary" onclick="DevicesModule.openForm(${d.id})">Edit</button>
          <button class="btn btn-xs btn-secondary" onclick="DevicesModule.rotate(${d.id})">New push URL</button>
          <button class="btn btn-xs btn-secondary" onclick="DevicesModule.toggle(${d.id}, ${+d.is_active})">${+d.is_active ? 'Disable' : 'Enable'}</button>
          <button class="btn btn-xs btn-danger" onclick="DevicesModule.del(${d.id})">Delete</button>
        </div>
      </div>
    </div></div>`;
  },

  // ── Scan lists ───────────────────────────────────────────

  async showEvents(id) {
    this._tab = 'device-' + id;
    const d = this._devices.find(x => x.id === id);
    document.getElementById('dev-body').innerHTML = `
      <button class="btn btn-ghost btn-sm" style="margin-bottom:8px" onclick="DevicesModule.switchTab('devices')">← All terminals</button>
      <h4 style="margin:0 0 10px">${Utils.esc(d?.name || 'Terminal')} — recent scans</h4>
      <div id="dev-events"></div>`;
    this.loadEvents(`/devices/${id}/events`, 'dev-events');
  },

  async loadEvents(url, target = 'dev-body', page = 1) {
    const el = document.getElementById(target);
    el.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
    const r = await API.get(url + (url.includes('?') ? '&' : '?') + 'page=' + page);
    if (!r?.success) { el.innerHTML = '<p class="text-muted">Failed to load scans.</p>'; return; }
    const rows = r.data || [];
    if (!rows.length) { el.innerHTML = '<p class="text-muted" style="text-align:center;padding:30px">Nothing here.</p>'; return; }
    const pg = r.pagination || {};
    el.innerHTML = `
      <div class="table-wrapper"><table class="table">
        <thead><tr><th>Scan time</th><th>Terminal</th><th>Person</th><th>Result</th><th>Detail</th><th></th></tr></thead>
        <tbody>${rows.map(ev => this._eventRow(ev)).join('')}</tbody>
      </table></div>
      ${pg.last_page > 1 ? `<div style="display:flex;gap:6px;justify-content:flex-end;margin-top:8px">
        ${page > 1 ? `<button class="btn btn-xs btn-secondary" onclick="DevicesModule.loadEvents('${url}','${target}',${page - 1})">Prev</button>` : ''}
        <span class="text-sm text-muted">Page ${page} / ${pg.last_page}</span>
        ${page < pg.last_page ? `<button class="btn btn-xs btn-secondary" onclick="DevicesModule.loadEvents('${url}','${target}',${page + 1})">Next</button>` : ''}
      </div>` : ''}`;
    safeIcons();
  },

  _eventRow(ev) {
    const [label, cls] = this.RESULT_LABELS[ev.result] || [ev.result, 'badge-secondary'];
    const who = ev.first_name
      ? `${Utils.esc(ev.first_name + ' ' + ev.last_name)} <span class="text-muted text-xs">${Utils.esc(ev.staff_id || '')}</span>`
      : `<span class="text-muted">Employee No ${Utils.esc(ev.employee_no || '—')}</span>`;
    const actions = [];
    if (+ev.has_snapshot) actions.push(`<button class="btn btn-xs btn-secondary" onclick="DevicesModule.viewPhoto(${ev.id})">Photo</button>`);
    if (ev.result === 'unknown_person') actions.push(`<button class="btn btn-xs btn-primary" onclick="DevicesModule.openAssign(${ev.id}, '${Utils.jsArg(ev.employee_no || '')}')">Assign</button>`);
    if (['out_of_window', 'error', 'on_leave'].includes(ev.result)) actions.push(`<button class="btn btn-xs btn-secondary" onclick="DevicesModule.reprocess(${ev.id})">Apply anyway</button>`);
    return `<tr>
      <td class="text-sm">${ev.event_time ? Utils.esc(Utils.formatDateTime(ev.event_time)) : '—'}</td>
      <td class="text-sm">${Utils.esc(ev.device_name)}</td>
      <td class="text-sm">${who}</td>
      <td><span class="badge ${cls}">${label}</span>${+ev.flagged ? ' <span title="Flagged for review">⚠</span>' : ''}</td>
      <td class="text-sm text-muted" style="max-width:280px">${Utils.esc(ev.result_detail || '')}</td>
      <td style="white-space:nowrap">${actions.join(' ')}</td>
    </tr>`;
  },

  // Photo endpoint needs the auth header, so fetch it as a blob instead of <img src>.
  async viewPhoto(eventId) {
    try {
      const res = await fetch(API.buildUrl(`/device-events/${eventId}/snapshot`),
        { headers: { Authorization: 'Bearer ' + API.getToken() } });
      if (!res.ok) { Toast.error('No photo', 'This photo was deleted or is unavailable.'); return; }
      const url = URL.createObjectURL(await res.blob());
      Modal.show(`
        <h3 style="margin-bottom:10px">Scan photo</h3>
        <img src="${url}" alt="Photo taken by the terminal at the scan" style="max-width:100%;border-radius:8px;display:block;margin:0 auto">
        <p class="text-xs text-muted" style="margin-top:8px">Viewing is recorded in the audit log.</p>
        <div style="display:flex;justify-content:flex-end;margin-top:10px">
          <button class="btn btn-secondary btn-sm" onclick="Modal.hide()">Close</button></div>`);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (_) { Toast.error('No photo', 'Could not load the photo.'); }
  },

  // ── Reconciliation report ────────────────────────────────

  async showReport(id, from = '', to = '') {
    this._tab = 'device-' + id;
    const d  = this._devices.find(x => x.id === id);
    const el = document.getElementById('dev-body');
    el.innerHTML = '<div class="loading-state"><div class="spinner"></div></div>';
    const q = new URLSearchParams(Object.entries({ from, to }).filter(([, v]) => v)).toString();
    const r = await API.get(`/devices/${id}/reconciliation${q ? '?' + q : ''}`);
    if (!r?.success) { el.innerHTML = '<p class="text-muted">Failed to load the report.</p>'; return; }
    const x = r.data;
    const rows = x.days.map(day => `<tr>
      <td class="text-sm">${Utils.esc(Utils.formatDate ? Utils.formatDate(day.date) : day.date)}</td>
      <td>${day.received}</td><td>${day.applied}</td><td>${day.breaks}</td><td>${day.repeats}</td>
      <td>${day.on_leave}</td><td>${day.ignored}</td>
      <td>${day.needs_review ? `<span class="badge badge-warning">${day.needs_review}</span>` : 0}</td></tr>`).join('');
    const gaps = x.missing_count
      ? `<div class="card" style="border-left:4px solid var(--warning);margin-top:14px"><div class="card-body">
           <strong>${x.missing_count} scan(s) never reached the server</strong>
           <div class="text-sm text-muted" style="margin:4px 0 8px">${Utils.esc(x.note)}</div>
           <div class="text-sm">Missing serial numbers: ${x.missing.map(g => g.from === g.to ? g.from : `${g.from}–${g.to}`).join(', ')}</div>
         </div></div>`
      : `<p class="text-sm text-muted" style="margin-top:12px">✓ No gaps in the terminal's scan numbers — every scan it recorded in this period arrived.</p>`;
    el.innerHTML = `
      <button class="btn btn-ghost btn-sm" style="margin-bottom:8px" onclick="DevicesModule.switchTab('devices')">← All terminals</button>
      <h4 style="margin:0 0 10px">${Utils.esc(d?.name || 'Terminal')} — scan report</h4>
      <div style="display:flex;gap:8px;align-items:end;flex-wrap:wrap;margin-bottom:12px">
        <div><label class="form-label text-xs">From</label><input type="date" class="form-control" id="dev-rep-from" value="${x.from}"></div>
        <div><label class="form-label text-xs">To</label><input type="date" class="form-control" id="dev-rep-to" value="${x.to}"></div>
        <button class="btn btn-secondary btn-sm" onclick="DevicesModule.showReport(${id}, document.getElementById('dev-rep-from').value, document.getElementById('dev-rep-to').value)">Show</button>
      </div>
      ${rows ? `<div class="table-wrapper"><table class="table">
        <thead><tr><th>Day</th><th>Received</th><th>Clock in/out</th><th>Breaks</th><th>Repeats</th><th>On leave</th><th>Ignored</th><th>Needs review</th></tr></thead>
        <tbody>${rows}</tbody></table></div>` : '<p class="text-muted">No scans in this period.</p>'}
      ${gaps}`;
  },

  async reprocess(eventId) {
    if (!confirm('Apply this scan to attendance now?')) return;
    const r = await API.post(`/device-events/${eventId}/reprocess`, {});
    if (r?.success) { Toast.success('Done', r.message || ''); this.load(); }
  },

  async openAssign(eventId, empNo) {
    Modal.show(`
      <h3 style="margin-bottom:10px">Assign scan to an employee</h3>
      <p class="text-sm text-muted">The terminal reported Employee No <strong>${Utils.esc(empNo || '—')}</strong>, which matches no active staff ID.</p>
      <div class="form-group"><label class="form-label">Employee</label>
        <select class="form-control" id="dev-assign-emp"><option value="">Loading…</option></select></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
        <button class="btn btn-primary btn-sm" onclick="DevicesModule.assign(${eventId})">Assign &amp; apply</button>
      </div>`);
    const r = await API.get('/employees?is_active=1&limit=500');
    const sel = document.getElementById('dev-assign-emp');
    if (sel && r?.success) {
      sel.innerHTML = '<option value="">— select employee —</option>' + (r.data.employees || []).map(e =>
        `<option value="${e.id}">${Utils.esc(e.first_name + ' ' + e.last_name)} (${Utils.esc(e.staff_id || '')})</option>`).join('');
    }
  },

  async assign(eventId) {
    const empId = +document.getElementById('dev-assign-emp').value;
    if (!empId) { Toast.warning('Choose an employee', ''); return; }
    const r = await API.post(`/device-events/${eventId}/assign`, { employee_id: empId });
    if (r?.success) {
      Modal.hide();
      Toast.success(r.message || 'Assigned', r.data?.hint || '');
      this.load();
    }
  },

  // ── Terminal CRUD ────────────────────────────────────────

  openForm(id = null) {
    const d = id ? this._devices.find(x => x.id === id) : null;
    const branchOpts = '<option value="">— none —</option>' + this._branches.map(b =>
      `<option value="${b.id}" ${d && +d.branch_id === +b.id ? 'selected' : ''}>${Utils.esc(b.name)}</option>`).join('');
    const dirOpts = Object.entries(this.DIRECTION_LABELS).map(([k, v]) =>
      `<option value="${k}" ${(d?.direction_mode || 'auto') === k ? 'selected' : ''}>${Utils.esc(v)}</option>`).join('');
    Modal.show(`
      <h3 style="margin-bottom:16px">${d ? 'Edit' : 'Add'} Terminal</h3>
      <form onsubmit="DevicesModule.save(event, ${id || 'null'})">
        <div class="form-group"><label class="form-label">Name *</label>
          <input class="form-control" id="dev-name" required maxlength="100" value="${Utils.esc(d?.name || '')}" placeholder="Main entrance"></div>
        <div class="form-group"><label class="form-label">Branch</label>
          <select class="form-control" id="dev-branch">${branchOpts}</select></div>
        <div class="form-group"><label class="form-label">How to decide in / out</label>
          <select class="form-control" id="dev-direction">${dirOpts}</select></div>
        <details style="margin-bottom:14px"><summary class="text-sm" style="cursor:pointer">Advanced</summary>
          <div class="form-group" style="margin-top:10px"><label class="form-label">Ignore repeat scans within (minutes)</label>
            <input type="number" class="form-control" id="dev-debounce" min="0" max="120" value="${d?.debounce_minutes ?? 5}"></div>
          <div class="form-group"><label class="form-label">Accepted event codes</label>
            <input class="form-control" id="dev-minors" value="${Utils.esc(d?.accepted_minors || '1,38,75')}">
            <small class="text-muted">75 = face, 1 = card, 38 = fingerprint. Change only if the terminal reports different codes.</small></div>
          <div class="form-group"><label class="form-label">Apply delayed scans up to (days old)</label>
            <input type="number" class="form-control" id="dev-age" min="1" max="90" value="${d?.max_event_age_days ?? 7}"></div>
        </details>
        <details style="margin-bottom:14px"><summary class="text-sm" style="cursor:pointer">Network &amp; privacy</summary>
          <div class="form-group" style="margin-top:10px"><label class="form-label">Only accept scans from these networks</label>
            <input class="form-control" id="dev-ips" value="${Utils.esc((d?.allowed_ips || '').replace(/,/g, ', '))}" placeholder="Leave empty to accept from anywhere">
            <small class="text-muted">The office's public IP, e.g. 41.66.10.25, or a range like 41.66.10.0/24. Separate several with commas.</small></div>
          <div class="form-group"><label style="display:flex;gap:8px;align-items:center;cursor:pointer">
            <input type="checkbox" id="dev-snap" ${+d?.store_snapshots ? 'checked' : ''}> Keep the photo the terminal takes at each scan</label>
            <small class="text-muted">Off by default. Face photos are personal data — only turn this on if you need evidence for disputes.</small></div>
          <div class="form-group"><label class="form-label">Delete photos after (days)</label>
            <input type="number" class="form-control" id="dev-retention" min="1" max="365" value="${d?.snapshot_retention_days ?? 30}"></div>
        </details>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${d ? 'Save' : 'Create'}</button>
        </div>
      </form>`);
  },

  async save(e, id) {
    e.preventDefault();
    const body = {
      name:               document.getElementById('dev-name').value.trim(),
      branch_id:          document.getElementById('dev-branch').value || null,
      direction_mode:     document.getElementById('dev-direction').value,
      debounce_minutes:   +document.getElementById('dev-debounce').value,
      accepted_minors:    document.getElementById('dev-minors').value.trim(),
      max_event_age_days: +document.getElementById('dev-age').value,
      allowed_ips:        document.getElementById('dev-ips').value.trim(),
      store_snapshots:    document.getElementById('dev-snap').checked,
      snapshot_retention_days: +document.getElementById('dev-retention').value,
    };
    const r = id ? await API.put(`/devices/${id}`, body) : await API.post('/devices', body);
    if (!r?.success) return;
    Modal.hide();
    if (!id) setTimeout(() => this._showPushUrl(r.data), 100);
    else Toast.success('Terminal updated', '');
    this.load();
  },

  async rotate(id) {
    if (!confirm('Generate a new push URL? The terminal stops sending until you enter the new URL on it.')) return;
    const r = await API.post(`/devices/${id}/rotate-token`, {});
    if (r?.success) { this._showPushUrl(r.data); this.load(); }
  },

  /** The secret is only ever shown here, once. */
  _showPushUrl(data) {
    const s = data.setup || {};
    const row = (label, val) => `<tr><td class="text-sm text-muted" style="white-space:nowrap;padding-right:10px">${label}</td>
      <td><code style="word-break:break-all;font-size:0.78rem">${Utils.esc(String(val))}</code></td></tr>`;
    Modal.show(`
      <h3 style="margin-bottom:8px">Enter this on the terminal</h3>
      <p class="text-sm text-muted">On the terminal web page: <strong>Configuration → Network → Network Service → HTTP Listening</strong>.
        This is shown <strong>only once</strong> — copy it now.</p>
      <table style="margin:10px 0">${row('Protocol', s.protocol)}${row('Host / domain', s.host)}${row('Port', s.port)}${row('URL', s.url)}</table>
      <div class="form-group"><label class="form-label">Full push URL</label>
        <textarea class="form-control" id="dev-push-url" rows="3" readonly style="font-family:monospace;font-size:0.75rem">${Utils.esc(data.push_url)}</textarea></div>
      <div style="display:flex;gap:8px;justify-content:flex-end">
        <button class="btn btn-secondary btn-sm" onclick="navigator.clipboard.writeText(document.getElementById('dev-push-url').value).then(()=>Toast.info('Copied',''))">Copy URL</button>
        <button class="btn btn-primary btn-sm" onclick="Modal.hide()">I've saved it</button>
      </div>`);
  },

  async toggle(id, active) {
    const r = await API.put(`/devices/${id}`, { is_active: active ? 0 : 1 });
    if (r?.success) { Toast.success(active ? 'Terminal disabled' : 'Terminal enabled', ''); this.load(); }
  },

  async del(id) {
    if (!confirm('Delete this terminal? (Only possible if it has never sent a scan.)')) return;
    const r = await API.delete(`/devices/${id}`);
    if (r?.success) { Toast.success('Deleted', ''); this.load(); }
  },
};
