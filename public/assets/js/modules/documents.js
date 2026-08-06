/* ============================================================
   SmartAttend — Employee Document Management Module
   Renders as a tab panel inside the Employee Profile modal
============================================================ */

const DocumentsModule = {

  async renderTab(empId, container) {
    container.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px">
        <div>
          <div style="font-weight:700">Employee Documents</div>
          <div class="text-muted text-sm">Contracts, IDs, certificates and more</div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="DocumentsModule.openUploadModal(${empId})">
          <i data-lucide="upload" style="width:14px;height:14px"></i> Upload
        </button>
      </div>
      <div id="docs-list-${empId}">
        <div style="text-align:center;padding:32px"><div class="spinner" style="margin:0 auto"></div></div>
      </div>

      <!-- Upload Modal -->
      <div class="modal-overlay" id="doc-upload-modal">
        <div class="modal modal-sm">
          <div class="modal-header">
            <span class="modal-title">Upload Document</span>
            <button class="modal-close" onclick="DocumentsModule.closeUploadModal()">✕</button>
          </div>
          <div class="modal-body">
            <div class="form-row">
              <div class="form-group">
                <label class="form-label">Document Type</label>
                <select id="doc-type" class="form-control">
                  <option value="contract">Employment Contract</option>
                  <option value="national_id">National ID</option>
                  <option value="passport">Passport</option>
                  <option value="certificate">Certificate</option>
                  <option value="performance_review">Performance Review</option>
                  <option value="medical">Medical Document</option>
                  <option value="other" selected>Other</option>
                </select>
              </div>
              <div class="form-group">
                <label class="form-label">Expiry Date <span style="color:var(--text-muted);font-weight:400">(optional)</span></label>
                <input type="date" id="doc-expiry" class="form-control">
                <div class="form-hint">Leave blank if the document does not expire (e.g. ID, contract). Must be a future date.</div>
              </div>
            </div>
            <div class="form-group">
              <label class="form-label">Title <span class="required">*</span></label>
              <input type="text" id="doc-title" class="form-control" placeholder="e.g. Employment Contract 2026">
            </div>
            <div class="form-group">
              <label class="form-label">File <span class="required">*</span></label>
              <div id="doc-drop-area" style="
                border:2px dashed var(--border);border-radius:8px;
                padding:24px;text-align:center;cursor:pointer;
                transition:border-color 0.2s;background:var(--bg)"
                onclick="document.getElementById('doc-file-input').click()"
                ondragover="event.preventDefault();this.style.borderColor='var(--primary)'"
                ondragleave="this.style.borderColor='var(--border)'"
                ondrop="DocumentsModule._handleDrop(event)">
                <i data-lucide="file-up" style="width:28px;height:28px;color:var(--primary);margin-bottom:8px"></i>
                <div style="font-weight:600;margin-bottom:4px">Click to upload or drag & drop</div>
                <div class="text-muted text-sm">PDF, JPG, PNG, DOC, DOCX — max 10 MB</div>
                <div id="doc-file-name" class="text-muted text-sm" style="margin-top:8px"></div>
              </div>
              <input type="file" id="doc-file-input" style="display:none" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
                onchange="DocumentsModule._handleFileSelect(this)">
            </div>
            <div class="form-group">
              <label class="form-label">Notes</label>
              <textarea id="doc-notes" class="form-control" rows="2" placeholder="Optional notes..."></textarea>
            </div>
          </div>
          <div class="modal-footer">
            <button class="btn btn-secondary" onclick="DocumentsModule.closeUploadModal()">Cancel</button>
            <button class="btn btn-primary" id="doc-upload-btn" onclick="DocumentsModule.upload()">Upload Document</button>
          </div>
        </div>
      </div>`;

    safeIcons();
    await this.loadDocs(empId);
  },

  _uploadEmpId: null,
  _selectedFile: null,

  async loadDocs(empId) {
    const el = document.getElementById(`docs-list-${empId}`);
    if (!el) return;

    // Never let a failed request or a render error leave the spinner spinning.
    let res = null;
    try {
      res = await API.get(`/employees/${empId}/documents`);
    } catch (e) {
      console.error('[Documents] request failed', e);
    }

    const errorBox = (msg) => `
      <div class="empty-state" style="padding:24px">
        <div class="empty-state-icon">⚠️</div>
        <h3>Couldn't load documents</h3>
        <p class="text-muted text-sm">${Utils.esc(msg || 'Please try again.')}</p>
        <button class="btn btn-secondary btn-sm" style="margin-top:10px"
          onclick="DocumentsModule.loadDocs(${empId})">Retry</button>
      </div>`;

    if (!res || !res.success) { el.innerHTML = errorBox(res?.message); return; }

    const docs = Array.isArray(res.data) ? res.data : [];
    if (!docs.length) {
      el.innerHTML = `<div class="empty-state" style="padding:24px">
        <div class="empty-state-icon">📄</div>
        <h3>No documents yet</h3>
        <p class="text-muted text-sm">Upload the first document using the button above</p>
      </div>`;
      return;
    }

    try {
    const typeLabel = {
      contract:'Contract', national_id:'National ID', passport:'Passport',
      certificate:'Certificate', performance_review:'Performance Review',
      medical:'Medical', other:'Other',
    };
    const typeIcon = {
      contract:'📋', national_id:'🪪', passport:'🛂',
      certificate:'🏅', performance_review:'📊', medical:'🏥', other:'📄',
    };
    const expiryClass = { expired: 'badge-absent', expiring_soon: 'badge-leave', valid: 'badge-present', no_expiry: '' };

    el.innerHTML = `<div style="display:flex;flex-direction:column;gap:10px">
      ${docs.map(doc => `
        <div style="
          display:flex;align-items:center;gap:12px;padding:12px 14px;
          background:var(--bg);border-radius:8px;border:1px solid var(--border-light)">
          <div style="font-size:1.5rem;flex-shrink:0">${typeIcon[doc.document_type]||'📄'}</div>
          <div style="flex:1;min-width:0">
            <div style="font-weight:600;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${Utils.esc(doc.title)}</div>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:3px">
              <span class="badge badge-primary" style="font-size:0.7rem">${typeLabel[doc.document_type]||'Other'}</span>
              ${doc.expires_at ? `<span class="badge ${expiryClass[doc.expiry_status]}" style="font-size:0.7rem">
                ${doc.expiry_status === 'expired' ? '⚠️ Expired' :
                  doc.expiry_status === 'expiring_soon' ? `⚠️ Expires in ${doc.days_until_expiry}d` :
                  `Expires ${Utils.formatDate(doc.expires_at)}`}
              </span>` : ''}
              <span class="text-muted" style="font-size:0.72rem">${Utils.formatBytes(doc.file_size||0)} • ${Utils.timeAgo(doc.created_at)}</span>
            </div>
          </div>
          <div style="display:flex;gap:4px;flex-shrink:0">
            <a href="/Attendance/api/index.php?_path=/documents/${doc.id}/download"
               class="btn btn-ghost btn-sm" title="Download" target="_blank">
              <i data-lucide="download" style="width:14px;height:14px;color:var(--primary)"></i>
            </a>
            <button class="btn btn-ghost btn-sm" title="Delete"
              onclick="DocumentsModule.deleteDoc(${doc.id}, ${empId})">
              <i data-lucide="trash-2" style="width:14px;height:14px;color:var(--danger)"></i>
            </button>
          </div>
        </div>`).join('')}
    </div>`;
    safeIcons();
    } catch (e) {
      console.error('[Documents] render error', e);
      el.innerHTML = errorBox('A display error occurred.');
    }
  },

  openUploadModal(empId) {
    this._uploadEmpId = empId;
    this._selectedFile = null;
    document.getElementById('doc-type').value   = 'other';
    document.getElementById('doc-title').value  = '';
    const expiryInput = document.getElementById('doc-expiry');
    expiryInput.value = '';
    expiryInput.min   = new Date().toISOString().slice(0, 10); // can't pick a past date
    document.getElementById('doc-notes').value  = '';
    document.getElementById('doc-file-name').textContent = '';
    document.getElementById('doc-file-input').value = '';
    document.getElementById('doc-upload-modal').classList.add('open');
    safeIcons();
  },

  closeUploadModal() { document.getElementById('doc-upload-modal').classList.remove('open'); },

  _handleFileSelect(input) {
    if (input.files[0]) {
      this._selectedFile = input.files[0];
      document.getElementById('doc-file-name').textContent = `✓ ${this._selectedFile.name} (${Utils.formatBytes(this._selectedFile.size)})`;
    }
  },

  _handleDrop(ev) {
    ev.preventDefault();
    document.getElementById('doc-drop-area').style.borderColor = 'var(--border)';
    const f = ev.dataTransfer.files[0];
    if (f) {
      this._selectedFile = f;
      document.getElementById('doc-file-name').textContent = `✓ ${f.name} (${Utils.formatBytes(f.size)})`;
    }
  },

  async upload() {
    const title = document.getElementById('doc-title').value.trim();
    if (!title)              return Toast.error('Validation', 'Document title is required');
    if (!this._selectedFile) return Toast.error('Validation', 'Please select a file');

    const expiry = document.getElementById('doc-expiry').value;
    if (expiry && expiry < new Date().toISOString().slice(0, 10)) {
      return Toast.error('Validation', 'Expiry date cannot be in the past. Leave it blank if the document does not expire.');
    }

    const btn = document.getElementById('doc-upload-btn');
    btn.textContent = 'Uploading…'; btn.disabled = true;

    const fd = new FormData();
    fd.append('title',         title);
    fd.append('document_type', document.getElementById('doc-type').value);
    fd.append('expires_at',    document.getElementById('doc-expiry').value);
    fd.append('notes',         document.getElementById('doc-notes').value);
    fd.append('file',          this._selectedFile);

    const res = await API.upload(`/employees/${this._uploadEmpId}/documents`, fd);

    btn.textContent = 'Upload Document'; btn.disabled = false;

    if (res?.success) {
      this.closeUploadModal();
      Toast.success('Uploaded', title + ' has been saved');
      await this.loadDocs(this._uploadEmpId);
    }
  },

  async deleteDoc(id, empId) {
    if (!confirm('Delete this document? This cannot be undone.')) return;
    const res = await API.delete(`/documents/${id}`);
    if (res?.success) { Toast.success('Deleted', 'Document removed'); await this.loadDocs(empId); }
  },
};
