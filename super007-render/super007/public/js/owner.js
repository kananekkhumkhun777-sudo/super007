import { api, escapeHtml, formatMoney, setCsrfToken, toast } from './api.js';

export class OwnerUI {
  init() {
    document.getElementById('ownerLogout')?.addEventListener('click', () => this.logout());
    document.getElementById('reportRange')?.addEventListener('submit', (event) => this.load(event));
    document.getElementById('saveReport')?.addEventListener('click', () => this.save());
    document.querySelectorAll('[data-report-range]').forEach((button) => button.addEventListener('click', () => this.applyQuickRange(button.dataset.reportRange)));
    window.addEventListener('super007:owner-login', (event) => {
      document.getElementById('staffLoginDialog').close();
      this.enter(event.detail);
    });
    this.restore();
  }

  async restore() {
    try {
      const result = await api('/auth/me');
      setCsrfToken(result.csrfToken);
      if (result.user.role === 'owner') this.enter(result.user);
    } catch { /* A visitor remains on the public page. */ }
  }

  enter(user) {
    document.getElementById('siteHeader').hidden = true;
    document.getElementById('landingView').hidden = true;
    document.getElementById('customerView').hidden = true;
    document.getElementById('staffView').hidden = true;
    document.getElementById('ownerView').hidden = false;
    document.getElementById('siteFooter').hidden = true;
    document.getElementById('ownerName').textContent = user.displayName;
    const form = document.getElementById('reportRange');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    form.elements.from.value = today;
    form.elements.to.value = today;
    this.load();
  }

  range() {
    const form = document.getElementById('reportRange');
    return { from: form.elements.from.value, to: form.elements.to.value };
  }

  async load(event) {
    event?.preventDefault();
    const { from, to } = this.range();
    try {
      const query = new URLSearchParams({ from, to });
      const result = await api('/owner/report?' + query.toString());
      this.render(result.report);
    } catch (error) { toast(error.message, 'error'); }
  }

  applyQuickRange(range) {
    const today = new Date();
    const getLocalDate = (date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    let from = getLocalDate(today);
    if (range === 'week') {
      const localToday = getLocalDate(today);
      const weekdayName = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', weekday: 'short' }).format(today);
      const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(weekdayName);
      const mondayOffset = (weekday + 6) % 7;
      const [year, month, day] = localToday.split('-').map(Number);
      const monday = new Date(Date.UTC(year, month - 1, day - mondayOffset, 12));
      from = monday.toISOString().slice(0, 10);
    }
    const form = document.getElementById('reportRange');
    form.elements.from.value = from;
    form.elements.to.value = getLocalDate(today);
    this.load();
  }

  render(report) {
    document.getElementById('reportPaid').textContent = formatMoney(report.paid.amountSatang);
    document.getElementById('reportUnpaid').textContent = formatMoney(report.unpaid.amountSatang);
    document.getElementById('reportPaidOrders').textContent = report.paid.orders;
    document.getElementById('reportUnpaidOrders').textContent = report.unpaid.orders;
    document.getElementById('reportCategories').innerHTML = report.categories.map((row) =>
      '<div class="report-row"><div><strong>' + escapeHtml(row.category) + '</strong><small>' + row.quantity + ' รายการที่ขาย</small></div><span>' + formatMoney(row.amountSatang) + '</span></div>'
    ).join('') || '<div class="empty-state">ยังไม่มีรายการชำระในช่วงนี้</div>';
    document.getElementById('reportTopItems').innerHTML = report.topItems.map((row, index) =>
      '<div class="report-row"><div><strong>' + String(index + 1).padStart(2, '0') + ' · ' + escapeHtml(row.name) + '</strong><small>ขายได้ ' + row.quantity + ' รายการ</small></div><span>' + formatMoney(row.amountSatang) + '</span></div>'
    ).join('') || '<div class="empty-state">ยังไม่มีรายการขายในช่วงนี้</div>';
    this.currentReport = report;
  }

  async save() {
    const { from, to } = this.range();
    try {
      const result = await api('/owner/report/save', { method: 'POST', body: { from, to } });
      toast('บันทึกรายงานแล้ว #' + result.id);
    } catch (error) { toast(error.message, 'error'); }
  }

  async logout() {
    try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* Session may already have expired. */ }
    setCsrfToken('');
    document.getElementById('siteHeader').hidden = false;
    document.getElementById('ownerView').hidden = true;
    document.getElementById('landingView').hidden = false;
    document.getElementById('siteFooter').hidden = false;
    toast('ออกจากระบบแล้ว');
  }
}
