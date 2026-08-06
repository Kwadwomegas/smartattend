/* ============================================================
   SmartAttend — Leave Calendar Module
============================================================ */

const LeaveCalendarModule = {

  _year:  new Date().getFullYear(),
  _month: new Date().getMonth() + 1,  // 1-based

  async render(containerEl) {
    // Can render inside a container OR into page-content
    const target = containerEl || document.getElementById('page-content');

    target.innerHTML = `
      <div id="lcal-root">
        <div class="page-header" style="${containerEl ? 'margin-bottom:16px' : ''}">
          ${!containerEl ? `<div>
            <h1 class="page-title">Leave Calendar</h1>
            <p class="page-subtitle">Visual overview of who is off and when</p>
          </div>` : '<div></div>'}
          <div style="display:flex;gap:8px;align-items:center">
            <button class="btn btn-ghost btn-sm" onclick="LeaveCalendarModule.prevMonth()">
              <i data-lucide="chevron-left" style="width:16px;height:16px"></i>
            </button>
            <span id="lcal-title" style="font-weight:700;min-width:140px;text-align:center">Loading…</span>
            <button class="btn btn-ghost btn-sm" onclick="LeaveCalendarModule.nextMonth()">
              <i data-lucide="chevron-right" style="width:16px;height:16px"></i>
            </button>
            <button class="btn btn-ghost btn-sm" onclick="LeaveCalendarModule.goToday()">Today</button>
          </div>
        </div>
        <!-- Legend -->
        <div style="display:flex;gap:16px;flex-wrap:wrap;margin-bottom:16px">
          <div style="display:flex;align-items:center;gap:6px;font-size:0.8rem">
            <div style="width:12px;height:12px;border-radius:3px;background:#4F6CF7"></div> Approved Leave
          </div>
          <div style="display:flex;align-items:center;gap:6px;font-size:0.8rem">
            <div style="width:12px;height:12px;border-radius:3px;background:#F59E0B"></div> Pending
          </div>
          <div style="display:flex;align-items:center;gap:6px;font-size:0.8rem">
            <div style="width:12px;height:12px;border-radius:3px;background:#EF4444"></div> Holiday
          </div>
        </div>
        <div class="card">
          <div class="card-body" style="padding:16px" id="lcal-grid">
            <div style="text-align:center;padding:40px"><div class="spinner" style="margin:0 auto"></div></div>
          </div>
        </div>
      </div>`;

    safeIcons();
    await this.loadCalendar();
  },

  async loadCalendar() {
    const res = await API.getWithParams('/leaves/calendar', {
      year: this._year, month: this._month,
    });

    const title = document.getElementById('lcal-title');
    const grid  = document.getElementById('lcal-grid');

    const monthNames = ['January','February','March','April','May','June',
                        'July','August','September','October','November','December'];
    if (title) title.textContent = `${monthNames[this._month-1]} ${this._year}`;

    if (!res?.success) {
      grid.innerHTML = '<p class="text-muted text-center">Failed to load calendar</p>';
      return;
    }

    const { leaves, holidays } = res.data;

    // Build day-map for quick lookup
    const leaveMap = {};    // date → [leave events]
    const holidaySet = {};  // date → holiday name

    holidays.forEach(h => {
      // recurring: match MM-DD in current month
      const d = h.date.length === 5 ? `${this._year}-${h.date}` : h.date;
      holidaySet[d] = h.name;
    });

    leaves.forEach(lr => {
      const s = new Date(lr.start_date), e = new Date(lr.end_date);
      for (let cur = new Date(s); cur <= e; cur.setDate(cur.getDate()+1)) {
        const key = cur.toISOString().split('T')[0];
        if (!leaveMap[key]) leaveMap[key] = [];
        leaveMap[key].push(lr);
      }
    });

    // Build calendar grid
    const firstDay = new Date(this._year, this._month-1, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(this._year, this._month, 0).getDate();
    const today = new Date().toISOString().split('T')[0];

    const leaveTypeColor = {
      annual: '#4F6CF7', sick: '#8B5CF6', maternity: '#EC4899',
      paternity: '#06B6D4', emergency: '#EF4444', unpaid: '#6B7280', other: '#6B7280',
    };

    const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];

    grid.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:2px;margin-bottom:4px">
        ${days.map(d => `<div style="text-align:center;font-size:0.75rem;font-weight:600;color:var(--text-muted);padding:6px 0">${d}</div>`).join('')}
      </div>
      <div style="display:grid;grid-template-columns:repeat(7,1fr);gap:4px">
        ${/* Empty cells for first week offset */ Array(firstDay).fill('')
          .map(() => `<div></div>`).join('')}
        ${Array.from({length: daysInMonth}, (_, i) => {
          const day   = i + 1;
          const dateStr = `${this._year}-${String(this._month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
          const isToday = dateStr === today;
          const isWknd  = [0,6].includes(new Date(dateStr).getDay());
          const holiday = holidaySet[dateStr];
          const evts    = leaveMap[dateStr] || [];

          const maxShow = 2;
          const shown   = evts.slice(0, maxShow);
          const more    = evts.length - maxShow;

          return `
            <div style="
              min-height:72px;padding:6px;border-radius:8px;
              background:${isToday ? 'rgba(79,108,247,0.1)' : isWknd ? 'var(--bg)' : 'var(--surface)'};
              border:1.5px solid ${isToday ? 'var(--primary)' : 'transparent'};
              position:relative;
            ">
              <div style="font-size:0.82rem;font-weight:${isToday?700:400};
                color:${isToday?'var(--primary)':isWknd?'var(--text-muted)':'var(--text)'};
                margin-bottom:4px">${day}</div>
              ${holiday ? `<div style="font-size:0.68rem;background:#EF4444;color:#fff;border-radius:3px;padding:1px 4px;margin-bottom:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${Utils.esc(holiday)}">🏖 ${Utils.esc(holiday)}</div>` : ''}
              ${shown.map(lr => {
                const color = lr.status === 'approved'
                  ? (leaveTypeColor[lr.leave_type] || '#4F6CF7')
                  : '#F59E0B';
                const initials = Utils.getInitials(lr.first_name + ' ' + lr.last_name);
                return `<div style="
                  font-size:0.68rem;background:${color};color:#fff;border-radius:3px;
                  padding:1px 5px;margin-bottom:2px;white-space:nowrap;
                  overflow:hidden;text-overflow:ellipsis;cursor:pointer"
                  title="${Utils.esc(lr.first_name+' '+lr.last_name)} — ${lr.leave_type}"
                  onclick="LeaveCalendarModule._showLeaveDetail(event, ${JSON.stringify(lr).replace(/"/g,'&quot;')})">
                  ${initials} ${lr.leave_type}
                </div>`;
              }).join('')}
              ${more > 0 ? `<div style="font-size:0.68rem;color:var(--text-muted)">+${more} more</div>` : ''}
            </div>`;
        }).join('')}
      </div>`;
  },

  _showLeaveDetail(ev, lr) {
    // Remove existing popover
    document.getElementById('lcal-popover')?.remove();
    const pop = document.createElement('div');
    pop.id = 'lcal-popover';
    pop.style.cssText = `
      position:fixed;z-index:9999;background:var(--surface);
      border:1px solid var(--border);border-radius:10px;
      box-shadow:var(--shadow-lg);padding:14px 16px;min-width:220px;
      font-size:0.85rem;`;
    pop.style.left = Math.min(ev.clientX + 10, window.innerWidth - 240) + 'px';
    pop.style.top  = Math.min(ev.clientY + 10, window.innerHeight - 200) + 'px';
    pop.innerHTML = `
      <div style="font-weight:700;margin-bottom:8px">${Utils.esc(lr.first_name)} ${Utils.esc(lr.last_name)}</div>
      <div class="text-muted text-xs" style="margin-bottom:6px">${lr.dept_name || ''}</div>
      <div><span class="badge badge-primary">${lr.leave_type}</span> <span class="badge ${lr.status==='approved'?'badge-present':'badge-leave'}">${lr.status}</span></div>
      <div class="text-muted text-sm" style="margin-top:8px">${Utils.formatDate(lr.start_date)} → ${Utils.formatDate(lr.end_date)}</div>
      <div class="text-muted text-sm">${lr.days} working day${lr.days !== 1 ? 's' : ''}</div>
      ${lr.reason ? `<div class="text-muted text-xs" style="margin-top:6px;font-style:italic">${Utils.esc(lr.reason.substring(0,80))}${lr.reason.length>80?'…':''}</div>` : ''}
    `;
    document.body.appendChild(pop);
    setTimeout(() => {
      document.addEventListener('click', function c() {
        document.getElementById('lcal-popover')?.remove();
        document.removeEventListener('click', c);
      });
    }, 10);
    ev.stopPropagation();
  },

  prevMonth() {
    if (this._month === 1) { this._month = 12; this._year--; }
    else this._month--;
    this.loadCalendar();
  },

  nextMonth() {
    if (this._month === 12) { this._month = 1; this._year++; }
    else this._month++;
    this.loadCalendar();
  },

  goToday() {
    this._year  = new Date().getFullYear();
    this._month = new Date().getMonth() + 1;
    this.loadCalendar();
  },
};
