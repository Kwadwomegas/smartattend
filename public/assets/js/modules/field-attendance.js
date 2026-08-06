/* ============================================================
   SmartAttend — Field Attendance Requests Module (HR / Admin)
   Review temporary field-assignment requests and monitor the
   resulting off-site attendance (GPS, address, map, photos).
============================================================ */

const FieldAttendanceModule = {

  _filter: 'all',
  _reviewId: null,
  _rows: [],

  async render() {
    const content = document.getElementById('page-content');

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Field Attendance Requests</h1>
          <p class="page-subtitle">Approve off-site work and verify field attendance locations</p>
        </div>
      </div>

      <!-- Stat cards -->
      <div class="stat-grid" id="fa-stats" style="margin-bottom:20px">
        ${this._skeletonStats()}
      </div>

      <!-- Filter Tabs -->
      <div class="tabs" style="margin-bottom:16px">
        <button class="tab-btn active" onclick="FieldAttendanceModule.setFilter('all',this)">All</button>
        <button class="tab-btn" onclick="FieldAttendanceModule.setFilter('pending',this)">Pending</button>
        <button class="tab-btn" onclick="FieldAttendanceModule.setFilter('approved',this)">Approved</button>
        <button class="tab-btn" onclick="FieldAttendanceModule.setFilter('info_requested',this)">Info Requested</button>
        <button class="tab-btn" onclick="FieldAttendanceModule.setFilter('rejected',this)">Rejected</button>
      </div>

      <div class="card">
        <div class="table-wrapper" id="fa-table-wrap">
          <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
        </div>
      </div>

      <!-- Review Modal -->
      <div class="modal-overlay" id="fa-review-modal">
        <div class="modal" style="max-width:560px">
          <div class="modal-header">
            <span class="modal-title">Review Field Attendance Request</span>
            <button class="modal-close" onclick="FieldAttendanceModule.closeReview()">✕</button>
          </div>
          <div class="modal-body" id="fa-review-body"></div>
          <div class="modal-footer" style="flex-wrap:wrap;gap:8px">
            <button class="btn btn-secondary" onclick="FieldAttendanceModule.closeReview()">Cancel</button>
            <button class="btn btn-warning" onclick="FieldAttendanceModule.doReview('info_requested')">Request Info</button>
            <button class="btn btn-danger" onclick="FieldAttendanceModule.doReview('rejected')">Reject</button>
            <button class="btn btn-success" onclick="FieldAttendanceModule.doReview('approved')">Approve</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    this._filter = 'all';
    await Promise.all([this.loadStats(), this.loadTable()]);
  },

  _skeletonStats() {
    return Array(5).fill('').map(() => `
      <div class="stat-card" style="gap:14px">
        <div class="skeleton" style="width:42px;height:42px;border-radius:10px;flex-shrink:0"></div>
        <div style="flex:1">
          <div class="skeleton" style="height:24px;width:48px;border-radius:6px;margin-bottom:6px"></div>
          <div class="skeleton" style="height:12px;width:80px;border-radius:6px"></div>
        </div>
      </div>`).join('');
  },

  async loadStats() {
    const res = await API.get('/field-attendance/stats');
    const el  = document.getElementById('fa-stats');
    if (!el) return;
    if (!res?.success) { el.innerHTML = ''; return; }
    const s = res.data;
    const card = (icon, color, value, label) => `
      <div class="stat-card">
        <div class="stat-icon ${color}"><i data-lucide="${icon}" style="width:20px;height:20px"></i></div>
        <div class="stat-info">
          <div class="stat-value">${value}</div>
          <div class="stat-label">${label}</div>
        </div>
      </div>`;
    el.innerHTML =
      card('clock',          'yellow', s.pending,   'Pending') +
      card('map-pin',        'blue',   s.active,    'Active Today') +
      card('check-circle',   'green',  s.approved,  'Approved') +
      card('flag',           'purple', s.completed, 'Completed') +
      card('x-circle',       'red',    s.rejected,  'Rejected');
    safeIcons();
  },

  setFilter(status, btn) {
    this._filter = status;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.loadTable();
  },

  async loadTable() {
    const params = { limit: 50 };
    if (this._filter !== 'all') params.status = this._filter;
    const res  = await API.getWithParams('/field-attendance', params);
    const wrap = document.getElementById('fa-table-wrap');
    if (!wrap) return;
    if (!res?.success) { wrap.innerHTML = '<div class="empty-state"><p class="text-muted">Failed to load</p></div>'; return; }

    this._rows = res.data;

    if (!res.data.length) {
      wrap.innerHTML = `<div class="empty-state">
        <div class="empty-state-icon">🗺️</div>
        <h3>No field attendance requests</h3>
        <p class="text-muted text-sm">${this._filter !== 'all' ? 'No ' + this._filter.replace('_',' ') + ' requests' : 'Nothing here yet.'}</p>
      </div>`;
      return;
    }

    wrap.innerHTML = `<table>
      <thead><tr>
        <th>Employee</th>
        <th>Date</th>
        <th>Time Window</th>
        <th>Expected Location</th>
        <th>Field Attendance</th>
        <th>Status</th>
        <th>Actions</th>
      </tr></thead>
      <tbody>
        ${res.data.map(r => this._row(r)).join('')}
      </tbody>
    </table>`;
    safeIcons();
  },

  _statusBadge(s) {
    return ({
      pending:        '<span class="badge badge-leave">Pending</span>',
      approved:       '<span class="badge badge-present">Approved</span>',
      rejected:       '<span class="badge badge-absent">Rejected</span>',
      info_requested: '<span class="badge" style="background:rgba(245,158,11,0.15);color:#92400e">Info Requested</span>',
      cancelled:      '<span class="badge" style="background:var(--border-light);color:var(--text-muted)">Cancelled</span>',
    })[s] || s;
  },

  _row(r) {
    const name = `${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}`;
    const timeWindow = `${(r.start_time||'').slice(0,5)} – ${(r.end_time||'').slice(0,5)}`;

    // Field attendance cell: show clock in/out + a map button if recorded
    let attCell = '<span class="text-muted text-sm">Not clocked in</span>';
    if (r.attendance_id && r.check_in) {
      const ci = Utils.formatTime(r.check_in);
      const co = r.check_out ? Utils.formatTime(r.check_out) : '—';
      attCell = `
        <div style="font-size:0.8rem;line-height:1.5">
          <div>In: <strong>${ci}</strong> &nbsp; Out: <strong>${co}</strong></div>
          <button class="btn btn-ghost btn-sm" style="padding:2px 6px;color:var(--primary)"
            onclick="AttendanceModule.viewOnMap(${r.attendance_id}, '${name.replace(/'/g, "\\'")}')">
            <i data-lucide="map-pin" style="width:13px;height:13px"></i> View on Map
          </button>
        </div>`;
    }

    return `<tr>
      <td>
        <div class="emp-name-cell">
          ${r.photo ? `<img src="/Attendance/${r.photo}" class="emp-avatar-sm">` : `<div class="emp-avatar-sm">${Utils.getInitials(r.first_name+' '+r.last_name)}</div>`}
          <div>
            <div style="font-weight:600">${name}</div>
            <div class="text-muted text-xs">${Utils.esc(r.staff_id||'')} ${r.dept_name ? '• '+Utils.esc(r.dept_name) : ''}</div>
          </div>
        </div>
      </td>
      <td><strong>${Utils.formatDate(r.request_date)}</strong></td>
      <td>${timeWindow}</td>
      <td style="max-width:180px"><span class="truncate" title="${Utils.esc(r.expected_location)}">${Utils.esc(r.expected_location)}</span></td>
      <td>${attCell}</td>
      <td>${this._statusBadge(r.status)}</td>
      <td>
        <button class="btn btn-ghost btn-sm" onclick="FieldAttendanceModule.openReview(${r.id})" title="View / Review">
          <i data-lucide="${(r.status==='pending'||r.status==='info_requested') ? 'check-circle' : 'eye'}" style="width:15px;height:15px;color:var(--primary)"></i>
        </button>
      </td>
    </tr>`;
  },

  openReview(id) {
    const r = this._rows.find(x => +x.id === +id);
    if (!r) return;
    this._reviewId = id;
    const reviewable = r.status === 'pending' || r.status === 'info_requested';
    const name = `${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}`;

    const detailRow = (label, val) => `
      <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid var(--border-light)">
        <span class="text-muted text-sm">${label}</span>
        <span style="font-weight:600;font-size:0.85rem;text-align:right;max-width:60%">${val}</span>
      </div>`;

    document.getElementById('fa-review-body').innerHTML = `
      <div style="margin-bottom:14px">
        ${detailRow('Employee', name)}
        ${detailRow('Date', Utils.formatDate(r.request_date))}
        ${detailRow('Time Window', `${(r.start_time||'').slice(0,5)} – ${(r.end_time||'').slice(0,5)}`)}
        ${detailRow('Expected Location', Utils.esc(r.expected_location))}
        ${detailRow('Status', this._statusBadge(r.status))}
        ${r.reviewed_by_email ? detailRow('Reviewed By', Utils.esc(r.reviewed_by_email)) : ''}
      </div>
      <div class="form-group">
        <label class="form-label">Reason for Field Assignment</label>
        <div style="background:var(--bg);border-radius:8px;padding:10px 12px;font-size:0.85rem">${Utils.esc(r.reason)}</div>
      </div>
      ${r.notes ? `<div class="form-group">
        <label class="form-label">Supporting Notes</label>
        <div style="background:var(--bg);border-radius:8px;padding:10px 12px;font-size:0.85rem;white-space:pre-line">${Utils.esc(r.notes)}</div>
      </div>` : ''}
      ${r.review_note ? `<div class="form-group">
        <label class="form-label">Previous Review Note</label>
        <div style="background:rgba(245,158,11,0.08);border-radius:8px;padding:10px 12px;font-size:0.85rem">${Utils.esc(r.review_note)}</div>
      </div>` : ''}
      ${r.attendance_id && r.check_in ? `<div class="form-group">
        <button class="btn btn-secondary btn-sm" onclick="AttendanceModule.viewOnMap(${r.attendance_id}, '${name.replace(/'/g, "\\'")}')">
          <i data-lucide="map-pin" style="width:14px;height:14px"></i> View Attendance Location on Map
        </button>
      </div>` : ''}
      ${reviewable ? `<div class="form-group" style="margin-top:8px">
        <label class="form-label">Review Note ${'<span class="text-muted text-xs">(required for "Request Info")</span>'}</label>
        <textarea id="fa-review-note" class="form-control" rows="3" placeholder="Add a note for the employee…"></textarea>
      </div>` : ''}`;

    // Hide action buttons for already-reviewed requests
    const footer = document.querySelector('#fa-review-modal .modal-footer');
    if (footer) {
      footer.querySelectorAll('.btn-warning,.btn-danger,.btn-success').forEach(b => {
        b.style.display = reviewable ? '' : 'none';
      });
    }

    document.getElementById('fa-review-modal').classList.add('open');
    safeIcons();
  },

  closeReview() { document.getElementById('fa-review-modal').classList.remove('open'); },

  async doReview(status) {
    const note = document.getElementById('fa-review-note')?.value?.trim() || '';
    if (status === 'info_requested' && !note) {
      return Toast.error('Note required', 'Please describe the information you need from the employee');
    }
    const res = await API.patch(`/field-attendance/${this._reviewId}/review`, { status, note });
    if (res?.success) {
      this.closeReview();
      const verb = { approved: 'Approved', rejected: 'Rejected', info_requested: 'Info requested' }[status];
      Toast.success(verb, 'Field attendance request updated');
      await Promise.all([this.loadStats(), this.loadTable()]);
    } else {
      Toast.error('Error', res?.message || 'Failed to review request');
    }
  },
};
