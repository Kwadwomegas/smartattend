// SmartAttend — Webhook Integrations Module
// v1

const WebhooksModule = {
  availableEvents: [],

  render() {
    document.getElementById('page-content').innerHTML = `
      <div style="max-width:900px;margin:0 auto">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:18px">
          <p class="text-muted text-sm" style="margin:0">Receive real-time HTTP POST notifications when events occur in SmartAttend.</p>
          <button class="btn btn-primary btn-sm" onclick="WebhooksModule.openForm()">
            <i data-lucide="plus" style="width:14px;height:14px;margin-right:4px"></i>Add Webhook
          </button>
        </div>
        <div id="wh-list"><div class="loading-state"><div class="spinner"></div><p>Loading…</p></div></div>
      </div>`;
    safeIcons();
    this.load();
  },

  async load() {
    const r = await API.get('/webhooks');
    if (!r?.success) { document.getElementById('wh-list').innerHTML = '<p class="text-muted">Failed to load webhooks.</p>'; return; }
    this.availableEvents = r.data.available_events || [];
    this._webhooks = r.data.webhooks || [];
    const list = this._webhooks;
    if (!list.length) {
      document.getElementById('wh-list').innerHTML = '<p class="text-muted" style="text-align:center;padding:40px">No webhooks configured. Add one to start receiving events.</p>';
      return;
    }
    document.getElementById('wh-list').innerHTML = list.map(w => this._card(w)).join('');
    safeIcons();
  },

  _webhooks: [],

  _card(w) {
    const events = JSON.parse(w.events || '[]');
    const statusOk = w.last_status >= 200 && w.last_status < 300;
    const statusColor = statusOk ? '#22c55e' : w.last_status ? '#ef4444' : '#94a3b8';
    const eventBadges = events.map(ev => `<span class="badge badge-secondary" style="font-size:0.7rem">${Utils.esc(ev)}</span>`).join('');
    return `
    <div class="card mb-3">
      <div class="card-body">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px">
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:4px;flex-wrap:wrap">
              <span style="width:8px;height:8px;border-radius:50%;background:${w.is_active ? '#22c55e' : '#94a3b8'};display:inline-block;flex-shrink:0"></span>
              <strong>${Utils.esc(w.name)}</strong>
              ${w.last_status ? `<span class="badge" style="background:${statusColor};color:#fff">${w.last_status}</span>` : ''}
              ${w.failure_count > 0 ? `<span class="badge badge-warning">${w.failure_count} failures</span>` : ''}
            </div>
            <p style="margin:0 0 6px;font-size:0.82rem;color:var(--text-secondary);font-family:monospace;word-break:break-all">${Utils.esc(w.url)}</p>
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:4px">${eventBadges}</div>
            ${w.last_triggered_at ? `<small class="text-muted">Last triggered: ${Utils.esc(w.last_triggered_at)}</small>` : ''}
          </div>
          <div style="display:flex;gap:6px;flex-shrink:0;flex-wrap:wrap">
            <button class="btn btn-xs btn-secondary" onclick="WebhooksModule.test(${w.id})">Test</button>
            <button class="btn btn-xs btn-secondary" onclick="WebhooksModule.toggle(${w.id},${w.is_active})">${w.is_active ? 'Disable' : 'Enable'}</button>
            <button class="btn btn-xs btn-secondary" onclick="WebhooksModule.openForm(${w.id})">Edit</button>
            <button class="btn btn-xs btn-danger" onclick="WebhooksModule.del(${w.id})">Delete</button>
          </div>
        </div>
      </div>
    </div>`;
  },

  async test(id) {
    Toast.info('Sending test…', '');
    const r = await API.post(`/webhooks/${id}/test`, {});
    if (r?.success) Toast.success('Test delivered', 'HTTP ' + (r.data?.status || ''));
    else Toast.error('Test failed', r?.data?.body || r?.message || 'No response received');
  },

  async toggle(id, currentActive) {
    const r = await API.put(`/webhooks/${id}`, { is_active: currentActive ? 0 : 1 });
    if (r?.success) { Toast.success('Updated', ''); this.load(); }
  },

  async del(id) {
    if (!confirm('Delete this webhook? Events will stop being sent to it.')) return;
    const r = await API.delete(`/webhooks/${id}`);
    if (r?.success) { Toast.success('Deleted', ''); this.load(); }
  },

  openForm(id = null) {
    const wh = id ? (this._webhooks.find(w => w.id === id) || null) : null;
    const currentEvents = wh ? JSON.parse(wh.events || '[]') : [];
    const evChecks = this.availableEvents.map(ev =>
      `<label style="display:flex;align-items:center;gap:6px;margin-bottom:4px">
        <input type="checkbox" name="wh_event" value="${Utils.esc(ev)}" ${currentEvents.includes(ev) ? 'checked' : ''}>
        <code style="font-size:0.78rem">${Utils.esc(ev)}</code>
      </label>`
    ).join('');

    Modal.show(`
      <h3 style="margin-bottom:16px">${wh ? 'Edit' : 'Add'} Webhook</h3>
      <form id="wh-form" onsubmit="WebhooksModule.save(event, ${id || 'null'})">
        <div class="form-group">
          <label class="form-label">Name *</label>
          <input class="form-control" id="wh-name" required maxlength="100" value="${Utils.esc(wh?.name || '')}">
        </div>
        <div class="form-group">
          <label class="form-label">Endpoint URL *</label>
          <input type="url" class="form-control" id="wh-url" required value="${Utils.esc(wh?.url || '')}" placeholder="https://example.com/hook">
        </div>
        <div class="form-group">
          <label class="form-label">Events *</label>
          <div style="max-height:200px;overflow-y:auto;border:1px solid var(--border-color);border-radius:6px;padding:10px">${evChecks}</div>
        </div>
        <div style="display:flex;gap:8px;justify-content:flex-end">
          <button type="button" class="btn btn-secondary btn-sm" onclick="Modal.hide()">Cancel</button>
          <button type="submit" class="btn btn-primary btn-sm">${wh ? 'Save' : 'Create'}</button>
        </div>
      </form>
    `);
  },

  async save(e, id) {
    e.preventDefault();
    const events = [...document.querySelectorAll('input[name="wh_event"]:checked')].map(x => x.value);
    if (!events.length) { Toast.warning('No events selected', 'Select at least one event to subscribe to.'); return; }
    const body = {
      name:   document.getElementById('wh-name').value.trim(),
      url:    document.getElementById('wh-url').value.trim(),
      events,
    };
    const r = id ? await API.put(`/webhooks/${id}`, body) : await API.post('/webhooks', body);
    if (r?.success) {
      Modal.hide();
      if (!id && r.data?.secret) {
        // Secret is shown exactly once at creation — never retrievable again
        // Use a dialog so the user can copy it before dismissing
        setTimeout(() => alert(`Webhook created.\n\nSigning secret (copy now — it will not be shown again):\n\n${r.data.secret}`), 100);
      } else {
        Toast.success(id ? 'Updated' : 'Webhook created', '');
      }
      this.load();
    }
  },
};
