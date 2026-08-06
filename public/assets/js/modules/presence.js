/* ============================================================
   SmartAttend — Presence Integrity Module (HR / Admin / Supervisor)
   Monitor mid-shift presence checks, geofence-exit alerts and
   anomaly flags; run supervisor spot checks; configure per-category
   policy rules.
============================================================ */

const PresenceModule = {

  _filter: 'all',
  _date: null,
  _searchTimer: null,

  async render() {
    const content = document.getElementById('page-content');
    this._date = this._date || new Date().toISOString().split('T')[0];

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Presence Integrity</h1>
          <p class="page-subtitle">Mid-shift verification, geofence-exit alerts &amp; anomaly detection</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center">
          <input type="date" id="pi-date" class="form-input" style="width:auto" value="${this._date}">
          <button class="btn btn-secondary btn-sm" onclick="PresenceModule.runMaintenance(this)">
            <i data-lucide="refresh-cw" style="width:14px;height:14px"></i> Run check
          </button>
        </div>
      </div>

      <div class="stat-grid" id="pi-stats" style="margin-bottom:20px">
        <div style="grid-column:1/-1;text-align:center;padding:20px"><div class="spinner" style="margin:0 auto"></div></div>
      </div>

      <!-- Supervisor spot check -->
      <div class="card" style="margin-bottom:20px">
        <div class="card-body" style="padding:16px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <strong style="font-size:0.9rem"><i data-lucide="target" style="width:15px;height:15px;vertical-align:-2px"></i> Spot check</strong>
            <span class="text-muted text-sm">Send an immediate presence verification to a clocked-in employee.</span>
            <div style="position:relative;margin-left:auto;min-width:260px">
              <input type="text" id="pi-spot-search" class="form-input" placeholder="Search employee by name / staff ID…"
                oninput="PresenceModule.searchEmp(this.value)" autocomplete="off">
              <div id="pi-spot-suggest" style="display:none;position:absolute;top:100%;left:0;right:0;z-index:50;
                background:var(--surface,#fff);border:1px solid var(--border-light);border-radius:8px;
                box-shadow:0 8px 24px rgba(0,0,0,0.12);max-height:240px;overflow:auto"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="tabs" style="margin-bottom:16px">
        <button class="tab-btn active" onclick="PresenceModule.setFilter('all',this)">All checks</button>
        <button class="tab-btn" onclick="PresenceModule.setFilter('failed',this)">Failed</button>
        <button class="tab-btn" onclick="PresenceModule.setFilter('missed',this)">Missed</button>
        <button class="tab-btn" onclick="PresenceModule.setFilter('out_of_zone',this)">Out of zone</button>
        <button class="tab-btn" onclick="PresenceModule.setFilter('deferred',this)">Deferred</button>
      </div>

      <div class="card" style="margin-bottom:24px">
        <div class="table-wrapper" id="pi-table-wrap">
          <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
        </div>
      </div>

      <div id="pi-policy-section"></div>
    `;

    document.getElementById('pi-date').addEventListener('change', (e) => {
      this._date = e.target.value;
      this._loadStats(); this._loadChecks();
    });

    this._loadStats();
    this._loadChecks();
    this._renderPolicies();
    safeIcons();
  },

  setFilter(f, btn) {
    this._filter = f;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this._loadChecks();
  },

  async _loadStats() {
    const res = await API.getWithParams('/presence/stats', { date: this._date });
    const el = document.getElementById('pi-stats');
    if (!el) return;
    if (!res?.success) { el.innerHTML = '<p class="text-muted">Could not load stats.</p>'; return; }
    const d = res.data || {};
    const card = (label, val, color, icon) => `
      <div class="stat-card">
        <div class="stat-icon" style="background:${color}1a;color:${color}">
          <i data-lucide="${icon}" style="width:18px;height:18px"></i>
        </div>
        <div><div class="stat-value">${+val || 0}</div><div class="stat-label">${label}</div></div>
      </div>`;
    el.innerHTML =
      card('Passed', d.passed, '#10b981', 'shield-check') +
      card('Pending', d.pending, '#6b7280', 'clock') +
      card('Failed', d.failed, '#ef4444', 'x-circle') +
      card('Missed', d.missed, '#f59e0b', 'alarm-clock-off') +
      card('Out of zone', d.out_of_zone, '#d97706', 'map-pin-off') +
      card('Flagged staff', d.flagged_employees, '#b91c1c', 'flag');
    safeIcons();
  },

  async _loadChecks() {
    const wrap = document.getElementById('pi-table-wrap');
    if (!wrap) return;
    const params = { date: this._date, limit: 50 };
    if (this._filter !== 'all') params.status = this._filter;
    const res = await API.getWithParams('/presence', params);
    if (!res?.success) { wrap.innerHTML = '<p class="text-muted" style="padding:20px">Could not load checks.</p>'; return; }
    const rows = res.data || [];
    if (!rows.length) {
      wrap.innerHTML = '<div style="text-align:center;padding:40px;color:var(--text-muted)">No presence checks for this day/filter.</div>';
      return;
    }
    const badge = (s) => {
      const map = {
        passed: ['#10b981', 'Passed'], pending: ['#6b7280', 'Pending'],
        failed: ['#ef4444', 'Failed'], missed: ['#f59e0b', 'Missed'],
        out_of_zone: ['#d97706', 'Out of zone'], deferred: ['#6366f1', 'Deferred'],
        cancelled: ['#9ca3af', 'Cancelled'],
      };
      const [c, t] = map[s] || ['#6b7280', s];
      return `<span class="badge" style="background:${c}1a;color:${c};font-size:0.7rem">${t}</span>`;
    };
    const typeLabel = { random: 'Random', supervisor: 'Spot check', interval: 'Interval', geofence_exit: 'Geofence exit' };
    wrap.innerHTML = `
      <table class="data-table">
        <thead><tr>
          <th>Employee</th><th>Type</th><th>Scheduled</th><th>Responded</th>
          <th>Status</th><th>Face</th><th>Location</th><th>Detail</th>
        </tr></thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong>
                  <div class="text-xs text-muted">${Utils.esc(r.staff_id || '')}</div></td>
              <td><span class="text-sm">${typeLabel[r.type] || r.type}</span></td>
              <td><span class="text-sm">${r.scheduled_at ? Utils.formatTime(r.scheduled_at) : '—'}</span></td>
              <td><span class="text-sm">${r.responded_at ? Utils.formatTime(r.responded_at) : '—'}</span></td>
              <td>${badge(r.status)}</td>
              <td>${r.face_confidence != null
                    ? `<span class="text-sm">${Math.round(+r.face_confidence * 100)}%</span>` : '—'}</td>
              <td>${r.lat != null
                    ? `<a href="https://www.google.com/maps?q=${r.lat},${r.lng}" target="_blank" rel="noopener"
                          class="text-sm" style="color:var(--primary)">
                         ${r.in_geofence == 1 ? 'In zone' : (r.distance != null ? `~${r.distance} m out` : 'View')}
                       </a>` : '—'}</td>
              <td><span class="text-xs text-muted">${Utils.esc(r.note || '')}</span></td>
            </tr>`).join('')}
        </tbody>
      </table>`;
    safeIcons();
  },

  /* ── supervisor spot check ──────────────────────────────────── */
  searchEmp(val) {
    clearTimeout(this._searchTimer);
    const box = document.getElementById('pi-spot-suggest');
    if (!val || val.length < 2) { box.style.display = 'none'; return; }
    this._searchTimer = setTimeout(async () => {
      const res = await API.getWithParams('/employees', { search: val, limit: 8 });
      if (!res?.success || !res.data.length) { box.style.display = 'none'; return; }
      box.style.display = 'block';
      box.innerHTML = res.data.map(e => `
        <div style="padding:9px 12px;cursor:pointer;font-size:0.85rem;border-bottom:1px solid var(--border-light)"
          onmousedown="PresenceModule.spotCheck(${e.id}, '${Utils.jsArg(e.first_name + ' ' + e.last_name)}')"
          onmouseover="this.style.background='var(--bg)'" onmouseout="this.style.background=''">
          <strong>${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)}</strong>
          <span class="text-muted" style="margin-left:6px">${Utils.esc(e.staff_id || '')}</span>
        </div>`).join('');
    }, 250);
  },

  async spotCheck(empId, name) {
    document.getElementById('pi-spot-suggest').style.display = 'none';
    document.getElementById('pi-spot-search').value = '';
    const res = await API.post('/presence/spot-check', { employee_id: empId });
    if (res?.success) {
      Toast.success('Spot check sent', `${name} has been asked to verify presence now.`);
      this._loadStats(); this._loadChecks();
    }
  },

  async runMaintenance(btn) {
    if (btn) btn.disabled = true;
    const res = await API.post('/presence/run-due', {});
    if (btn) btn.disabled = false;
    if (res?.success) {
      Toast.success('Done', `Expired ${res.data.expired} overdue · flagged ${res.data.anomaly_flagged} anomalies.`);
      this._loadStats(); this._loadChecks();
    }
  },

  /* ── per-category policy editor ─────────────────────────────── */
  async _renderPolicies() {
    const sec = document.getElementById('pi-policy-section');
    if (!sec) return;
    const res = await API.get('/presence/policy');
    if (!res?.success) { sec.innerHTML = ''; return; }
    const cats = ['default', 'office', 'field', 'supervisor', 'remote'];
    const byCat = {};
    (res.data || []).forEach(p => { byCat[p.category] = p; });

    const blurb = {
      default:    'Applies to anyone not matched by a more specific category.',
      office:     'On-site staff (not field/remote).',
      field:      'Field workers — geofence not enforced.',
      supervisor: 'Users with the supervisor role.',
      remote:     'Staff allowed to work remotely.',
    };

    sec.innerHTML = `
      <div class="card">
        <div class="card-header"><h3 class="card-title">
          <i data-lucide="sliders-horizontal" style="width:16px;height:16px;vertical-align:-3px"></i>
          Policy rules by employee category</h3>
          <p class="text-muted text-sm" style="margin:4px 0 0">
            Configure how presence is verified for each group. Specific categories override “default”.</p>
        </div>
        <div class="card-body">
          ${cats.map(cat => this._policyCard(cat, byCat[cat], blurb[cat])).join('')}
        </div>
      </div>`;
    safeIcons();
  },

  _policyCard(cat, p, blurb) {
    p = p || {};
    const id = (k) => `pol-${cat}-${k}`;
    const chk = (k, label, def = 1) => `
      <label style="display:flex;align-items:center;gap:6px;font-size:0.83rem;cursor:pointer">
        <input type="checkbox" id="${id(k)}" ${(p[k] != null ? +p[k] : def) ? 'checked' : ''}> ${label}
      </label>`;
    const num = (k, label, def, min, max, step = 1) => `
      <label style="display:flex;flex-direction:column;gap:3px;font-size:0.78rem;color:var(--text-muted)">
        ${label}
        <input type="number" id="${id(k)}" class="form-input" style="width:90px;padding:5px 8px"
          value="${p[k] != null ? p[k] : def}" min="${min}" max="${max}" step="${step}">
      </label>`;

    return `
      <div style="border:1px solid var(--border-light);border-radius:10px;padding:14px;margin-bottom:12px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <div>
            <strong style="text-transform:capitalize">${cat}</strong>
            <span class="text-muted text-sm" style="margin-left:8px">${blurb}</span>
          </div>
          <button class="btn btn-primary btn-sm" onclick="PresenceModule.savePolicy('${cat}', this)">
            <i data-lucide="save" style="width:13px;height:13px"></i> Save
          </button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:14px 22px;align-items:flex-end">
          ${chk('is_enabled', 'Enabled')}
          ${chk('random_face_checks', 'Random checks')}
          ${chk('require_face', 'Require face')}
          ${chk('enforce_geofence', 'Enforce zone')}
          ${chk('geofence_exit_alerts', 'Exit alerts')}
          ${chk('anomaly_detection', 'Anomaly detection')}
          ${chk('notify_supervisor', 'Notify supervisor')}
          ${num('checks_per_shift', 'Checks / shift', 2, 0, 8)}
          ${num('response_window_min', 'Response window (min)', 15, 5, 120)}
          ${num('location_ping_interval_min', 'Ping interval (min, 0=off)', 0, 0, 60)}
          ${num('break_grace_min', 'Break grace (min)', 60, 0, 240)}
          ${num('min_onsite_ratio', 'Min on-site ratio', 0.5, 0, 1, 0.05)}
        </div>
      </div>`;
  },

  async savePolicy(cat, btn) {
    const v = (k) => document.getElementById(`pol-${cat}-${k}`);
    const payload = {
      category: cat,
      is_enabled:                 v('is_enabled').checked ? 1 : 0,
      random_face_checks:         v('random_face_checks').checked ? 1 : 0,
      require_face:               v('require_face').checked ? 1 : 0,
      enforce_geofence:           v('enforce_geofence').checked ? 1 : 0,
      geofence_exit_alerts:       v('geofence_exit_alerts').checked ? 1 : 0,
      anomaly_detection:          v('anomaly_detection').checked ? 1 : 0,
      notify_supervisor:          v('notify_supervisor').checked ? 1 : 0,
      checks_per_shift:           +v('checks_per_shift').value,
      response_window_min:        +v('response_window_min').value,
      location_ping_interval_min: +v('location_ping_interval_min').value,
      break_grace_min:            +v('break_grace_min').value,
      min_onsite_ratio:           +v('min_onsite_ratio').value,
    };
    if (btn) btn.disabled = true;
    const res = await API.put('/presence/policy', payload);
    if (btn) btn.disabled = false;
    if (res?.success) Toast.success('Saved', `${cat.charAt(0).toUpperCase() + cat.slice(1)} policy updated.`);
  },
};
