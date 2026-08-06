/* ============================================================
   SmartAttend — Attendance Correction Requests Module
============================================================ */

const CorrectionsModule = {

  async render() {
    const content = document.getElementById('page-content');
    const user    = AuthModule.getUser();
    const isHR    = ['hr_manager','org_admin','super_admin'].includes(user?.role);

    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Attendance Corrections</h1>
          <p class="page-subtitle">${isHR ? 'Review and approve employee correction requests' : 'Submit and track your attendance correction requests'}</p>
        </div>
        ${!isHR ? `
        <button class="btn btn-primary" onclick="CorrectionsModule.openRequestModal()">
          <i data-lucide="plus" style="width:16px;height:16px"></i> New Request
        </button>` : ''}
      </div>

      <!-- Filter Tabs -->
      <div class="tabs" style="margin-bottom:20px">
        <button class="tab-btn active" onclick="CorrectionsModule.setFilter('all',this)">All</button>
        <button class="tab-btn" onclick="CorrectionsModule.setFilter('pending',this)">Pending</button>
        <button class="tab-btn" onclick="CorrectionsModule.setFilter('approved',this)">Approved</button>
        <button class="tab-btn" onclick="CorrectionsModule.setFilter('rejected',this)">Rejected</button>
      </div>

      <div class="card">
        <div class="table-wrapper" id="corrections-table-wrap">
          <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
        </div>
      </div>

      <!-- Request Modal -->
      <div class="modal-overlay" id="corr-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Request Attendance Correction</span>
            <button class="modal-close" onclick="CorrectionsModule.closeModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="alert" style="background:rgba(79,108,247,0.08);border-radius:8px;padding:10px 14px;margin-bottom:16px;font-size:0.85rem;color:var(--primary)">
              <i data-lucide="info" style="width:14px;height:14px;vertical-align:middle;margin-right:6px"></i>
              Submit this form if you were present but your attendance was not recorded correctly.
            </div>
            <div class="form-group">
              <label class="form-label">Date <span class="required">*</span></label>
              <input type="date" id="corr-date" class="form-control" max="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Correct Check-in Time</label>
                <input type="time" id="corr-checkin" class="form-control">
              </div>
              <div class="form-group">
                <label class="form-label">Correct Check-out Time</label>
                <input type="time" id="corr-checkout" class="form-control">
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Reason <span class="required">*</span></label>
              <textarea id="corr-reason" class="form-control" rows="3"
                placeholder="Explain why this correction is needed (min. 10 characters)..."></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="CorrectionsModule.closeModal()">Cancel</button>
            <button class="btn btn-primary" onclick="CorrectionsModule.submitRequest()">Submit Request</button>
          </div>
        </div>
      </div>

      <!-- Review Modal (HR) -->
      <div class="modal-overlay" id="corr-review-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Review Correction Request</span>
            <button class="modal-close" onclick="CorrectionsModule.closeReviewModal()">✕</button>
          </div>
          <div class="modal-body" id="corr-review-body"></div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="CorrectionsModule.closeReviewModal()">Cancel</button>
            <button class="btn btn-danger" onclick="CorrectionsModule.doReview('rejected')">Reject</button>
            <button class="btn btn-success" onclick="CorrectionsModule.doReview('approved')">Approve</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    this._filter = 'all';
    await this.loadTable();
  },

  _filter: 'all',
  _reviewId: null,

  setFilter(status, btn) {
    this._filter = status;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.loadTable();
  },

  async loadTable() {
    const params = { limit: 50 };
    if (this._filter !== 'all') params.status = this._filter;
    const res = await API.getWithParams('/corrections', params);
    const wrap = document.getElementById('corrections-table-wrap');
    if (!res?.success) { wrap.innerHTML = '<div class="empty-state"><p class="text-muted">Failed to load</p></div>'; return; }

    const user = AuthModule.getUser();
    const isHR = ['hr_manager','org_admin','super_admin'].includes(user?.role);

    if (!res.data.length) {
      wrap.innerHTML = `<div class="empty-state">
        <div class="empty-state-icon">✅</div>
        <h3>No correction requests</h3>
        <p class="text-muted text-sm">${this._filter !== 'all' ? 'No ' + this._filter + ' requests' : 'All clear!'}</p>
      </div>`;
      return;
    }

    const statusBadge = s => ({
      pending:  '<span class="badge badge-leave">Pending</span>',
      approved: '<span class="badge badge-present">Approved</span>',
      rejected: '<span class="badge badge-absent">Rejected</span>',
    })[s] || s;

    wrap.innerHTML = `<table>
      <thead><tr>
        ${isHR ? '<th>Employee</th>' : ''}
        <th>Date</th>
        <th>Requested Check-in</th>
        <th>Requested Check-out</th>
        <th>Current Status</th>
        <th>Status</th>
        <th>Submitted</th>
        ${isHR ? '<th>Actions</th>' : ''}
      </tr></thead>
      <tbody>
        ${res.data.map(c => `
          <tr>
            ${isHR ? `<td>
              <div class="emp-name-cell">
                ${c.photo ? `<img src="/Attendance/${c.photo}" class="emp-avatar-sm">` : `<div class="emp-avatar-sm">${Utils.getInitials(c.first_name+' '+c.last_name)}</div>`}
                <div>
                  <div style="font-weight:600">${Utils.esc(c.first_name)} ${Utils.esc(c.last_name)}</div>
                  <div class="text-muted text-xs">${Utils.esc(c.staff_id)} ${c.dept_name ? '• '+Utils.esc(c.dept_name) : ''}</div>
                </div>
              </div>
            </td>` : ''}
            <td><strong>${Utils.formatDate(c.correction_date)}</strong></td>
            <td>${c.requested_check_in ? Utils.formatTime(c.requested_check_in) : '<span class="text-muted">—</span>'}</td>
            <td>${c.requested_check_out ? Utils.formatTime(c.requested_check_out) : '<span class="text-muted">—</span>'}</td>
            <td>${c.current_status ? statusBadge(c.current_status) : '<span class="text-muted">No record</span>'}</td>
            <td>${statusBadge(c.status)}</td>
            <td class="text-muted text-sm">${Utils.timeAgo(c.created_at)}</td>
            ${isHR ? `<td>
              ${c.status === 'pending' ? `
                <button class="btn btn-ghost btn-sm" onclick="CorrectionsModule.openReview(${c.id})" title="Review">
                  <i data-lucide="check-circle" style="width:15px;height:15px;color:var(--primary)"></i>
                </button>` : ''}
            </td>` : ''}
          </tr>`).join('')}
      </tbody>
    </table>`;
    safeIcons();
  },

  openRequestModal() {
    const today = new Date().toISOString().split('T')[0];
    document.getElementById('corr-date').value     = '';
    document.getElementById('corr-checkin').value  = '';
    document.getElementById('corr-checkout').value = '';
    document.getElementById('corr-reason').value   = '';
    document.getElementById('corr-modal').classList.add('open');
    safeIcons();
  },

  closeModal() { document.getElementById('corr-modal').classList.remove('open'); },

  async submitRequest() {
    const date    = document.getElementById('corr-date').value;
    const reason  = document.getElementById('corr-reason').value.trim();
    const checkIn = document.getElementById('corr-checkin').value;
    const checkout= document.getElementById('corr-checkout').value;

    if (!date)   return Toast.error('Validation', 'Please select a date');
    if (!reason || reason.length < 10) return Toast.error('Validation', 'Reason must be at least 10 characters');

    // Format datetime strings if time provided
    const fmt = (d, t) => t ? `${d} ${t}:00` : null;

    const body = {
      correction_date:      date,
      reason,
      requested_check_in:   fmt(date, checkIn),
      requested_check_out:  fmt(date, checkout),
    };

    const res = await API.post('/corrections', body);
    if (res?.success) {
      this.closeModal();
      Toast.success('Submitted', 'Your correction request has been sent to HR');
      await this.loadTable();
    } else {
      Toast.error('Error', res?.message || 'Failed to submit correction request');
    }
  },

  openReview(id) {
    this._reviewId = id;
    const body = document.getElementById('corr-review-body');
    body.innerHTML = `
      <div class="form-group">
        <label class="form-label">Review Note (optional)</label>
        <textarea id="review-note" class="form-control" rows="3" placeholder="Add a note for the employee..."></textarea>
      </div>`;
    document.getElementById('corr-review-modal').classList.add('open');
    safeIcons();
  },

  closeReviewModal() { document.getElementById('corr-review-modal').classList.remove('open'); },

  async doReview(status) {
    const note = document.getElementById('review-note')?.value || '';
    const res  = await API.patch(`/corrections/${this._reviewId}/review`, { status, note });
    if (res?.success) {
      this.closeReviewModal();
      Toast.success(status === 'approved' ? 'Approved' : 'Rejected', 'Correction request reviewed');
      await this.loadTable();
    } else {
      Toast.error('Error', res?.message || 'Failed to review correction request');
    }
  },
};
