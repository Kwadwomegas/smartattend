/* ============================================================
   SmartAttend — Early Clock-Out Requests Module (HR / Admin)
   Review staff requests to clock out before the allowed time.
============================================================ */

const EarlyCheckoutModule = {

  _filter: 'pending',
  _reviewId: null,

  async render() {
    const content = document.getElementById('page-content');
    content.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Early Clock-Out Requests</h1>
          <p class="page-subtitle">Approve or reject staff requests to leave before the allowed clock-out time</p>
        </div>
      </div>

      <div class="tabs" style="margin-bottom:20px">
        <button class="tab-btn active" onclick="EarlyCheckoutModule.setFilter('pending',this)">Pending</button>
        <button class="tab-btn" onclick="EarlyCheckoutModule.setFilter('approved',this)">Approved</button>
        <button class="tab-btn" onclick="EarlyCheckoutModule.setFilter('rejected',this)">Rejected</button>
        <button class="tab-btn" onclick="EarlyCheckoutModule.setFilter('all',this)">All</button>
      </div>

      <div class="card">
        <div class="table-wrapper" id="eco-table-wrap">
          <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
        </div>
      </div>

      <div class="modal-overlay" id="eco-review-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Review Early Clock-Out Request</span>
            <button class="modal-close" onclick="EarlyCheckoutModule.closeReview()">✕</button>
          </div>
          <div class="modal-body" id="eco-review-body"></div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="EarlyCheckoutModule.closeReview()">Cancel</button>
            <button class="btn btn-danger" onclick="EarlyCheckoutModule.doReview('rejected')">Reject</button>
            <button class="btn btn-success" onclick="EarlyCheckoutModule.doReview('approved')">Approve</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    this._filter = 'pending';
    await this.loadTable();
  },

  setFilter(status, btn) {
    this._filter = status;
    document.querySelectorAll('#page-content .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    this.loadTable();
  },

  _statusBadge(s) {
    return ({
      pending:   '<span class="badge badge-leave">Pending</span>',
      approved:  '<span class="badge badge-present">Approved</span>',
      rejected:  '<span class="badge badge-absent">Rejected</span>',
      cancelled: '<span class="badge" style="background:var(--border-light);color:var(--text-muted)">Cancelled</span>',
    })[s] || s;
  },

  async loadTable() {
    const params = { limit: 50 };
    if (this._filter !== 'all') params.status = this._filter;
    const res  = await API.getWithParams('/early-checkout', params);
    const wrap = document.getElementById('eco-table-wrap');
    if (!wrap) return;
    if (!res?.success) { wrap.innerHTML = '<div class="empty-state"><p class="text-muted">Failed to load</p></div>'; return; }
    this._rows = res.data;

    if (!res.data.length) {
      wrap.innerHTML = `<div class="empty-state">
        <div class="empty-state-icon">🕓</div>
        <h3>No early clock-out requests</h3>
        <p class="text-muted text-sm">${this._filter !== 'all' ? 'No ' + this._filter + ' requests' : 'Nothing here yet.'}</p>
      </div>`;
      return;
    }

    wrap.innerHTML = `<table>
      <thead><tr>
        <th>Employee</th><th>Date</th><th>Reason</th><th>Status</th><th>Submitted</th><th>Actions</th>
      </tr></thead>
      <tbody>
        ${res.data.map(r => `
          <tr>
            <td>
              <div class="emp-name-cell">
                ${r.photo ? `<img src="/Attendance/${r.photo}" class="emp-avatar-sm">` : `<div class="emp-avatar-sm">${Utils.getInitials(r.first_name+' '+r.last_name)}</div>`}
                <div>
                  <div style="font-weight:600">${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</div>
                  <div class="text-muted text-xs">${Utils.esc(r.staff_id||'')} ${r.dept_name ? '• '+Utils.esc(r.dept_name) : ''}</div>
                </div>
              </div>
            </td>
            <td><strong>${Utils.formatDate(r.request_date)}</strong></td>
            <td style="max-width:280px"><span title="${Utils.esc(r.reason)}">${Utils.esc(r.reason)}</span></td>
            <td>${this._statusBadge(r.status)}</td>
            <td class="text-muted text-sm">${Utils.timeAgo(r.created_at)}</td>
            <td>
              ${r.status === 'pending' ? `
                <button class="btn btn-ghost btn-sm" onclick="EarlyCheckoutModule.openReview(${r.id})" title="Review">
                  <i data-lucide="check-circle" style="width:15px;height:15px;color:var(--primary)"></i>
                </button>` : '<span class="text-muted text-xs">—</span>'}
            </td>
          </tr>`).join('')}
      </tbody>
    </table>`;
    safeIcons();
  },

  openReview(id) {
    this._reviewId = id;
    const r = (this._rows || []).find(x => +x.id === +id);
    document.getElementById('eco-review-body').innerHTML = `
      ${r ? `<div style="margin-bottom:14px;font-size:0.9rem">
        <div><strong>${Utils.esc(r.first_name)} ${Utils.esc(r.last_name)}</strong> — ${Utils.formatDate(r.request_date)}</div>
        <div style="margin-top:8px;background:var(--bg);border-radius:8px;padding:10px 12px">${Utils.esc(r.reason)}</div>
      </div>` : ''}
      <div class="form-group">
        <label class="form-label">Note (optional)</label>
        <textarea id="eco-note" class="form-control" rows="2" placeholder="Add a note for the employee…"></textarea>
      </div>`;
    document.getElementById('eco-review-modal').classList.add('open');
    safeIcons();
  },

  closeReview() { document.getElementById('eco-review-modal').classList.remove('open'); },

  async doReview(status) {
    const note = document.getElementById('eco-note')?.value || '';
    const res  = await API.patch(`/early-checkout/${this._reviewId}/review`, { status, note });
    if (res?.success) {
      this.closeReview();
      Toast.success(status === 'approved' ? 'Approved' : 'Rejected', 'Early clock-out request reviewed');
      await this.loadTable();
    } else {
      Toast.error('Error', res?.message || 'Failed to review request');
    }
  },
};
