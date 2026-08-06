/* ============================================================
   SmartAttend — Dashboard Module
============================================================ */

const DashboardModule = {
  charts: {},

  async render() {
    const content = document.getElementById('page-content');
    const user    = AuthModule.getUser();

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Good ${this.greeting()}, ${this.firstName(user)} 👋</h1>
          <p class="page-subtitle">Here's what's happening with your workforce today</p>
        </div>
        <div class="flex gap-2">
          <button class="btn btn-secondary btn-sm" onclick="DashboardModule.refresh()">
            <i data-lucide="refresh-cw" style="width:14px;height:14px"></i> Refresh
          </button>
          <button class="btn btn-primary btn-sm" onclick="App.navigate('reports')">
            <i data-lucide="file-text" style="width:14px;height:14px"></i> View Reports
          </button>
        </div>
      </div>

      <!-- Stat Cards -->
      <div class="stat-grid" id="stat-grid">
        ${this.skeletonStats()}
      </div>

      <!-- Charts Row -->
      <div class="grid-2 mb-6">
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Attendance Trend</div>
              <div class="card-subtitle">Last 30 days</div>
            </div>
          </div>
          <div class="card-body">
            <div class="chart-container" style="height:220px">
              <canvas id="trend-chart"></canvas>
            </div>
          </div>
        </div>
        <div class="card">
          <div class="card-header">
            <div>
              <div class="card-title">Today's Breakdown</div>
              <div class="card-subtitle">Status distribution</div>
            </div>
          </div>
          <div class="card-body">
            <div class="chart-container" style="height:220px">
              <canvas id="donut-chart"></canvas>
            </div>
          </div>
        </div>
      </div>

      <!-- Bottom Row -->
      <div class="grid-2">
        <!-- Recent Activity -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Recent Activity</span>
            <button class="btn btn-ghost btn-sm" onclick="App.navigate('attendance')">View all →</button>
          </div>
          <div id="recent-activity">
            <div class="loading-state"><div class="spinner spinner-sm"></div></div>
          </div>
        </div>

        <!-- Department Breakdown -->
        <div class="card">
          <div class="card-header">
            <span class="card-title">Department Summary</span>
            <span class="card-subtitle" id="dept-date"></span>
          </div>
          <div id="dept-breakdown">
            <div class="loading-state"><div class="spinner spinner-sm"></div></div>
          </div>
        </div>
      </div>

      <!-- Birthdays This Month -->
      <div class="card" style="margin-top:24px">
        <div class="card-header">
          <span class="card-title">🎂 Birthdays This Month</span>
          <span class="card-subtitle" id="bday-month"></span>
        </div>
        <div id="bday-list">
          <div class="loading-state"><div class="spinner spinner-sm"></div></div>
        </div>
      </div>`;

    safeIcons();
    await this.loadData();
  },

  async loadData() {
    // Show loading spinners in sub-sections while fetching
    const activityEl = document.getElementById('recent-activity');
    const deptEl     = document.getElementById('dept-breakdown');
    if (activityEl) activityEl.innerHTML = '<div class="loading-state"><div class="spinner spinner-sm"></div></div>';
    if (deptEl)     deptEl.innerHTML     = '<div class="loading-state"><div class="spinner spinner-sm"></div></div>';

    let res;
    try {
      res = await API.get('/dashboard/stats');
    } catch (_) {
      res = null;
    }

    if (!res?.success) {
      this._renderLoadError();
      return;
    }

    const d = res.data;
    this.renderStats(d.today, d.monthly_rate);
    this.renderTrendChart(d.trend);
    this.renderDonutChart(d.today);
    this.renderRecentActivity(d.recent_activity);
    this.renderDeptBreakdown(d.dept_breakdown);
    this.renderBirthdays(d.birthdays, d.month_name);
    const dateEl = document.getElementById('dept-date');
    if (dateEl) dateEl.textContent = new Date().toLocaleDateString('en-NG', {
      weekday: 'short', day: 'numeric', month: 'short'
    });
  },

  _renderLoadError() {
    const statGrid = document.getElementById('stat-grid');
    if (statGrid) {
      statGrid.innerHTML = `
        <div style="grid-column:1/-1;padding:48px 24px;text-align:center">
          <div style="font-size:2.5rem;margin-bottom:12px">⚠️</div>
          <h3 style="margin-bottom:6px;font-size:1.05rem">Could not load dashboard data</h3>
          <p class="text-muted text-sm" style="margin-bottom:18px">
            Check that the API server is running, then try again.
          </p>
          <button class="btn btn-primary btn-sm" onclick="DashboardModule.refresh()">
            Retry
          </button>
        </div>`;
    }
    const activityEl = document.getElementById('recent-activity');
    const deptEl     = document.getElementById('dept-breakdown');
    if (activityEl) activityEl.innerHTML = '';
    if (deptEl)     deptEl.innerHTML     = '';
  },

  async refresh() {
    Toast.info('Refreshing', 'Loading latest data…');
    await this.loadData();
  },

  renderStats(today, rate) {
    const total    = parseInt(today.total_employees || 0);
    const present  = parseInt(today.present || 0) + parseInt(today.late || 0);
    const absent   = parseInt(today.absent || 0);
    const late     = parseInt(today.late || 0);
    const leave    = parseInt(today.on_leave || 0);

    document.getElementById('stat-grid').innerHTML = `
      <div class="stat-card">
        <div class="stat-icon blue"><i data-lucide="users" style="width:22px;height:22px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${total}</div>
          <div class="stat-label">Total Employees</div>
          <div class="stat-trend up">
            <i data-lucide="trending-up" style="width:12px;height:12px"></i>
            Active workforce
          </div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon green"><i data-lucide="user-check" style="width:22px;height:22px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${present}</div>
          <div class="stat-label">Present Today</div>
          <div class="stat-trend ${present >= total * 0.8 ? 'up' : 'down'}">
            <i data-lucide="trending-${present >= total * 0.8 ? 'up' : 'down'}" style="width:12px;height:12px"></i>
            ${total > 0 ? Math.round((present/total)*100) : 0}% attendance rate
          </div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon red"><i data-lucide="user-x" style="width:22px;height:22px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${absent}</div>
          <div class="stat-label">Absent Today</div>
          <div class="stat-trend ${absent === 0 ? 'up' : 'down'}">
            <i data-lucide="trending-${absent === 0 ? 'up' : 'down'}" style="width:12px;height:12px"></i>
            ${absent === 0 ? 'Full attendance!' : absent + ' missing'}
          </div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon yellow"><i data-lucide="clock" style="width:22px;height:22px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${late}</div>
          <div class="stat-label">Late Arrivals</div>
          <div class="stat-trend ${late === 0 ? 'up' : 'down'}">
            <i data-lucide="trending-${late === 0 ? 'up' : 'down'}" style="width:12px;height:12px"></i>
            ${late === 0 ? 'Everyone on time' : late + ' clocked in late'}
          </div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon purple"><i data-lucide="calendar-off" style="width:22px;height:22px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${leave}</div>
          <div class="stat-label">On Leave</div>
          <div class="stat-trend" style="color:var(--text-muted)">
            <i data-lucide="minus" style="width:12px;height:12px"></i>
            Approved leaves
          </div>
        </div>
      </div>
      <div class="stat-card">
        <div class="stat-icon blue" style="background:var(--gradient);color:#fff">
          <i data-lucide="percent" style="width:22px;height:22px"></i>
        </div>
        <div class="stat-info">
          <div class="stat-value">${rate}%</div>
          <div class="stat-label">Monthly Rate</div>
          <div class="stat-trend ${rate >= 80 ? 'up' : 'down'}">
            <i data-lucide="trending-${rate >= 80 ? 'up' : 'down'}" style="width:12px;height:12px"></i>
            This month overall
          </div>
        </div>
      </div>`;
    safeIcons();
  },

  renderTrendChart(trend) {
    const ctx = document.getElementById('trend-chart');
    if (!ctx) return;
    if (typeof Chart === 'undefined') {
      ctx.parentElement.innerHTML = '<div class="empty-state" style="padding:40px"><p class="text-muted text-sm">Chart library loading…</p></div>';
      return;
    }
    if (this.charts.trend) this.charts.trend.destroy();

    const labels  = trend.map(t => Utils.formatDate(t.date, { month: 'short', day: 'numeric' }));
    const present = trend.map(t => parseInt(t.present || 0) + parseInt(t.late || 0)); // total attended
    const late    = trend.map(t => parseInt(t.late || 0));
    const absent  = trend.map(t => parseInt(t.absent || 0));

    this.charts.trend = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Present',
            data: present,
            borderColor: '#4F6CF7',
            backgroundColor: 'rgba(79,108,247,0.08)',
            fill: true,
            tension: 0.4,
            pointRadius: 3,
            pointBackgroundColor: '#4F6CF7',
          },
          {
            label: 'Late',
            data: late,
            borderColor: '#F59E0B',
            backgroundColor: 'rgba(245,158,11,0.12)',
            fill: false,
            borderWidth: 2,
            tension: 0.4,
            pointRadius: 3,
            pointBackgroundColor: '#F59E0B',
          },
          {
            label: 'Absent',
            data: absent,
            borderColor: '#EF4444',
            backgroundColor: 'rgba(239,68,68,0.06)',
            fill: true,
            tension: 0.4,
            pointRadius: 3,
            pointBackgroundColor: '#EF4444',
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top', labels: { font: { family: 'Inter', size: 12 }, boxWidth: 12 } },
          tooltip: { mode: 'index', intersect: false },
        },
        scales: {
          x: { grid: { display: false }, ticks: { font: { size: 11 }, maxTicksLimit: 8 } },
          y: { grid: { color: '#F3F4F6' }, ticks: { font: { size: 11 }, stepSize: 1 } },
        },
      },
    });
  },

  renderDonutChart(today) {
    const ctx = document.getElementById('donut-chart');
    if (!ctx) return;
    if (typeof Chart === 'undefined') return;
    if (this.charts.donut) this.charts.donut.destroy();

    const present = parseInt(today.present || 0);
    const late    = parseInt(today.late || 0);
    const absent  = parseInt(today.absent || 0);
    const leave   = parseInt(today.on_leave || 0);
    const total   = present + late + absent + leave;

    if (total === 0) {
      ctx.parentElement.innerHTML = '<div class="empty-state" style="padding:40px"><div class="empty-state-icon">📊</div><h3>No data yet</h3></div>';
      return;
    }

    this.charts.donut = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: ['Present', 'Late', 'Absent', 'On Leave'],
        datasets: [{
          data: [present, late, absent, leave],
          backgroundColor: ['#10B981', '#F59E0B', '#EF4444', '#3B82F6'],
          borderWidth: 0,
          hoverOffset: 6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { font: { family: 'Inter', size: 12 }, boxWidth: 12, padding: 16 }
          },
        },
      },
    });
  },

  renderRecentActivity(activity) {
    const el = document.getElementById('recent-activity');
    if (!activity?.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📋</div><h3>No activity yet today</h3></div>';
      return;
    }

    el.innerHTML = `
      <div style="overflow:hidden">
        ${activity.map(a => `
          <div style="display:flex;align-items:center;gap:12px;padding:12px 20px;border-bottom:1px solid var(--border-light)">
            ${Utils.avatar(`${a.first_name} ${a.last_name}`, a.photo, 'sm')}
            <div style="flex:1;min-width:0">
              <div class="emp-name truncate">${Utils.esc(a.first_name)} ${Utils.esc(a.last_name)}</div>
              <div class="emp-id">${a.dept_name ? Utils.esc(a.dept_name) : '—'}</div>
            </div>
            <div style="text-align:right">
              ${Utils.statusBadge(a.status)}
              <div style="font-size:0.72rem;color:var(--text-muted);margin-top:3px">
                ${a.check_in ? Utils.formatTime(a.check_in) : '—'}
                ${a.check_out ? ' → ' + Utils.formatTime(a.check_out) : a.check_in ? ' (in)' : ''}
              </div>
            </div>
          </div>
        `).join('')}
      </div>`;
  },

  renderDeptBreakdown(depts) {
    const el = document.getElementById('dept-breakdown');
    if (!depts?.length) {
      el.innerHTML = '<div class="empty-state"><div class="empty-state-icon">🏢</div><h3>No departments configured</h3></div>';
      return;
    }

    el.innerHTML = `
      <div style="padding:8px 0">
        ${depts.map(d => {
          const rate = d.total > 0 ? Math.round((d.present / d.total) * 100) : 0;
          const color = rate >= 80 ? '#10B981' : rate >= 60 ? '#F59E0B' : '#EF4444';
          return `
            <div style="padding:12px 20px;border-bottom:1px solid var(--border-light)">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                <span style="font-weight:600;font-size:0.875rem">${d.department || 'Unassigned'}</span>
                <span style="font-size:0.8rem;font-weight:600;color:${color}">${rate}%</span>
              </div>
              <div style="background:var(--border-light);border-radius:999px;height:6px;overflow:hidden">
                <div style="height:100%;width:${rate}%;background:${color};border-radius:999px;transition:width 0.8s ease"></div>
              </div>
              <div style="display:flex;justify-content:space-between;margin-top:4px;font-size:0.72rem;color:var(--text-muted)">
                <span>${d.present} present</span>
                <span>${d.total} total</span>
              </div>
            </div>`;
        }).join('')}
      </div>`;
  },

  renderBirthdays(birthdays, monthName) {
    const el = document.getElementById('bday-list');
    if (!el) return;
    const monthEl = document.getElementById('bday-month');
    if (monthEl) monthEl.textContent = monthName || '';

    const list = Array.isArray(birthdays) ? birthdays : [];
    if (!list.length) {
      el.innerHTML = `<div class="empty-state" style="padding:24px">
        <div class="empty-state-icon">🎈</div>
        <h3>No birthdays this month</h3>
        <p class="text-muted text-sm">Add staff dates of birth to see them here.</p>
      </div>`;
      return;
    }

    const ord = (d) => {
      if (d % 100 >= 11 && d % 100 <= 13) return d + 'th';
      return d + ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th');
    };

    el.innerHTML = `<div style="padding:4px 0">
      ${list.map(b => `
        <div style="display:flex;align-items:center;gap:12px;padding:11px 20px;border-bottom:1px solid var(--border-light);
          ${b.is_today ? 'background:rgba(79,108,247,0.06)' : ''}">
          ${Utils.avatar(`${b.first_name} ${b.last_name}`, b.photo, 'sm')}
          <div style="flex:1;min-width:0">
            <div class="emp-name truncate">${Utils.esc(b.name)}
              ${b.is_today ? '<span class="badge badge-primary" style="font-size:0.65rem;margin-left:4px">Today 🎉</span>' : ''}</div>
            <div class="emp-id">${b.dept_name ? Utils.esc(b.dept_name) : '—'}</div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div style="font-weight:600;font-size:0.85rem;${b.is_past ? 'color:var(--text-muted)' : ''}">${ord(b.day)}</div>
            ${b.turning != null ? `<div style="font-size:0.72rem;color:var(--text-muted)">turns ${b.turning}</div>` : ''}
          </div>
        </div>`).join('')}
    </div>`;
  },

  skeletonStats() {
    return Array(6).fill('').map(() => `
      <div class="stat-card" style="gap:16px">
        <div class="skeleton" style="width:46px;height:46px;border-radius:10px;flex-shrink:0"></div>
        <div style="flex:1">
          <div class="skeleton" style="height:28px;width:60px;border-radius:6px;margin-bottom:8px"></div>
          <div class="skeleton" style="height:14px;width:90px;border-radius:6px"></div>
        </div>
      </div>`).join('');
  },

  greeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Morning';
    if (h < 17) return 'Afternoon';
    return 'Evening';
  },

  firstName(user) {
    return user?.employee?.first_name || user?.email?.split('@')[0] || 'Admin';
  },
};
