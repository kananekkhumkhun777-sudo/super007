import { api, escapeHtml, formatDate, formatMoney, setCsrfToken, toast } from './api.js';

const statusNames = { pending: 'รอยืนยัน', preparing: 'กำลังเตรียม', served: 'เสิร์ฟแล้ว', cancelled: 'ยกเลิกแล้ว' };
const paymentNames = { cash: 'เงินสด', transfer: 'โอนเงิน', card: 'บัตร', other: 'อื่น ๆ' };

export class StaffUI {
  constructor() {
    this.user = null;
    this.tables = [];
    this.orders = [];
    this.products = [];
    this.rules = [];
    this.posts = [];
    this.orderFilter = 'all';
    this.events = null;
  }

  init() {
    document.getElementById('headerStaffLogin')?.addEventListener('click', () => document.getElementById('staffLoginDialog').showModal());
    document.getElementById('staffLoginForm')?.addEventListener('submit', (event) => this.login(event));
    document.getElementById('staffLogout')?.addEventListener('click', () => this.logout());
    document.querySelectorAll('[data-staff-tab]').forEach((button) => button.addEventListener('click', () => this.showTab(button.dataset.staffTab)));
    document.querySelectorAll('[data-go-staff]').forEach((button) => button.addEventListener('click', () => this.showTab(button.dataset.goStaff)));
    document.getElementById('addTableButton')?.addEventListener('click', () => this.showAddTableForm());
    document.getElementById('addProductButton')?.addEventListener('click', () => this.showProductForm());
    document.getElementById('staffTableGrid')?.addEventListener('click', (event) => this.tableAction(event));
    document.getElementById('staffOrdersList')?.addEventListener('click', (event) => this.orderAction(event));
    document.getElementById('productInventory')?.addEventListener('click', (event) => this.productAction(event));
    document.querySelectorAll('[data-order-filter]').forEach((button) => button.addEventListener('click', () => {
      this.orderFilter = button.dataset.orderFilter;
      document.querySelectorAll('[data-order-filter]').forEach((item) => item.classList.toggle('is-active', item === button));
      this.renderOrders();
    }));
    document.getElementById('promotionPostForm')?.addEventListener('submit', (event) => this.publishPost(event));
    document.getElementById('discountForm')?.addEventListener('submit', (event) => this.saveDiscount(event));
    document.querySelector('#discountForm select[name="target"]')?.addEventListener('change', (event) => {
      document.getElementById('discountProductField').hidden = event.target.value !== 'PRODUCT';
    });
    document.getElementById('promotionPostForm input[type="file"]')?.addEventListener('change', (event) => this.previewUpload(event));
    document.getElementById('staffPostsList')?.addEventListener('click', (event) => this.postAction(event));
    document.getElementById('staffRulesList')?.addEventListener('click', (event) => this.ruleAction(event));
    this.restore();
    this.updateClock();
    setInterval(() => this.updateClock(), 30000);
  }

  async restore() {
    try {
      const result = await api('/auth/me');
      setCsrfToken(result.csrfToken);
      if (result.user.role === 'staff') this.enter(result.user);
    } catch { /* A visitor remains on the guest page. */ }
  }

  async login(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const errorTarget = document.getElementById('staffLoginError');
    errorTarget.textContent = '';
    button.disabled = true;
    try {
      const result = await api('/auth/login', {
        method: 'POST',
        body: { username: form.elements.username.value, password: form.elements.password.value }
      });
      setCsrfToken(result.csrfToken);
      document.getElementById('staffLoginDialog').close();
      form.reset();
      if (result.user.role === 'owner') {
        window.dispatchEvent(new CustomEvent('super007:owner-login', { detail: result.user }));
      } else {
        this.enter(result.user);
      }
    } catch (error) {
      errorTarget.textContent = error.message;
    } finally { button.disabled = false; }
  }

