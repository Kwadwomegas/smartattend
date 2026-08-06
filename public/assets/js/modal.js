// SmartAttend — Generic Modal Helper
// Backs Modal.show(html) / Modal.hide() used by announcements, webhooks,
// scheduled-reports, and payslips modules. Reuses the .modal-overlay/.modal
// CSS classes already defined in main.css (same markup shift-modal etc. use).

const Modal = {
  _ensure() {
    let overlay = document.getElementById('generic-modal-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'generic-modal-overlay';
      overlay.className = 'modal-overlay';
      overlay.innerHTML = `
        <div class="modal">
          <div class="modal-body" id="generic-modal-body"></div>
        </div>`;
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) Modal.hide();
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && overlay.classList.contains('open')) Modal.hide();
      });
    }
    return overlay;
  },

  show(html) {
    const overlay = this._ensure();
    document.getElementById('generic-modal-body').innerHTML = html;
    overlay.classList.add('open');
    safeIcons();
  },

  hide() {
    document.getElementById('generic-modal-overlay')?.classList.remove('open');
  },
};
