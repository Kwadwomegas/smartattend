/* ============================================================
   SmartAttend — Rewards & Recognition Module (HR / Admin)
============================================================ */

const RewardsModule = {
  _tab: 'leaderboard',
  _board: null,
  _awards: [],

  _monthDefault() { return new Date().toISOString().slice(0, 7); },
  _yearDefault()  { return String(new Date().getFullYear()); },

  _iso(d) { return d.toISOString().split('T')[0]; },
  _capToday(dateStr) {
    const today = this._iso(new Date());
    return dateStr > today ? today : dateStr;
  },

  // Resolve the currently-selected period → { type, label, from, to }.
  _currentPeriod() {
    const type = document.getElementById('rw-period-type')?.value || 'monthly';
    if (type === 'monthly') {
      const month = document.getElementById('rw-month')?.value || this._monthDefault();
      const [y, m] = month.split('-').map(Number);
      const from = `${month}-01`;
      const to   = this._capToday(this._iso(new Date(y, m, 0)));
      return { type, label: month, from, to };
    }
    if (type === 'quarterly') {
      const year = parseInt(document.getElementById('rw-year')?.value || this._yearDefault(), 10);
      const q    = parseInt(document.getElementById('rw-quarter')?.value || '1', 10);
      const startMonth = (q - 1) * 3;                       // 0,3,6,9
      const from = this._iso(new Date(year, startMonth, 1));
      const to   = this._capToday(this._iso(new Date(year, startMonth + 3, 0)));
      return { type, label: `Q${q}-${year}`, from, to };
    }
    // annual
    const year = parseInt(document.getElementById('rw-year')?.value || this._yearDefault(), 10);
    const from = `${year}-01-01`;
    const to   = this._capToday(`${year}-12-31`);
    return { type, label: String(year), from, to };
  },

  _icon: {
    employee_of_month: '🏆', most_punctual: '⏱️', early_bird: '🌅',
    perfect_attendance: '✅', best_percentage: '📈', longest_streak: '🔥', custom: '⭐',
  },

  async render() {
    document.getElementById('page-content').innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Rewards & Recognition</h1>
          <p class="page-subtitle">Attendance-based performance ranking and employee awards</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button class="btn btn-secondary btn-sm" onclick="RewardsModule.showCriteria()">
            <i data-lucide="info" style="width:15px;height:15px"></i> How it's calculated
          </button>
          <select id="rw-period-type" class="form-control" style="width:130px" onchange="RewardsModule.onPeriodTypeChange()">
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="annual">Annual</option>
          </select>
          <input type="month" id="rw-month" class="form-control" style="width:150px" value="${this._monthDefault()}" onchange="RewardsModule.reload()">
          <select id="rw-quarter" class="form-control" style="width:90px;display:none" onchange="RewardsModule.reload()">
            <option value="1">Q1</option><option value="2">Q2</option><option value="3">Q3</option><option value="4">Q4</option>
          </select>
          <input type="number" id="rw-year" class="form-control" style="width:100px;display:none" value="${this._yearDefault()}" min="2020" max="2099" onchange="RewardsModule.reload()">
          <button class="btn btn-primary" onclick="RewardsModule.generate()">
            <i data-lucide="sparkles" style="width:16px;height:16px"></i> Generate Awards
          </button>
        </div>
      </div>

      <div class="tabs" style="margin-bottom:20px">
        <button class="tab-btn active" onclick="RewardsModule.setTab('leaderboard',this)">Leaderboard</button>
        <button class="tab-btn" onclick="RewardsModule.setTab('awards',this)">Awards</button>
      </div>

      <div id="rw-body"><div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div></div>`;

    safeIcons();
    this._tab = 'leaderboard';
    await this.reload();
  },

  setTab(tab, btn) {
    this._tab = tab;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.reload();
  },

  // Toggle period inputs (month vs quarter+year vs year) when type changes.
  onPeriodTypeChange() {
    const type = document.getElementById('rw-period-type')?.value || 'monthly';
    document.getElementById('rw-month').style.display   = type === 'monthly'   ? '' : 'none';
    document.getElementById('rw-quarter').style.display = type === 'quarterly' ? '' : 'none';
    document.getElementById('rw-year').style.display    = type === 'monthly'   ? 'none' : '';
    this.reload();
  },

  async reload() {
    const body = document.getElementById('rw-body');
    if (!body) return;
    body.innerHTML = `<div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>`;
    const { from, to, label } = this._currentPeriod();

    if (this._tab === 'leaderboard') {
      const res = await API.getWithParams('/rewards/leaderboard', { from, to });
      this._board = res?.data;
      this.renderLeaderboard();
    } else {
      const res = await API.getWithParams('/rewards', { period: label });
      this._awards = res?.success ? res.data : [];
      this.renderAwards(label);
    }
  },

  _metricFor(cat, r) {
    switch (cat) {
      case 'most_punctual':      return `${r.punctuality_pct}% on-time`;
      case 'early_bird':         return `${r.early_arrival} early arrivals`;
      case 'perfect_attendance': return `${r.present} days, 0 absent`;
      case 'best_percentage':    return `${r.attendance_pct}% attendance`;
      case 'longest_streak':     return `${r.longest_streak}-day streak`;
      default:                   return `Score ${r.performance_score}`;
    }
  },

  renderLeaderboard() {
    const body = document.getElementById('rw-body');
    if (!this._board) { body.innerHTML = '<div class="empty-state"><p class="text-muted">Failed to load</p></div>'; return; }
    const labels = this._board.category_labels || {};
    const cats = this._board.categories || {};

    const cards = Object.keys(labels).map(cat => {
      const list = cats[cat] || [];
      const winner = list[0];
      return `
        <div class="card" style="padding:0;overflow:hidden">
          <div style="padding:14px 16px;background:linear-gradient(135deg,#4F6CF7,#3A54D4);color:#fff;display:flex;align-items:center;gap:10px">
            <span style="font-size:1.6rem">${this._icon[cat] || '⭐'}</span>
            <div><div style="font-weight:700;font-size:0.95rem">${Utils.esc(labels[cat])}</div></div>
          </div>
          <div style="padding:8px 0">
            ${list.length ? list.map((r, i) => `
              <div style="display:flex;align-items:center;gap:10px;padding:8px 16px;${i === 0 ? 'background:rgba(79,108,247,0.05)' : ''}">
                <span style="width:22px;font-weight:700;color:${i===0?'#F59E0B':'var(--text-muted)'}">${i + 1}</span>
                ${r.photo ? `<img src="/Attendance/${r.photo}" class="emp-avatar-sm">` : `<div class="emp-avatar-sm">${Utils.getInitials(r.name)}</div>`}
                <div style="flex:1;min-width:0">
                  <div style="font-weight:600;font-size:0.85rem" class="truncate">${Utils.esc(r.name)}</div>
                  <div class="text-muted text-xs">${this._metricFor(cat, r)}</div>
                </div>
              </div>`).join('') : '<div class="text-muted text-sm" style="padding:16px;text-align:center">No qualifying employees</div>'}
          </div>
        </div>`;
    }).join('');

    const overall = this._board.overall || [];
    body.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:16px;margin-bottom:24px">${cards}</div>
      <div class="card">
        <div class="card-header"><span class="card-title">Overall Performance Ranking</span></div>
        <div class="table-wrapper">
          <table>
            <thead><tr><th>#</th><th>Employee</th><th>Department</th><th>Attendance %</th><th>Punctuality</th><th>Streak</th><th>Hours</th><th>Score</th></tr></thead>
            <tbody>
              ${overall.map((r, i) => `
                <tr>
                  <td><strong>${i + 1}</strong></td>
                  <td>${Utils.esc(r.name)} <span class="text-muted text-xs">${Utils.esc(r.staff_id || '')}</span></td>
                  <td>${Utils.esc(r.department || '—')}</td>
                  <td>${r.attendance_pct}%</td>
                  <td>${r.punctuality_pct}%</td>
                  <td>${r.longest_streak}</td>
                  <td>${r.total_work_hours}h</td>
                  <td><span class="badge badge-primary">${r.performance_score}</span></td>
                </tr>`).join('') || '<tr><td colspan="8"><div class="empty-state"><h3>No data for this period</h3></div></td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    safeIcons();
  },

  renderAwards(month) {
    const body = document.getElementById('rw-body');
    const rows = this._awards || [];
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <span class="text-muted text-sm">Awards for ${month}</span>
        <button class="btn btn-secondary btn-sm" onclick="RewardsModule.openCustom()"><i data-lucide="plus" style="width:14px;height:14px"></i> Custom Award</button>
      </div>
      <div class="card"><div class="table-wrapper">
        <table>
          <thead><tr><th>Award</th><th>Employee</th><th>Department</th><th>Score</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            ${rows.length ? rows.map(r => `
              <tr>
                <td><span style="font-size:1.1rem">${this._icon[r.category] || '⭐'}</span> ${Utils.esc(r.title || r.category)}</td>
                <td><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong></td>
                <td>${Utils.esc(r.department || '—')}</td>
                <td>${r.score != null ? r.score : '—'}</td>
                <td>${({pending:'<span class="badge badge-leave">Pending</span>',approved:'<span class="badge badge-present">Approved</span>',rejected:'<span class="badge badge-absent">Rejected</span>'})[r.status] || r.status}</td>
                <td>
                  <div class="table-actions">
                    ${r.status === 'pending' ? `
                      <button class="btn btn-ghost btn-sm" title="Approve" onclick="RewardsModule.review(${r.id},'approved')"><i data-lucide="check" style="width:15px;height:15px;color:var(--success)"></i></button>
                      <button class="btn btn-ghost btn-sm" title="Reject" onclick="RewardsModule.review(${r.id},'rejected')"><i data-lucide="x" style="width:15px;height:15px;color:var(--danger)"></i></button>` : ''}
                    ${r.status === 'approved' ? `<button class="btn btn-ghost btn-sm" title="Certificate" onclick='RewardsModule.certificate(${JSON.stringify(r).replace(/'/g,"&#39;")})'><i data-lucide="award" style="width:15px;height:15px;color:var(--primary)"></i></button>` : ''}
                    <button class="btn btn-ghost btn-sm" title="Delete" onclick="RewardsModule.remove(${r.id})"><i data-lucide="trash-2" style="width:15px;height:15px;color:var(--text-muted)"></i></button>
                  </div>
                </td>
              </tr>`).join('') : `<tr><td colspan="6"><div class="empty-state"><div class="empty-state-icon">🏆</div><h3>No awards yet</h3><p class="text-muted text-sm">Use "Generate Awards" on the Leaderboard tab</p></div></td></tr>`}
          </tbody>
        </table>
      </div></div>`;
    safeIcons();
  },

  async generate() {
    const { type, label, from, to } = this._currentPeriod();
    const res = await API.post('/rewards/generate', { period_type: type, period_label: label, from, to });
    if (res?.success) {
      Toast.success('Generated', `${res.data.generated} award(s) created for ${label} (pending approval)`);
      this._tab = 'awards';
      document.querySelectorAll('#page-content .tab-btn').forEach((b, i) => b.classList.toggle('active', i === 1));
      this.reload();
    }
  },

  async review(id, status) {
    const res = await API.patch(`/rewards/${id}/review`, { status });
    if (res?.success) { Toast.success('Done', `Award ${status}`); this.reload(); }
  },

  async remove(id) {
    if (!confirm('Delete this award?')) return;
    const res = await API.delete(`/rewards/${id}`);
    if (res?.success) { Toast.success('Removed', 'Award deleted'); this.reload(); }
  },

  // Explains exactly how winners are calculated — so HR/Admin can answer staff.
  showCriteria() {
    document.getElementById('rw-criteria-modal')?.remove();
    const row = (icon, name, crit) => `
      <tr>
        <td style="padding:8px 10px;border-bottom:1px solid var(--border-light);white-space:nowrap"><span style="font-size:1.1rem">${icon}</span> <strong>${name}</strong></td>
        <td style="padding:8px 10px;border-bottom:1px solid var(--border-light)">${crit}</td>
      </tr>`;
    const wrap = document.createElement('div');
    wrap.innerHTML = `
      <div class="modal-overlay open" id="rw-criteria-modal" style="z-index:20000">
        <div class="modal" style="max-width:680px">
          <div class="modal-header">
            <span class="modal-title">How Rewards Are Calculated</span>
            <button class="modal-close" onclick="document.getElementById('rw-criteria-modal')?.remove()">✕</button>
          </div>
          <div class="modal-body" style="max-height:70vh;overflow:auto">
            <p class="text-sm text-muted" style="margin-bottom:12px">
              All rankings are computed from real attendance over the selected period. Working days
              are derived from the calendar (weekdays minus company holidays, up to today); a day with
              no attendance record counts as <strong>absent</strong>. Approved leave is excluded and never counts against anyone.
            </p>

            <div class="section-label" style="margin:8px 0 6px">Performance Score (0–100)</div>
            <div style="background:var(--bg-soft,#F8FAFC);border:1px solid var(--border-light);border-radius:8px;padding:12px;font-size:0.85rem;line-height:1.7">
              <code>Score = Attendance% × 40% + Punctuality% × 30% + Work-Hours × 15% + Early-Arrival × 10% − Absence-Penalty × 5%</code>
              <ul style="margin:8px 0 0 18px;color:var(--text-muted)">
                <li><strong>Attendance%</strong> — present days ÷ scheduled days (leave excluded)</li>
                <li><strong>Punctuality%</strong> — on-time days ÷ present days</li>
                <li><strong>Work-Hours</strong> — average daily hours vs an 8-hour target</li>
                <li><strong>Early-Arrival</strong> — share of days clocked in before shift start</li>
                <li><strong>Absence-Penalty</strong> — deduction proportional to the absence rate</li>
              </ul>
            </div>

            <div class="section-label" style="margin:16px 0 6px">Award Categories</div>
            <table style="width:100%;border-collapse:collapse;font-size:0.85rem">
              <thead><tr>
                <th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--border-light)">Award</th>
                <th style="text-align:left;padding:8px 10px;border-bottom:2px solid var(--border-light)">Winner is the employee with…</th>
              </tr></thead>
              <tbody>
                ${row('🏆','Employee of the Month','the highest <strong>performance score</strong> (must have at least one present day; ties broken by attendance %).')}
                ${row('⏱️','Most Punctual','the highest <strong>punctuality %</strong> (on-time ÷ present; ties broken by on-time count).')}
                ${row('🌅','Early Bird','the most <strong>early arrivals</strong> — days clocked in before shift start.')}
                ${row('✅','Perfect Attendance','<strong>zero absences</strong> and the most present days in the period.')}
                ${row('📈','Best Percentage','the highest <strong>attendance %</strong> across scheduled working days.')}
                ${row('🔥','Longest Streak','the longest run of <strong>consecutive present</strong> working days (leave does not break a streak).')}
              </tbody>
            </table>

            <div class="section-label" style="margin:16px 0 6px">Generating Awards</div>
            <p class="text-sm text-muted">
              Choose a period type (<strong>Monthly</strong>, <strong>Quarterly</strong>, or <strong>Annual</strong>), then
              <strong>Generate Awards</strong> to store the top winner of each category as a <em>pending</em> award.
              HR/Admin then approve (the employee is notified) or reject. Approved awards can be printed as certificates.
            </p>
          </div>
          <div class="modal-footer">
            <button class="btn btn-primary" onclick="document.getElementById('rw-criteria-modal')?.remove()">Got it</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(wrap.firstElementChild);
    safeIcons();
  },

  openCustom() {
    const period = this._currentPeriod();
    document.getElementById('rw-custom-modal')?.remove();
    const m = document.createElement('div');
    m.innerHTML = `
      <div class="modal-overlay open" id="rw-custom-modal" style="z-index:20000">
        <div class="modal modal-sm">
          <div class="modal-header"><span class="modal-title">Add Custom Award</span>
            <button class="modal-close" onclick="document.getElementById('rw-custom-modal')?.remove()">✕</button></div>
          <div class="modal-body">
            <div class="form-group"><label class="form-label">Employee <span class="required">*</span></label>
              <select id="rw-emp" class="form-control"><option value="">Loading…</option></select></div>
            <div class="form-group"><label class="form-label">Award Title <span class="required">*</span></label>
              <input id="rw-title" class="form-control" placeholder="e.g. Team Player of the Month"></div>
            <div class="form-group"><label class="form-label">Note</label>
              <textarea id="rw-note" class="form-control" rows="2"></textarea></div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="document.getElementById('rw-custom-modal')?.remove()">Cancel</button>
            <button class="btn btn-primary" id="rw-custom-submit">Add Award</button>
          </div>
        </div>
      </div>`;
    document.body.appendChild(m.firstElementChild);
    safeIcons();
    API.getWithParams('/employees', { limit: 200 }).then(res => {
      const sel = document.getElementById('rw-emp');
      if (sel && res?.data) sel.innerHTML = res.data.map(e => `<option value="${e.id}">${Utils.esc(e.first_name)} ${Utils.esc(e.last_name)} (${Utils.esc(e.staff_id || '')})</option>`).join('');
    });
    document.getElementById('rw-custom-submit').addEventListener('click', async () => {
      const employee_id = document.getElementById('rw-emp').value;
      const title = document.getElementById('rw-title').value.trim();
      if (!employee_id || title.length < 3) return Toast.error('Required', 'Pick an employee and enter a title');
      const res = await API.post('/rewards', { employee_id, title, period_label: period.label, from: period.from, to: period.to, notes: document.getElementById('rw-note').value });
      if (res?.success) { document.getElementById('rw-custom-modal')?.remove(); Toast.success('Added', 'Custom award added'); this.reload(); }
    });
  },

  certificate(r) {
    const cat = (this._board?.category_labels?.[r.category]) || r.title || 'Attendance Award';
    const name = `${r.first_name} ${r.last_name}`;
    const w = window.open('', '_blank');
    if (!w) return Toast.error('Blocked', 'Allow pop-ups to print certificates');
    const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;' }[c]));
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Certificate</title>
      <style>
        body{font-family:Georgia,serif;margin:0;background:#eef1f8}
        .cert{width:900px;margin:30px auto;background:#fff;border:14px solid #4F6CF7;padding:50px 60px;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.15)}
        .cert h1{color:#4F6CF7;font-size:2.4rem;margin:0;letter-spacing:2px}
        .sub{color:#666;margin:6px 0 30px}
        .award{font-size:1.6rem;color:#222;margin:18px 0}
        .name{font-size:2.6rem;color:#111;margin:10px 0;border-bottom:2px solid #4F6CF7;display:inline-block;padding:0 30px 8px}
        .meta{color:#555;margin-top:24px;font-size:1rem}
        .foot{display:flex;justify-content:space-between;margin-top:50px;color:#444}
        @media print{body{background:#fff}.cert{box-shadow:none;margin:0}button{display:none}}
      </style></head><body>
      <div class="cert">
        <h1>CERTIFICATE OF RECOGNITION</h1>
        <div class="sub">SmartAttend Attendance Awards</div>
        <div class="award">This certificate is proudly presented for</div>
        <div style="font-size:1.4rem;color:#4F6CF7;font-weight:bold">${esc(cat)}</div>
        <div class="award">to</div>
        <div class="name">${esc(name)}</div>
        <div class="meta">${esc(r.department || '')} &nbsp;•&nbsp; Period: ${esc(r.period_label)}${r.score != null ? ' &nbsp;•&nbsp; Score: ' + esc(r.score) : ''}</div>
        <div class="foot"><div>____________________<br>Date: ${new Date().toLocaleDateString()}</div><div>____________________<br>Authorized Signature</div></div>
      </div>
      <div style="text-align:center;margin:16px"><button onclick="window.print()" style="padding:8px 20px;background:#4F6CF7;color:#fff;border:none;border-radius:6px;cursor:pointer;font-size:14px">Print / Save PDF</button></div>
      </body></html>`);
    w.document.close();
  },
};