  enter(user) {
    this.user = user;
    document.getElementById('siteHeader').hidden = true;
    document.getElementById('landingView').hidden = true;
    document.getElementById('customerView').hidden = true;
    document.getElementById('ownerView').hidden = true;
    document.getElementById('staffView').hidden = false;
    document.getElementById('siteFooter').hidden = true;
    document.getElementById('staffName').textContent = user.displayName;
    document.getElementById('staffLoginError').textContent = '';
    this.showTab('overview');
    this.refreshAll();
    this.connectEvents();
  }

  async logout() {
    try { await api('/auth/logout', { method: 'POST', body: {} }); } catch { /* Session may already have expired. */ }
    this.events?.close();
    this.events = null;
    this.user = null;
    setCsrfToken('');
    this.showLanding();
    toast('ออกจากระบบพนักงานแล้ว');
  }

  showLanding() {
    document.getElementById('siteHeader').hidden = false;
    document.getElementById('landingView').hidden = false;
    document.getElementById('customerView').hidden = true;
    document.getElementById('staffView').hidden = true;
    document.getElementById('ownerView').hidden = true;
    document.getElementById('siteFooter').hidden = false;
  }

  showTab(name) {
    document.querySelectorAll('[data-staff-tab]').forEach((button) => button.classList.toggle('is-active', button.dataset.staffTab === name));
    document.querySelectorAll('[data-staff-pane]').forEach((pane) => pane.classList.toggle('is-active', pane.dataset.staffPane === name));
    if (name === 'tables' || name === 'overview') this.loadTables();
    if (name === 'orders' || name === 'overview') this.loadOrders();
    if (name === 'inventory') this.loadProducts();
    if (name === 'promotions') this.loadPromotions();
  }

