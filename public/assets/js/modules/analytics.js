/* ============================================================
   SmartAttend — Attendance Trend Analytics Module
============================================================ */

const AnalyticsModule = {

  _charts: {},
  _view: 'trends',
  _map: null,

  async render() {
    const content = document.getElementById('page-content');
    const today = new Date();
    const defFrom = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().split('T')[0];
    const defTo   = today.toISOString().split('T')[0];

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Attendance Analytics</h1>
          <p class="page-subtitle">Trends, patterns, and department performance insights</p>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap" id="an-toolbar">
          <input type="date" id="an-from" class="form-control" style="width:140px" value="${defFrom}">
          <span class="text-muted text-sm">to</span>
          <input type="date" id="an-to" class="form-control" style="width:140px" value="${defTo}">
          <button class="btn btn-primary btn-sm" onclick="AnalyticsModule.load()">
            <i data-lucide="refresh-cw" style="width:14px;height:14px"></i> Refresh
          </button>
        </div>
      </div>

      <div class="tabs">
        <button class="tab-btn active" onclick="AnalyticsModule.switchView('trends', this)">Trends</button>
        <button class="tab-btn" onclick="AnalyticsModule.switchView('branches', this)">Branch Comparison</button>
        <button class="tab-btn" onclick="AnalyticsModule.switchView('map', this)">Map View</button>
      </div>

      <div id="an-view-trends">
        <!-- KPI Summary Cards -->
        <div id="an-kpi-row" class="grid-4" style="margin:20px 0 24px">
          ${['','','',''].map(() => `<div class="card skeleton-card" style="height:90px"></div>`).join('')}
        </div>

        <!-- Daily Trend Chart -->
        <div class="grid-2" style="margin-bottom:24px">
          <div class="card">
            <div class="card-header">
              <span class="card-title">Daily Attendance Trend</span>
            </div>
            <div class="card-body" style="padding:0 16px 16px">
              <div style="position:relative;height:240px;width:100%">
                <canvas id="chart-trend"></canvas>
              </div>
            </div>
          </div>
          <div class="card">
            <div class="card-header">
              <span class="card-title">Status Breakdown</span>
            </div>
            <div class="card-body">
              <div style="position:relative;height:240px;width:100%">
                <canvas id="chart-doughnut"></canvas>
              </div>
            </div>
          </div>
        </div>

        <!-- Lateness & Dept Tables -->
        <div class="grid-2">
          <div class="card">
            <div class="card-header"><span class="card-title">Top Late Arrivals</span></div>
            <div class="table-wrapper" id="an-late-table">
              <div style="text-align:center;padding:32px"><div class="spinner" style="margin:0 auto"></div></div>
            </div>
          </div>
          <div class="card">
            <div class="card-header"><span class="card-title">Department Summary</span></div>
            <div class="table-wrapper" id="an-dept-table">
              <div style="text-align:center;padding:32px"><div class="spinner" style="margin:0 auto"></div></div>
            </div>
          </div>
        </div>
      </div>

      <div id="an-view-branches" style="display:none;margin-top:20px">
        <div class="card">
          <div class="card-header"><span class="card-title">Branch Comparison</span></div>
          <div class="table-wrapper" id="an-branch-table">
            <div style="text-align:center;padding:32px"><div class="spinner" style="margin:0 auto"></div></div>
          </div>
        </div>
      </div>

      <div id="an-view-map" style="display:none;margin-top:20px">
        <div class="card">
          <div class="card-header">
            <span class="card-title">Today's Check-In Map</span>
            <span class="card-subtitle" id="an-map-count"></span>
          </div>
          <div class="card-body" style="padding:0">
            <div id="an-map-el" style="height:480px;width:100%;border-radius:0 0 12px 12px"></div>
          </div>
        </div>
      </div>`;

    safeIcons();
    await this.load();
  },

  switchView(view, btn) {
    this._view = view;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('an-view-trends').style.display   = view === 'trends'   ? '' : 'none';
    document.getElementById('an-view-branches').style.display = view === 'branches' ? '' : 'none';
    document.getElementById('an-view-map').style.display      = view === 'map'      ? '' : 'none';
    document.getElementById('an-toolbar').style.display       = view === 'map'      ? 'none' : 'flex';

    if (view === 'branches') this.loadBranchComparison();
    else if (view === 'map') this.loadMap();
  },

  async loadBranchComparison() {
    const from = document.getElementById('an-from')?.value || '';
    const to   = document.getElementById('an-to')?.value   || '';
    const wrap = document.getElementById('an-branch-table');
    const res = await API.getWithParams('/analytics/branch-comparison', { from, to }).catch(() => null);
    if (!res?.success) { this._tableError('an-branch-table'); return; }
    const rows = res.data || [];
    if (!rows.length) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🏬</div><h3>No branch data in this range</h3></div>`;
      return;
    }
    wrap.innerHTML = `<table>
      <thead><tr><th>Branch</th><th>Staff</th><th>Present</th><th>Absent</th><th>Late</th><th>Attendance Rate</th></tr></thead>
      <tbody>
        ${rows.map(r => `
          <tr>
            <td><strong>${Utils.esc(r.branch_name || r.branch || 'Unassigned')}</strong></td>
            <td class="text-muted">${r.employee_count ?? 0}</td>
            <td><span class="badge badge-present">${r.present ?? 0}</span></td>
            <td><span class="badge badge-absent">${r.absent ?? 0}</span></td>
            <td><span class="badge badge-late">${r.late ?? 0}</span></td>
            <td>
              <div style="display:flex;align-items:center;gap:8px">
                <div style="flex:1;background:var(--border-light);border-radius:4px;height:6px;min-width:60px;position:relative">
                  <div style="position:absolute;left:0;top:0;height:100%;border-radius:4px;
                    background:${(r.attendance_rate||0) >= 90 ? 'var(--success)' : (r.attendance_rate||0) >= 70 ? 'var(--warning)' : 'var(--danger)'};
                    width:${r.attendance_rate || 0}%"></div>
                </div>
                <span style="font-weight:600;font-size:0.85rem">${r.attendance_rate || 0}%</span>
              </div>
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  },

  async loadMap() {
    const countEl = document.getElementById('an-map-count');
    const res = await API.getWithParams('/analytics/map-data', {}).catch(() => null);
    if (!res?.success) { countEl.textContent = "Couldn't load map data"; return; }
    const pins = res.data?.pins || [];
    countEl.textContent = `${pins.length} check-in${pins.length === 1 ? '' : 's'} — ${Utils.esc(res.data?.date || '')}`;

    if (typeof L === 'undefined') {
      document.getElementById('an-map-el').innerHTML = `<div class="empty-state" style="padding:40px"><h3>Map library unavailable</h3></div>`;
      return;
    }

    if (!this._map) {
      this._map = L.map('an-map-el').setView([9.0820, 8.6753], 6); // Nigeria default center
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap contributors',
        maxZoom: 19,
      }).addTo(this._map);
      this._mapMarkers = L.layerGroup().addTo(this._map);
    } else {
      this._map.invalidateSize();
    }

    this._mapMarkers.clearLayers();
    const statusColor = { present: '#22C55E', late: '#F59E0B', absent: '#EF4444' };
    const bounds = [];
    pins.forEach(p => {
      if (p.lat == null || p.lng == null) return;
      const color = statusColor[p.status] || '#4F6CF7';
      const marker = L.circleMarker([p.lat, p.lng], {
        radius: 8, color, fillColor: color, fillOpacity: 0.75, weight: 2,
      }).bindPopup(`
        <strong>${Utils.esc(p.name || '')}</strong><br>
        ${Utils.esc(p.staff_id || '')}<br>
        ${Utils.esc(p.address || '')}<br>
        <span style="color:${color}">${Utils.esc(p.status || '')}</span>`);
      marker.addTo(this._mapMarkers);
      bounds.push([p.lat, p.lng]);
    });
    if (bounds.length) this._map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  },

  async load() {
    const from = document.getElementById('an-from')?.value || '';
    const to   = document.getElementById('an-to')?.value   || '';
    if (!from || !to) return;

    if (to < from) {
      this._renderTrendError('End date is before the start date.');
      this._tableError('an-late-table');
      this._tableError('an-dept-table');
      return;
    }

    const [trendRes, lateRes, deptRes] = await Promise.all([
      API.getWithParams('/analytics/trend', { from, to }).catch(() => null),
      API.getWithParams('/analytics/lateness', { from, to, limit: 10 }).catch(() => null),
      API.getWithParams('/analytics/department-summary', { from, to }).catch(() => null),
    ]);

    // Each section renders independently — one failure never blocks the others
    // or leaves a spinner/skeleton stuck.
    try {
      if (trendRes?.success) this._renderTrend(trendRes.data || []);
      else this._renderTrendError();
    } catch (e) { console.error('[Analytics] trend render failed', e); this._renderTrendError(); }

    try {
      if (lateRes?.success) this._renderLate(lateRes.data || []);
      else this._tableError('an-late-table');
    } catch (e) { console.error('[Analytics] lateness render failed', e); this._tableError('an-late-table'); }

    try {
      if (deptRes?.success) this._renderDept(deptRes.data || []);
      else this._tableError('an-dept-table');
    } catch (e) { console.error('[Analytics] dept render failed', e); this._tableError('an-dept-table'); }
  },

  _renderTrendError(msg) {
    const kpi = document.getElementById('an-kpi-row');
    if (kpi) kpi.innerHTML = `
      <div class="card" style="grid-column:1/-1">
        <div class="card-body" style="text-align:center;padding:24px">
          <div style="font-size:1.6rem;margin-bottom:6px">⚠️</div>
          <p class="text-muted text-sm" style="margin-bottom:10px">${Utils.esc(msg || "Couldn't load attendance analytics.")}</p>
          <button class="btn btn-secondary btn-sm" onclick="AnalyticsModule.load()">Retry</button>
        </div>
      </div>`;
    this._destroyChart('trend');
    this._destroyChart('doughnut');
  },

  _tableError(id) {
    const el = document.getElementById(id);
    if (el) el.innerHTML = `
      <div class="empty-state" style="padding:24px">
        <div class="empty-state-icon">⚠️</div>
        <h3>Couldn't load</h3>
        <button class="btn btn-secondary btn-sm" style="margin-top:8px" onclick="AnalyticsModule.load()">Retry</button>
      </div>`;
  },

  _renderTrend(data) {
    // KPI totals
    const totals = data.reduce((acc, row) => {
      acc.present  += parseInt(row.present  || 0);
      acc.late     += parseInt(row.late     || 0);
      acc.absent   += parseInt(row.absent   || 0);
      acc.on_leave += parseInt(row.on_leave || 0);
      return acc;
    }, { present: 0, late: 0, absent: 0, on_leave: 0 });

    const total = totals.present + totals.late + totals.absent + totals.on_leave;
    const rate  = total > 0 ? Math.round((totals.present + totals.late) * 100 / total) : 0;

    document.getElementById('an-kpi-row').innerHTML = `
      <div class="card">
        <div class="card-body">
          <div class="stat-icon green" style="margin-bottom:8px"><i data-lucide="user-check" style="width:20px;height:20px"></i></div>
          <div style="font-size:1.8rem;font-weight:800;color:var(--success)">${totals.present + totals.late}</div>
          <div class="text-muted text-sm">Present Days</div>
        </div>
      </div>
      <div class="card">
        <div class="card-body">
          <div class="stat-icon red" style="margin-bottom:8px"><i data-lucide="user-x" style="width:20px;height:20px"></i></div>
          <div style="font-size:1.8rem;font-weight:800;color:var(--danger)">${totals.absent}</div>
          <div class="text-muted text-sm">Absent Days</div>
        </div>
      </div>
      <div class="card">
        <div class="card-body">
          <div class="stat-icon yellow" style="margin-bottom:8px"><i data-lucide="clock" style="width:20px;height:20px"></i></div>
          <div style="font-size:1.8rem;font-weight:800;color:var(--warning)">${totals.late}</div>
          <div class="text-muted text-sm">Late Arrivals</div>
        </div>
      </div>
      <div class="card">
        <div class="card-body">
          <div class="stat-icon blue" style="margin-bottom:8px"><i data-lucide="trending-up" style="width:20px;height:20px"></i></div>
          <div style="font-size:1.8rem;font-weight:800;color:var(--primary)">${rate}%</div>
          <div class="text-muted text-sm">Attendance Rate</div>
        </div>
      </div>`;
    safeIcons();

    // Line chart. "Present" = everyone who attended (includes late arrivals) so it
    // reflects real headcount; "Late" is drawn as a distinct overlay line showing
    // how many of those were late. "Absent" = no-shows.
    const labels  = data.map(r => Utils.formatDate(r.date, { month: 'short', day: 'numeric' }));
    const present = data.map(r => (parseInt(r.present)||0) + (parseInt(r.late)||0));
    const absent  = data.map(r => parseInt(r.absent)  || 0);
    const late    = data.map(r => parseInt(r.late)    || 0);

    this._destroyChart('trend');
    const ctx = document.getElementById('chart-trend')?.getContext('2d');
    if (!ctx) return;
    this._charts['trend'] = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: 'Present', data: present, borderColor: '#22C55E', backgroundColor: 'rgba(34,197,94,0.1)', tension: 0.4, fill: true },
          { label: 'Late',    data: late,    borderColor: '#F59E0B', backgroundColor: 'rgba(245,158,11,0.15)', borderWidth: 2, tension: 0.4, fill: false },
          { label: 'Absent',  data: absent,  borderColor: '#EF4444', backgroundColor: 'rgba(239,68,68,0.1)',  tension: 0.4, fill: true },
        ],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, resizeDelay: 100,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
        scales: { y: { beginAtZero: true, ticks: { font: { size: 10 } } }, x: { ticks: { font: { size: 10 }, maxTicksLimit: 10 } } },
      },
    });

    // Doughnut
    this._destroyChart('doughnut');
    const ctx2 = document.getElementById('chart-doughnut')?.getContext('2d');
    if (!ctx2) return;
    this._charts['doughnut'] = new Chart(ctx2, {
      type: 'doughnut',
      data: {
        labels: ['Present', 'Absent', 'Late', 'On Leave'],
        datasets: [{
          data: [totals.present, totals.absent, totals.late, totals.on_leave],
          backgroundColor: ['#22C55E', '#EF4444', '#F59E0B', '#4F6CF7'],
          borderWidth: 2,
          borderColor: '#fff',
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, animation: false, resizeDelay: 100,
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
        cutout: '65%',
      },
    });
  },

  _renderLate(data) {
    const wrap = document.getElementById('an-late-table');
    if (!data.length) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🎉</div><h3>No late arrivals</h3><p class="text-muted text-sm">in this period</p></div>`;
      return;
    }
    wrap.innerHTML = `<table>
      <thead><tr><th>#</th><th>Employee</th><th>Late Days</th><th>Late %</th></tr></thead>
      <tbody>
        ${data.map((r, i) => `
          <tr>
            <td class="text-muted">${i+1}</td>
            <td>
              <div style="display:flex;align-items:center;gap:8px">
                ${r.photo ? `<img src="/Attendance/${r.photo}" class="emp-avatar-sm">` : `<div class="emp-avatar-sm">${Utils.getInitials(r.first_name+' '+r.last_name)}</div>`}
                <div>
                  <div style="font-weight:600;font-size:0.875rem">${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</div>
                  <div class="text-muted text-xs">${r.dept_name ? Utils.esc(r.dept_name) : ''}</div>
                </div>
              </div>
            </td>
            <td>
              <div style="display:flex;align-items:center;gap:8px">
                <div style="background:var(--warning);height:6px;border-radius:3px;width:${Math.min(r.late_count*8,100)}px"></div>
                <strong>${r.late_count}</strong>
              </div>
            </td>
            <td><span class="badge ${r.late_pct > 30 ? 'badge-absent' : r.late_pct > 15 ? 'badge-leave' : 'badge-present'}">${r.late_pct}%</span></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  },

  _renderDept(data) {
    const wrap = document.getElementById('an-dept-table');
    if (!data.length) {
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-icon">🏢</div><h3>No department data</h3></div>`;
      return;
    }
    wrap.innerHTML = `<table>
      <thead><tr><th>Department</th><th>Staff</th><th>Attendance Rate</th><th>Absences</th></tr></thead>
      <tbody>
        ${data.map(r => `
          <tr>
            <td><strong>${Utils.esc(r.dept_name)}</strong></td>
            <td class="text-muted">${r.employee_count}</td>
            <td>
              <div style="display:flex;align-items:center;gap:8px">
                <div style="flex:1;background:var(--border-light);border-radius:4px;height:6px;min-width:60px;position:relative">
                  <div style="position:absolute;left:0;top:0;height:100%;border-radius:4px;
                    background:${r.attendance_rate >= 90 ? 'var(--success)' : r.attendance_rate >= 70 ? 'var(--warning)' : 'var(--danger)'};
                    width:${r.attendance_rate || 0}%"></div>
                </div>
                <span style="font-weight:600;font-size:0.85rem">${r.attendance_rate || 0}%</span>
              </div>
            </td>
            <td><span class="badge badge-absent">${r.absent || 0}</span></td>
          </tr>`).join('')}
      </tbody>
    </table>`;
  },

  _destroyChart(key) {
    if (this._charts[key]) { this._charts[key].destroy(); delete this._charts[key]; }
  },
};