  updateClock() {
    const clock = document.getElementById('staffClock');
    if (clock) clock.textContent = new Intl.DateTimeFormat('th-TH', { timeZone: 'Asia/Bangkok', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date());
  }

  async refreshAll() {
    await Promise.allSettled([this.loadTables(), this.loadOrders(), this.loadProducts(), this.loadPromotions()]);
  }

  async loadTables() {
    try {
      const result = await api('/staff/tables');
      this.tables = result.tables;
      this.renderTables();
      this.renderOverview();
    } catch (error) { if (error.status !== 401) toast(error.message, 'error'); }
  }

  renderTables() {
    const activeCount = this.tables.filter((table) => table.status === 'active').length;
    document.getElementById('tableSummary').textContent = activeCount + ' โต๊ะกำลังใช้งาน · ' + (this.tables.length - activeCount) + ' โต๊ะว่าง';
    document.getElementById('staffTableGrid').innerHTML = this.tables.map((table) => {
      const active = table.status === 'active';
      return '<article class="table-card' + (active ? ' is-active' : '') + '"><div class="table-card-head"><strong>' + escapeHtml(table.name) + '</strong><span class="status-chip' + (active ? '' : ' status-served') + '">' + (active ? 'ใช้งาน' : 'ว่าง') + '</span></div>' +
        '<div class="table-member">' + (active ? 'ลูกค้า: ' + escapeHtml(table.memberName || 'สมาชิก') + '<small>เปิด ' + escapeHtml(formatDate(table.openedAt)) + ' · ' + table.orderCount + ' ออเดอร์</small>' : 'พร้อมรับลูกค้ารอบใหม่') + '</div>' +
        '<div class="table-card-actions"><button class="button button-quiet" data-table-qr="' + escapeHtml(table.tableCode) + '" type="button">QR / พิมพ์</button>' +
        (active ? '<button class="button button-outline" data-close-table="' + escapeHtml(table.tableCode) + '" type="button">ปิดโต๊ะ</button>' : '<button class="button button-quiet" data-rotate-pin="' + escapeHtml(table.tableCode) + '" type="button">หมุน PIN</button>') +
        '</div></article>';
    }).join('');
    document.getElementById('statActiveTables').textContent = activeCount;
    document.getElementById('statTotalTables').textContent = this.tables.length;
    document.getElementById('overviewTables').innerHTML = this.tables.filter((table) => table.status === 'active').slice(0, 5).map((table) =>
      '<div class="mini-table-row"><div><strong>' + escapeHtml(table.name) + '</strong><small>' + escapeHtml(table.memberName || 'สมาชิก') + ' · ' + table.orderCount + ' ออเดอร์</small></div><span class="status-chip">' + escapeHtml(table.openedAt ? new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Bangkok' }).format(new Date(table.openedAt)) : '') + '</span></div>'
    ).join('') || '<div class="empty-state">ยังไม่มีโต๊ะที่เปิดใช้งาน</div>';
  }

  async tableAction(event) {
    const button = event.target.closest('button');
    if (!button) return;
    const code = button.dataset.tableQr || button.dataset.closeTable || button.dataset.rotatePin;
    try {
      if (button.dataset.tableQr) return await this.showQr(code);
      if (button.dataset.rotatePin) {
        if (!confirm('หมุน PIN สำหรับกรอกรหัสของโต๊ะ ' + code + ' ใช่ไหม?')) return;
        const result = await api('/staff/tables/' + encodeURIComponent(code) + '/pin/rotate', { method: 'POST', body: {} });
        this.showOneTimeCode('PIN ใหม่ของโต๊ะ ' + code, result.pin, 'เก็บ PIN นี้ไว้ให้ลูกค้าใช้สำหรับกรอกรหัส');
        return;
      }
      if (button.dataset.closeTable) {
        if (!confirm('ปิดโต๊ะ ' + code + ' เพื่อเริ่มรอบใหม่ใช่ไหม?')) return;
        const result = await api('/staff/tables/' + encodeURIComponent(code) + '/close', { method: 'POST', body: {} });
        this.showOneTimeCode('ปิดโต๊ะเรียบร้อย', result.nextPin, 'PIN ใหม่สำหรับรอบถัดไป');
        await this.loadTables();
        await this.loadOrders();
      }
    } catch (error) { toast(error.message, 'error'); }
  }

  async showQr(code, createdPin = '') {
    try {
      const result = await api('/staff/tables/' + encodeURIComponent(code) + '/qr');
      this.showDialog('<p class="modal-section">TABLE ACCESS · ' + escapeHtml(code) + '</p><h2>' + escapeHtml(code) + ' <em>QR</em></h2><p class="modal-intro">QR ใช้ได้ข้ามรอบ ระบบอนุญาตเปิดได้ครั้งเดียวจนกว่าพนักงานจะปิดโต๊ะ</p><div class="qr-modal"><img src="' + escapeHtml(result.dataUrl) + '" alt="QR สำหรับโต๊ะ ' + escapeHtml(code) + '"><p>' + escapeHtml(result.qrUrl) + '</p></div>' + (createdPin ? '<p class="one-time-code">PIN เริ่มต้น <strong>' + escapeHtml(createdPin) + '</strong></p>' : '') + '<button class="button button-gold button-full" id="printQrButton" type="button">พิมพ์ QR <span>↗</span></button>');
      document.getElementById('printQrButton').addEventListener('click', () => {
        document.body.classList.add('qr-print-mode');
        window.print();
        window.addEventListener('afterprint', () => document.body.classList.remove('qr-print-mode'), { once: true });
      });
    } catch (error) { toast(error.message, 'error'); }
  }

  showOneTimeCode(title, code, note) {
    this.showDialog('<p class="modal-section">TABLE SECURITY</p><h2>' + escapeHtml(title) + '</h2><p class="modal-intro">' + escapeHtml(note) + '</p><div class="one-time-code">' + escapeHtml(code) + '</div><p class="form-help">PIN จะแสดงครั้งเดียว เก็บไว้ก่อนปิดหน้าต่างนี้</p><button class="button button-gold button-full" data-dialog-close type="button">เรียบร้อย</button>');
    document.querySelector('[data-dialog-close]')?.addEventListener('click', () => document.getElementById('dataDialog').close());
  }

  showAddTableForm() {
    this.showDialog('<p class="modal-section">FLOOR MANAGEMENT</p><h2>เพิ่ม <em>โต๊ะใหม่</em></h2><form id="addTableForm" class="modal-form"><label>ชื่อโต๊ะ<input name="name" maxlength="60" placeholder="เช่น โต๊ะริมหน้าต่าง"></label><button class="button button-gold button-full" type="submit">สร้างโต๊ะและ QR <span>→</span></button></form>');
    document.getElementById('addTableForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const result = await api('/staff/tables', { method: 'POST', body: { name: event.currentTarget.elements.name.value } });
        await this.loadTables();
        await this.showQr(result.table.tableCode, result.table.pin);
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  async loadOrders() {
    try {
      const result = await api('/staff/orders');
      this.orders = result.orders || [];
      this.renderOrders();
      this.renderOverview();
    } catch (error) { if (error.status !== 401) toast(error.message, 'error'); }
  }

  renderOrders() {
    const count = this.orders.filter((order) => order.status === 'pending').length;
    document.getElementById('staffOrderCount').textContent = count;
    document.getElementById('statPendingOrders').textContent = count;
    document.getElementById('staffOrdersList').innerHTML = this.orders
      .filter((order) => this.orderFilter === 'all' || order.status === this.orderFilter)
      .map((order) => this.orderCard(order)).join('') || '<div class="empty-state">ไม่มีออเดอร์ในหมวดนี้</div>';
    document.getElementById('overviewOrders').innerHTML = this.orders.slice(0, 5).map((order) =>
      '<div class="mini-order-row"><div><strong>' + escapeHtml(order.order_no) + ' · ' + escapeHtml(order.tableName) + '</strong><small>' + escapeHtml(statusNames[order.status] || order.status) + ' · ' + escapeHtml(formatDate(order.created_at)) + '</small></div><span>' + formatMoney(order.total_satang) + '</span></div>'
    ).join('') || '<div class="empty-state">ยังไม่มีออเดอร์คืนนี้</div>';
  }

  orderCard(order) {
    const items = order.items.map((item) => '<div>' + escapeHtml(item.name) + ' × ' + item.quantity + '<span>' + formatMoney(item.lineTotal) + '</span></div>').join('');
    let actions = '';
    if (order.status === 'pending') actions += '<button class="button button-gold" data-order-action="preparing" data-order-id="' + order.id + '" type="button">รับออเดอร์</button><button class="button button-quiet" data-order-action="cancelled" data-order-id="' + order.id + '" type="button">ยกเลิก</button>';
    if (order.status === 'preparing') actions += '<button class="button button-gold" data-order-action="served" data-order-id="' + order.id + '" type="button">ทำเสร็จ / เสิร์ฟ</button>';
    if (order.status === 'served' && !order.paid) actions += '<button class="button button-gold" data-order-action="pay" data-order-id="' + order.id + '" type="button">บันทึกรับชำระ</button>';
    if (order.status === 'served') actions += '<button class="button button-outline" data-order-action="print" data-order-id="' + order.id + '" type="button">' + (order.paid ? 'พิมพ์ใบเสร็จ' : 'พิมพ์บิล') + '</button>';
    return '<article class="staff-order-card"><div class="order-card-head"><div><strong>' + escapeHtml(order.order_no) + '</strong><br><small>' + escapeHtml(order.tableName) + ' · ' + escapeHtml(order.memberName) + ' · ' + escapeHtml(formatDate(order.created_at)) + '</small></div><span class="status-chip status-' + order.status + '">' + escapeHtml(statusNames[order.status]) + '</span></div>' +
      '<div class="order-items-brief">' + items + (order.note ? '<br><small>หมายเหตุ: ' + escapeHtml(order.note) + '</small>' : '') + '</div>' +
      '<div class="order-card-foot"><span>' + (order.paid ? 'ชำระแล้ว · ' + escapeHtml(paymentNames[order.paymentMethod] || '') : order.status === 'served' ? 'รอชำระ' : 'ยอดรวม') + '</span><strong>' + formatMoney(order.total_satang) + '</strong></div>' +
      '<div class="order-actions">' + actions + '</div></article>';
  }

  async orderAction(event) {
    const button = event.target.closest('[data-order-action]');
    if (!button) return;
    const id = button.dataset.orderId;
    const action = button.dataset.orderAction;
    try {
      if (action === 'print') return await this.printReceipt(id);
      if (action === 'pay') return this.showPaymentForm(id);
      if (action === 'cancelled' && !confirm('ยืนยันยกเลิกออเดอร์นี้? สต็อกจะคืนกลับเข้าระบบ')) return;
      await api('/staff/orders/' + id + '/status', { method: 'PATCH', body: { status: action } });
      toast(action === 'preparing' ? 'รับออเดอร์เข้าครัวแล้ว' : action === 'served' ? 'อัปเดตว่าเสิร์ฟแล้ว' : 'ยกเลิกออเดอร์แล้ว');
      await this.loadOrders();
      await this.loadProducts();
    } catch (error) { toast(error.message, 'error'); }
  }

  showPaymentForm(id) {
    this.showDialog('<p class="modal-section">PAYMENT</p><h2>บันทึกรับ <em>ชำระเงิน</em></h2><p class="modal-intro">เลือกช่องทางรับเงิน ระบบจะบันทึกเต็มจำนวนหนึ่งครั้งต่อออเดอร์</p><form id="paymentForm" class="modal-form"><label>ช่องทางรับชำระ<select name="method" required><option value="cash">เงินสด</option><option value="transfer">โอนเงิน</option><option value="card">บัตร</option><option value="other">อื่น ๆ</option></select></label><button class="button button-gold button-full" type="submit">ยืนยันรับชำระ <span>→</span></button></form>');
    document.getElementById('paymentForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        await api('/staff/orders/' + id + '/payments', { method: 'POST', body: { method: event.currentTarget.elements.method.value } });
        document.getElementById('dataDialog').close();
        toast('บันทึกรับชำระแล้ว');
        await this.loadOrders();
        this.printReceipt(id);
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  async printReceipt(id) {
    try {
      const result = await api('/staff/orders/' + id + '/receipt');
      const receipt = result.receipt;
      const rows = receipt.items.map((item) => '<div><span>' + escapeHtml(item.name) + ' × ' + item.quantity + '</span><strong>' + formatMoney(item.lineTotal) + '</strong></div>').join('');
      const content = '<article class="receipt-print"><h1>SUPER007</h1><p class="receipt-center">' + (receipt.paid ? 'ใบเสร็จรับเงิน' : 'บิลรายการสั่ง') + '</p><div class="receipt-line"></div>' +
        '<p>เลขที่: ' + escapeHtml(receipt.paid ? receipt.receiptNo : receipt.order_no) + '</p><p>โต๊ะ: ' + escapeHtml(receipt.tableName) + '</p><p>พนักงาน: ' + escapeHtml(receipt.cashierName || this.user.displayName) + '</p><p>วันที่: ' + escapeHtml(formatDate(receipt.paidAt || receipt.created_at)) + '</p><div class="receipt-line"></div>' +
        '<div class="receipt-items">' + rows + '</div><div class="receipt-line"></div>' +
        '<div class="receipt-row"><span>ยอดก่อนส่วนลด</span><span>' + formatMoney(receipt.subtotal_satang) + '</span></div><div class="receipt-row"><span>ส่วนลด</span><span>-' + formatMoney(receipt.discount_satang) + '</span></div><div class="receipt-row receipt-total"><span>ยอดรวม</span><span>' + formatMoney(receipt.total_satang) + '</span></div>' +
        (receipt.paid ? '<div class="receipt-row"><span>ช่องทาง</span><span>' + escapeHtml(paymentNames[receipt.paymentMethod] || receipt.paymentMethod) + '</span></div><p class="receipt-status">ชำระเงินแล้ว</p>' : '<p class="receipt-status">ยังไม่ชำระเงิน</p>') +
        '<div class="receipt-line"></div><p class="receipt-center">ขอบคุณที่มาใช้บริการ<br>ขอให้เป็นค่ำคืนที่ดีครับ</p></article><button id="printReceiptButton" class="button button-gold button-full" type="button">พิมพ์ ' + (receipt.paid ? 'ใบเสร็จ' : 'บิล') + ' <span>↗</span></button>';
      this.showDialog(content);
      document.getElementById('printReceiptButton').addEventListener('click', () => {
        document.body.classList.add('print-mode');
        window.print();
        window.addEventListener('afterprint', () => document.body.classList.remove('print-mode'), { once: true });
      });
    } catch (error) { toast(error.message, 'error'); }
  }

  async loadProducts() {
    try {
      const result = await api('/staff/products');
      this.products = result.products || [];
      this.renderProducts();
    } catch (error) { if (error.status !== 401) toast(error.message, 'error'); }
  }

  renderProducts() {
    const lowStock = this.products.filter((product) => product.active && product.stock <= product.lowStockAt).length;
    document.getElementById('statLowStock').textContent = lowStock;
    document.getElementById('productInventory').innerHTML = this.products.map((product) =>
      '<article class="staff-card inventory-row"><div class="inventory-main"><strong>' + escapeHtml(product.name) + (product.isAlcoholic ? ' <span class="alcohol-tag">20+</span>' : '') + '</strong><small>' + escapeHtml(product.category) + ' · ' + formatMoney(product.priceSatang) + ' · ' + (product.active ? 'ขายอยู่' : 'ซ่อน') + '</small><small class="' + (product.stock <= product.lowStockAt ? 'low-stock-text' : '') + '">คงเหลือ ' + product.stock + ' · แจ้งเตือนที่ ' + product.lowStockAt + '</small></div><div class="inventory-actions"><button class="button button-quiet" data-product-edit="' + product.id + '" type="button">แก้ไขเมนู</button><button class="button button-outline" data-stock-adjust="' + product.id + '" type="button">ปรับสต็อก</button></div></article>'
    ).join('') || '<div class="empty-state">ยังไม่มีเมนู</div>';
    const selector = document.getElementById('discountProduct');
    selector.innerHTML = this.products.filter((product) => product.active).map((product) => '<option value="' + product.id + '">' + escapeHtml(product.name) + '</option>').join('');
  }

  productAction(event) {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.productEdit) this.showProductForm(this.products.find((item) => item.id === Number(button.dataset.productEdit)));
    if (button.dataset.stockAdjust) this.showStockForm(this.products.find((item) => item.id === Number(button.dataset.stockAdjust)));
  }

  showProductForm(product = null) {
    const editing = Boolean(product);
    this.showDialog('<p class="modal-section">MENU SETUP</p><h2>' + (editing ? 'แก้ไข' : 'เพิ่ม') + ' <em>เมนู</em></h2><form id="productForm" class="modal-form">' +
      '<label>ชื่อเมนู<input name="name" required maxlength="120" value="' + escapeHtml(product?.name || '') + '"></label>' +
      '<label>หมวดหมู่<input name="category" required maxlength="60" placeholder="เช่น เบียร์, ค็อกเทล, ของทานเล่น" value="' + escapeHtml(product?.category || '') + '"></label>' +
      '<label>รายละเอียด<textarea name="description" maxlength="300">' + escapeHtml(product?.description || '') + '</textarea></label>' +
      '<div class="form-two"><label>ราคา (บาท)<input name="price" type="number" min="0" step="0.01" required value="' + (product ? (product.priceSatang / 100).toFixed(2) : '') + '"></label>' +
      (editing ? '<label>เตือนเมื่อสต็อกเหลือ<input name="lowStockAt" type="number" min="0" required value="' + product.lowStockAt + '"></label>' : '<label>สต็อกเริ่มต้น<input name="stock" type="number" min="0" required value="0"></label>') + '</div>' +
      '<label class="consent-check"><input name="isAlcoholic" type="checkbox" ' + (product?.isAlcoholic ? 'checked' : '') + '><span>เป็นสินค้าแอลกอฮอล์ (จำกัดอายุ 20 ปีขึ้นไป)</span></label>' +
      (editing ? '<label class="consent-check"><input name="active" type="checkbox" ' + (product.active ? 'checked' : '') + '><span>แสดงเมนูนี้ให้ลูกค้าเห็น</span></label>' : '') +
      '<button class="button button-gold button-full" type="submit">บันทึกเมนู</button></form>');
    document.getElementById('productForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      const data = {
        name: form.elements.name.value,
        category: form.elements.category.value,
        description: form.elements.description.value,
        priceSatang: Math.round(Number(form.elements.price.value) * 100),
        isAlcoholic: form.elements.isAlcoholic.checked,
        lowStockAt: editing ? Number(form.elements.lowStockAt.value) : 5
      };
      try {
        if (editing) {
          data.active = form.elements.active.checked;
          await api('/staff/products/' + product.id, { method: 'PATCH', body: data });
        } else {
          data.stock = Number(form.elements.stock.value);
          await api('/staff/products', { method: 'POST', body: data });
        }
        document.getElementById('dataDialog').close();
        await this.loadProducts();
        await this.loadPromotions();
        toast(editing ? 'บันทึกการแก้ไขแล้ว' : 'เพิ่มเมนูแล้ว');
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  showStockForm(product) {
    if (!product) return;
    this.showDialog('<p class="modal-section">STOCK CONTROL</p><h2>ปรับ <em>สต็อก</em></h2><p class="modal-intro">' + escapeHtml(product.name) + ' · คงเหลือ ' + product.stock + '</p><form id="stockForm" class="modal-form"><label>จำนวนเพิ่ม (ใช้ค่าติดลบเพื่อลด)<input name="delta" type="number" required placeholder="เช่น 12 หรือ -2"></label><label>หมายเหตุ<input name="reason" maxlength="120" placeholder="เช่น รับสินค้าเข้า / ตรวจนับ"></label><button class="button button-gold button-full" type="submit">บันทึกสต็อก</button></form>');
    document.getElementById('stockForm').addEventListener('submit', async (event) => {
      event.preventDefault();
      try {
        const form = event.currentTarget;
        await api('/staff/products/' + product.id + '/stock', { method: 'POST', body: { delta: Number(form.elements.delta.value), reason: form.elements.reason.value } });
        document.getElementById('dataDialog').close();
        await this.loadProducts();
        toast('ปรับสต็อกเรียบร้อย');
      } catch (error) { toast(error.message, 'error'); }
    });
  }

  async loadPromotions() {
    try {
      const [rules, posts] = await Promise.all([
        api('/staff/promotions/rules'),
        api('/staff/promotions/posts')
      ]);
      this.rules = rules.rules || [];
      this.posts = posts.posts || [];
      this.renderPromotions();
    } catch (error) { if (error.status !== 401) toast(error.message, 'error'); }
  }

  renderPromotions() {
    document.getElementById('staffRulesList').innerHTML = this.rules.map((rule) =>
      '<div class="staff-rule-row"><div><strong>' + escapeHtml(rule.name) + '</strong><small>' + (rule.target === 'ALL' ? 'ทั้งเมนู' : escapeHtml(rule.productName || 'สินค้า')) + (rule.active ? ' · เปิดใช้' : ' · ปิด') + '</small></div><span class="discount-value">-' + rule.discountPercent + '%</span><button class="button button-quiet" data-rule-toggle="' + rule.id + '" data-rule-active="' + rule.active + '" type="button">' + (rule.active ? 'ปิด' : 'เปิด') + '</button></div>'
    ).join('') || '<div class="empty-state">ยังไม่มีกติกาส่วนลด</div>';
    document.getElementById('staffPostsList').innerHTML = this.posts.map((post) =>
      '<div class="staff-post-row">' + (post.imageUrl ? '<img class="staff-post-thumb" src="' + escapeHtml(post.imageUrl) + '" alt="">' : '<span class="staff-post-thumb"></span>') +
      '<div class="staff-post-copy"><p>' + escapeHtml(post.message || post.altText || 'ประกาศรูปภาพ') + '</p><small>' + (post.published && !post.archived ? 'เผยแพร่แล้ว' : post.archived ? 'เก็บแล้ว' : 'ซ่อนอยู่') + ' · ' + escapeHtml(formatDate(post.createdAt)) + '</small></div>' +
      (!post.archived ? '<button class="button button-quiet" data-post-toggle="' + post.id + '" data-post-published="' + post.published + '" type="button">' + (post.published ? 'ซ่อน' : 'เผยแพร่') + '</button><button class="button button-quiet" data-post-archive="' + post.id + '" type="button">เก็บ</button>' : '') + '</div>'
    ).join('') || '<div class="empty-state">ยังไม่มีประกาศโปรโมชั่น</div>';
  }

  async saveDiscount(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    data.discountPercent = Number(data.discountPercent);
    data.productId = data.productId ? Number(data.productId) : null;
    data.startsAt = data.startsAt ? new Date(data.startsAt).toISOString() : null;
    data.endsAt = data.endsAt ? new Date(data.endsAt).toISOString() : null;
    try {
      await api('/staff/promotions/rules', { method: 'POST', body: data });
      form.reset();
      document.getElementById('discountProductField').hidden = true;
      await this.loadPromotions();
      toast('บันทึกโปรโมชั่นแล้ว');
    } catch (error) { toast(error.message, 'error'); }
  }

  async publishPost(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      await api('/staff/promotions/posts', { method: 'POST', body: data });
      form.reset();
      const preview = document.getElementById('promotionImagePreview');
      if (preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
      preview.hidden = true;
      preview.removeAttribute('src');
      await this.loadPromotions();
      toast('ประกาศโปรโมชั่นแล้ว');
    } catch (error) { toast(error.message, 'error'); }
  }

  previewUpload(event) {
    const file = event.target.files?.[0];
    const preview = document.getElementById('promotionImagePreview');
    if (!file) {
      preview.hidden = true;
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      event.target.value = '';
      toast('รูปต้องมีขนาดไม่เกิน 5 MB', 'error');
      return;
    }
    if (preview.src.startsWith('blob:')) URL.revokeObjectURL(preview.src);
    preview.src = URL.createObjectURL(file);
    preview.hidden = false;
  }

  async postAction(event) {
    const toggle = event.target.closest('[data-post-toggle]');
    const archive = event.target.closest('[data-post-archive]');
    if (!toggle && !archive) return;
    const id = (toggle || archive).dataset.postToggle || (toggle || archive).dataset.postArchive;
    const post = this.posts.find((item) => item.id === Number(id));
    try {
      await api('/staff/promotions/posts/' + id, {
        method: 'PATCH',
        body: { published: archive ? false : !post.published, archived: Boolean(archive) }
      });
      await this.loadPromotions();
      toast(archive ? 'เก็บประกาศแล้ว' : 'อัปเดตประกาศแล้ว');
    } catch (error) { toast(error.message, 'error'); }
  }

  async ruleAction(event) {
    const button = event.target.closest('[data-rule-toggle]');
    if (!button) return;
    const rule = this.rules.find((item) => item.id === Number(button.dataset.ruleToggle));
    if (!rule) return;
    try {
      await api('/staff/promotions/rules/' + rule.id, {
        method: 'PATCH',
        body: {
          name: rule.name, discountPercent: rule.discountPercent, target: rule.target,
          productId: rule.productId, startsAt: rule.startsAt, endsAt: rule.endsAt,
          active: !rule.active
        }
      });
      await this.loadPromotions();
      toast('อัปเดตกติกาส่วนลดแล้ว');
    } catch (error) { toast(error.message, 'error'); }
  }

  renderOverview() {
    const pending = this.orders.filter((order) => order.status === 'pending').length;
    const revenue = this.orders.filter((order) => order.paid && order.status === 'served').reduce((sum, order) => sum + order.total_satang, 0);
    document.getElementById('statPendingOrders').textContent = pending;
    document.getElementById('statRevenue').textContent = formatMoney(revenue);
  }

  showDialog(content) {
    document.getElementById('dataDialogContent').innerHTML = content;
    const dialog = document.getElementById('dataDialog');
    if (!dialog.open) dialog.showModal();
  }

  connectEvents() {
    if (this.events) return;
    this.events = new EventSource('/api/events');
    this.events.onmessage = (event) => {
      try {
        const update = JSON.parse(event.data);
        if (update.type === 'staff.requested') {
          toast('มีลูกค้าเรียกพนักงานที่โต๊ะ ' + (update.details?.tableCode || ''));
        }
      } catch { /* Ignore malformed event frames. */ }
      this.refreshAll();
    };
    this.events.onerror = () => {};
  }
}
