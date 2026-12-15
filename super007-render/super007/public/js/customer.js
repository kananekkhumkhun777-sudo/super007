import { api, escapeHtml, formatDate, formatMoney, setCsrfToken, toast } from './api.js';

const statusNames = { pending: 'รอยืนยัน', preparing: 'กำลังเตรียม', served: 'เสิร์ฟแล้ว', cancelled: 'ยกเลิกแล้ว' };
const categoryIcon = { 'เบียร์': '♨', 'ค็อกเทล': '✦', 'ไม่มีแอลกอฮอล์': '◉', 'ของทานเล่น': '◇' };

export class CustomerUI {
  constructor() {
    this.user = null;
    this.session = null;
    this.credential = null;
    this.products = [];
    this.promotions = { rules: [], posts: [] };
    this.cart = new Map();
    this.editingOrderId = null;
    this.category = 'ทั้งหมด';
    this.activeTab = 'menu';
    this.eventSource = null;
  }

  async init() {
    this.bind();
    this.loadPromotions();
    await this.restoreSession();
    const params = new URLSearchParams(location.search);
    const table = params.get('table');
    const qr = params.get('qr');
    if (table && qr && !this.session) {
      this.openTableDialog(table, qr);
      history.replaceState(null, '', location.pathname);
    }
  }

  bind() {
    for (const id of ['headerOpenTable', 'heroOpenTable']) document.getElementById(id)?.addEventListener('click', () => this.openTableDialog());
    document.getElementById('tableVerifyForm')?.addEventListener('submit', (event) => this.verifyTable(event));
    document.getElementById('memberLoginForm')?.addEventListener('submit', (event) => this.loginMember(event));
    document.getElementById('memberRegisterForm')?.addEventListener('submit', (event) => this.registerMember(event));
    document.querySelectorAll('[data-auth-mode]').forEach((button) => button.addEventListener('click', () => this.setAuthMode(button.dataset.authMode)));
    document.querySelectorAll('[data-customer-tab]').forEach((button) => button.addEventListener('click', () => this.setTab(button.dataset.customerTab)));
    document.getElementById('menuCategories')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-category]');
      if (!button) return;
      this.category = button.dataset.category;
      this.renderMenu();
    });
    document.getElementById('customerMenuGrid')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-add-product]');
      if (button) this.changeCart(Number(button.dataset.addProduct), 1);
    });
    document.getElementById('cartItems')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-cart-action]');
      if (!button) return;
      this.changeCart(Number(button.dataset.productId), button.dataset.cartAction === 'more' ? 1 : -1);
    });
    document.getElementById('customerOrdersList')?.addEventListener('click', (event) => this.orderListAction(event));
    document.getElementById('clearCart')?.addEventListener('click', () => {
      this.cart.clear();
      this.editingOrderId = null;
      document.getElementById('placeOrder').innerHTML = 'ยืนยันออเดอร์ <span aria-hidden="true">→</span>';
      this.renderCart();
    });
    document.getElementById('placeOrder')?.addEventListener('click', () => this.placeOrder());
    document.getElementById('menuSearch')?.addEventListener('input', () => this.renderMenu());
    document.getElementById('requestStaff')?.addEventListener('click', () => this.requestStaff());
    document.getElementById('customerLogout')?.addEventListener('click', () => this.logout());
  }

  openTableDialog(tableCode = '', qrToken = '') {
    this.credential = null;
    this.queryQrToken = qrToken;
    const form = document.getElementById('tableVerifyForm');
    form.reset();
    form.elements.tableCode.value = tableCode;
    form.elements.tablePin.value = '';
    document.getElementById('tableVerifyError').textContent = '';
    document.getElementById('openDialog').showModal();
    if (tableCode && qrToken) {
      setTimeout(() => form.requestSubmit(), 0);
    }
  }

  async verifyTable(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const pin = form.elements.tablePin.value.trim();
    const data = { tableCode: form.elements.tableCode.value.trim().toUpperCase() };
    if (this.queryQrToken) data.qrToken = this.queryQrToken;
    else data.tablePin = pin;
    const error = document.getElementById('tableVerifyError');
    error.textContent = '';
    try {
      const result = await api('/customer/table/verify', { method: 'POST', body: data });
      this.credential = data;
      this.queryQrToken = '';
      document.getElementById('verifiedTableLabel').textContent = result.table.name + ' พร้อมให้คุณเปิดใช้งาน';
      document.getElementById('memberAuthError').textContent = '';
      document.getElementById('openDialog').close();
      if (this.user?.role === 'member') {
        await this.openVerifiedTable();
        return;
      }
      document.getElementById('memberDialog').showModal();
    } catch (failure) {
      error.textContent = failure.message;
    }
  }

  setAuthMode(mode) {
    document.querySelectorAll('[data-auth-mode]').forEach((button) => button.classList.toggle('is-active', button.dataset.authMode === mode));
    document.getElementById('memberLoginForm').hidden = mode !== 'login';
    document.getElementById('memberRegisterForm').hidden = mode !== 'register';
    document.getElementById('memberDialogTitle').innerHTML = mode === 'login' ? 'เข้าโต๊ะ <em>SUPER007</em>' : 'สมัครสมาชิก <em>SUPER007</em>';
    document.getElementById('memberAuthError').textContent = '';
  }

  async loginMember(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/auth/customer/login', {
        method: 'POST',
        body: { phone: form.elements.phone.value, pin: form.elements.pin.value }
      });
      this.user = result.user;
      setCsrfToken(result.csrfToken);
      await this.resumeOrOpen();
    } catch (error) {
      document.getElementById('memberAuthError').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async registerMember(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    if (!form.elements.ageConfirm.checked) return;
    button.disabled = true;
    try {
      const result = await api('/auth/customer/register', {
        method: 'POST',
        body: {
          name: form.elements.name.value,
          phone: form.elements.phone.value,
          birthday: form.elements.birthday.value,
          pin: form.elements.pin.value
        }
      });
      this.user = result.user;
      setCsrfToken(result.csrfToken);
      await this.resumeOrOpen();
    } catch (error) {
      document.getElementById('memberAuthError').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  async resumeOrOpen() {
    try {
      const current = await api('/customer/session');
      if (current.session) {
        if (this.credential && current.session.tableCode !== this.credential.tableCode) {
          document.getElementById('memberAuthError').textContent = 'บัญชีนี้เปิด ' + current.session.tableName + ' อยู่แล้ว กรุณากลับไปยังโต๊ะเดิม';
          return;
        }
        this.enterTable(current.session);
        return;
      }
    } catch (error) {
      if (error.status !== 404 && error.status !== 401) throw error;
    }
    await this.openVerifiedTable();
  }

  async openVerifiedTable() {
    if (!this.credential) {
      this.openTableDialog();
      toast('กรุณาสแกน QR หรือกรอกรหัสโต๊ะก่อน', 'error');
      return;
    }
    try {
      const result = await api('/customer/table/open', { method: 'POST', body: this.credential });
      document.getElementById('memberDialog').close();
      this.enterTable(result.session);
      toast('เปิดโต๊ะเรียบร้อยแล้ว ยินดีต้อนรับครับ');
    } catch (error) {
      if (error.code === 'TABLE_ALREADY_OPEN') {
        document.getElementById('memberDialog').close();
        toast(error.message, 'error');
        const lastCredential = this.credential;
        this.openTableDialog(lastCredential?.tableCode || '', lastCredential?.qrToken || '');
        document.getElementById('tableVerifyError').textContent = error.message;
      } else {
        document.getElementById('memberAuthError').textContent = error.message;
      }
    }
  }

  async restoreSession() {
    try {
      const auth = await api('/auth/me');
      this.user = auth.user;
      setCsrfToken(auth.csrfToken);
      if (auth.user.role !== 'member') return;
      const result = await api('/customer/session');
      this.enterTable(result.session);
    } catch {
      // A visitor without an active member session remains on the landing page.
    }
  }

  enterTable(session) {
    this.session = session;
    this.cart.clear();
    document.getElementById('siteHeader').hidden = true;
    document.getElementById('landingView').hidden = true;
    document.getElementById('customerView').hidden = false;
    document.getElementById('staffView').hidden = true;
    document.getElementById('ownerView').hidden = true;
    document.getElementById('siteFooter').hidden = true;
    document.getElementById('customerTableTitle').textContent = session.tableName;
    document.getElementById('customerSessionStatus').textContent = 'เปิดใช้งานแล้ว';
    document.getElementById('memberLabel').textContent = this.user?.displayName || '';
    this.loadMenu();
    this.loadPromotions(true);
    this.loadOrders();
    this.connectEvents();
    this.renderCart();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async loadMenu() {
    try {
      const result = await api('/customer/menu');
      this.products = result.products;
      this.renderCategories();
      this.renderMenu();
    } catch (error) { toast(error.message, 'error'); }
  }

  async loadPromotions(customer = false) {
    try {
      this.promotions = await api('/promotions');
      this.renderPromotions(customer);
      if (customer && this.products.length) this.renderMenu();
    } catch { /* Keep the empty promotion state if the API is unavailable. */ }
  }

  renderPromotions(customer = false) {
    const target = document.getElementById(customer ? 'memberPromotions' : 'publicPromotions');
    if (!target) return;
    const posts = this.promotions.posts || [];
    if (!posts.length) {
      if (!customer) target.innerHTML = '<div class="empty-promo"><span>✦</span><p>กำลังเตรียมโปรโมชั่นพิเศษ<br><small>กลับมาเช็กอีกครั้งเร็ว ๆ นี้</small></p></div>';
      else target.innerHTML = '';
      return;
    }
    const heading = customer ? '<h3 class="member-promo-heading">ประกาศจาก SUPER007</h3>' : '';
    target.innerHTML = heading + posts.map((post) => {
      const image = post.imageUrl ? '<img src="' + escapeHtml(post.imageUrl) + '" alt="' + escapeHtml(post.altText || 'โปรโมชั่นจาก SUPER007') + '" loading="lazy">' : '';
      const copy = '<div class="promo-content"><span class="tag tag-wine">SUPER007 SPECIAL</span>' + (post.message ? '<p>' + escapeHtml(post.message) + '</p>' : '') + '<time>' + escapeHtml(formatDate(post.createdAt)) + '</time></div>';
      return '<article class="promo-card">' + (image || '<div class="promo-no-image"><span>✦</span></div>') + copy + '</article>';
    }).join('');
  }

  renderCategories() {
    const categories = ['ทั้งหมด', ...new Set(this.products.map((product) => product.category))];
    document.getElementById('menuCategories').innerHTML = categories.map((category) =>
      '<button class="category-pill' + (this.category === category ? ' is-active' : '') + '" data-category="' + escapeHtml(category) + '" type="button">' + escapeHtml(category) + '</button>'
    ).join('');
  }

  renderMenu() {
    const query = document.getElementById('menuSearch')?.value.trim().toLocaleLowerCase('th') || '';
    const filtered = this.products.filter((product) => {
      const inCategory = this.category === 'ทั้งหมด' || product.category === this.category;
      return inCategory && (product.name.toLocaleLowerCase('th').includes(query) || product.description.toLocaleLowerCase('th').includes(query));
    });
    const grid = document.getElementById('customerMenuGrid');
    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state"><span>⌕</span>ไม่พบเมนูที่ตรงกับการค้นหา</div>';
      return;
    }
    grid.innerHTML = filtered.map((product) => {
      const out = product.stock < 1;
      const icon = categoryIcon[product.category] || '✦';
      const promo = this.discountFor(product);
      const discounted = promo ? Math.round(product.priceSatang * (100 - promo) / 100) : product.priceSatang;
      return '<article class="menu-card"><div class="menu-card-art"><span class="menu-icon">' + icon + '</span></div>' +
        (product.isAlcoholic ? '<span class="alcohol-tag">20+</span>' : '') +
        (promo ? '<span class="promo-tag">-' + promo + '%</span>' : '') +
        (out ? '<span class="stock-out">หมดชั่วคราว</span>' : '') +
        '<h3>' + escapeHtml(product.name) + '</h3><p>' + escapeHtml(product.description || product.category) + '</p>' +
        '<div class="menu-card-bottom"><span class="menu-price">' + formatMoney(discounted) + (promo ? '<small class="strike-price">' + formatMoney(product.priceSatang) + ' · โปร ' + promo + '%</small>' : '<small>มี ' + product.stock + ' รายการ</small>') + '</span>' +
        '<button class="menu-add" data-add-product="' + product.id + '" aria-label="เพิ่ม ' + escapeHtml(product.name) + ' ลงตะกร้า" type="button" ' + (out ? 'disabled' : '') + '>＋</button></div></article>';
    }).join('');
  }

  changeCart(productId, delta) {
    const product = this.products.find((item) => item.id === productId);
    if (!product) return;
    const quantity = (this.cart.get(productId) || 0) + delta;
    if (quantity > product.stock || quantity > 50) {
      toast('จำนวนเกินสต็อกที่มี', 'error');
      return;
    }
    if (quantity <= 0) this.cart.delete(productId);
    else this.cart.set(productId, quantity);
    this.renderCart();
  }

  renderCart() {
    const target = document.getElementById('cartItems');
    const rows = [...this.cart.entries()];
    if (!rows.length) {
      target.innerHTML = '<div class="cart-empty"><span>＋</span><p>เลือกเมนูที่ถูกใจ<br><small>รายการจะอยู่ตรงนี้</small></p></div>';
    } else {
      target.innerHTML = rows.map(([id, quantity]) => {
        const product = this.products.find((item) => item.id === id);
        if (!product) return '';
        const discountPercent = this.discountFor(product);
        const lineTotal = product.priceSatang * quantity - Math.round(product.priceSatang * quantity * discountPercent / 100);
        const discountedUnit = Math.round(product.priceSatang * (100 - discountPercent) / 100);
        return '<div class="cart-row"><div><strong>' + escapeHtml(product.name) + '</strong><small>' + formatMoney(discountedUnit) + ' / รายการ</small></div>' +
          '<div class="cart-row-actions"><button data-cart-action="less" data-product-id="' + id + '" aria-label="ลดจำนวน" type="button">−</button><span>' + quantity + '</span><button data-cart-action="more" data-product-id="' + id + '" aria-label="เพิ่มจำนวน" type="button">＋</button></div>' +
          '<span class="cart-row-total">' + formatMoney(lineTotal) + '</span></div>';
      }).join('');
    }
    const count = rows.reduce((sum, [, quantity]) => sum + quantity, 0);
    const total = rows.reduce((sum, [id, quantity]) => {
      const product = this.products.find((item) => item.id === id);
      if (!product) return sum;
      const discount = this.discountFor(product);
      const base = product.priceSatang * quantity;
      return sum + base - Math.round(base * discount / 100);
    }, 0);
    document.getElementById('cartCount').textContent = count;
    document.getElementById('cartTotal').textContent = formatMoney(total);
    document.getElementById('placeOrder').disabled = count === 0;
  }

  async placeOrder() {
    const button = document.getElementById('placeOrder');
    button.disabled = true;
    try {
      const result = await api(this.editingOrderId ? '/customer/orders/' + this.editingOrderId : '/customer/orders', {
        method: this.editingOrderId ? 'PATCH' : 'POST',
        body: {
          items: [...this.cart.entries()].map(([productId, quantity]) => ({ productId, quantity })),
          note: document.getElementById('orderNote').value.trim()
        }
      });
      this.cart.clear();
      this.editingOrderId = null;
      button.innerHTML = 'ยืนยันออเดอร์ <span aria-hidden="true">→</span>';
      document.getElementById('orderNote').value = '';
      this.renderCart();
      await this.loadOrders();
      this.setTab('orders');
      toast('ส่งออเดอร์ ' + result.order.order_no + ' แล้ว');
      this.loadMenu();
    } catch (error) {
      toast(error.message, 'error');
      this.loadMenu();
    } finally {
      button.disabled = false;
    }
  }

  async loadOrders() {
    try {
      const result = await api('/customer/orders');
      this.renderOrders(result.orders || []);
    } catch (error) {
      if (error.status !== 401) toast(error.message, 'error');
    }
  }

  renderOrders(orders) {
    document.getElementById('orderCountBadge').textContent = orders.filter((order) => order.status !== 'cancelled').length;
    const target = document.getElementById('customerOrdersList');
    if (!orders.length) {
      target.innerHTML = '<div class="empty-state"><span>≋</span>ยังไม่มีออเดอร์ สั่งเมนูแรกของคืนนี้ได้เลย</div>';
      return;
    }
    target.innerHTML = orders.map((order) => {
      const items = order.items.map((item) => escapeHtml(item.name) + ' × ' + item.quantity).join('<br>');
      const canCancel = order.status === 'pending';
      return '<article class="customer-order-card"><div class="order-card-head"><div><strong>' + escapeHtml(order.order_no) + '</strong><br><small>' + escapeHtml(formatDate(order.created_at)) + ' · ' + escapeHtml(order.tableName) + '</small></div><span class="status-chip status-' + order.status + '">' + statusNames[order.status] + '</span></div>' +
        '<div class="order-items-brief">' + items + '</div><div class="order-card-foot"><span>' + (order.paid ? 'ชำระแล้ว' : order.status === 'served' ? 'รอชำระที่ร้าน' : 'ยังไม่ชำระ') + '</span><strong>' + formatMoney(order.total_satang) + '</strong></div>' +
        (canCancel ? '<div class="order-actions"><button class="button button-outline" data-edit-order="' + order.id + '" type="button">แก้ไข</button><button class="button button-quiet" data-cancel-order="' + order.id + '" type="button">ยกเลิกออเดอร์</button></div>' : '') + '</article>';
    }).join('');
  }

  async orderListAction(event) {
    const edit = event.target.closest('[data-edit-order]');
    const cancel = event.target.closest('[data-cancel-order]');
    if (!edit && !cancel) return;
    if (edit) {
      const result = await api('/customer/orders');
      const order = result.orders.find((item) => item.id === Number(edit.dataset.editOrder));
      if (!order || order.status !== 'pending') return toast('แก้ไขได้เฉพาะออเดอร์ที่รอยืนยัน', 'error');
      this.cart = new Map(order.items.filter((item) => item.productId).map((item) => [item.productId, item.quantity]));
      this.editingOrderId = order.id;
      document.getElementById('orderNote').value = order.note || '';
      document.getElementById('placeOrder').innerHTML = 'บันทึกการแก้ไข <span aria-hidden="true">→</span>';
      this.renderCart();
      this.setTab('menu');
      toast('แก้ไขรายการแล้วกดยืนยันเพื่อบันทึก');
      return;
    }
    if (!confirm('ต้องการยกเลิกออเดอร์นี้หรือไม่?')) return;
    try {
      await api('/customer/orders/' + cancel.dataset.cancelOrder + '/cancel', { method: 'POST', body: {} });
      toast('ยกเลิกออเดอร์แล้ว');
      await this.loadOrders();
      await this.loadMenu();
    } catch (error) { toast(error.message, 'error'); }
  }

  discountFor(product) {
    return this.promotions.rules?.filter((rule) => rule.target === 'ALL' || rule.productId === product.id).reduce((highest, rule) => Math.max(highest, rule.discountPercent), 0) || 0;
  }

  setTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('[data-customer-tab]').forEach((button) => button.classList.toggle('is-active', button.dataset.customerTab === tab));
    document.getElementById('customerMenuPane').hidden = tab !== 'menu';
    document.getElementById('customerOrdersPane').hidden = tab !== 'orders';
  }

  async requestStaff() {
    try {
      await api('/customer/staff-request', { method: 'POST', body: {} });
      toast('เรียกพนักงานให้แล้ว');
    } catch (error) { toast(error.message, 'error'); }
  }

  async logout() {
    try { await api('/auth/customer/logout', { method: 'POST', body: {} }); } catch { /* Clear the local view regardless. */ }
    this.user = null;
    this.session = null;
    this.cart.clear();
    setCsrfToken('');
    this.disconnectEvents();
    this.showLanding();
    toast('ออกจากระบบแล้ว โต๊ะจะยังเปิดอยู่จนพนักงานปิด');
  }

  showLanding() {
    document.getElementById('siteHeader').hidden = false;
    document.getElementById('landingView').hidden = false;
    document.getElementById('customerView').hidden = true;
    document.getElementById('siteFooter').hidden = false;
    document.getElementById('memberLabel').textContent = '';
  }

  connectEvents() {
    if (this.eventSource) return;
    this.eventSource = new EventSource('/api/events');
    this.eventSource.onmessage = (event) => {
      let update = {};
      try { update = JSON.parse(event.data); } catch { /* Ignore malformed event frames. */ }
      if (update.type === 'table.updated') this.refreshTableSession();
      this.loadOrders();
      this.loadMenu();
      this.loadPromotions(true);
    };
    this.eventSource.onerror = () => {};
  }

  disconnectEvents() {
    this.eventSource?.close();
    this.eventSource = null;
  }

  async refreshTableSession() {
    try {
      const result = await api('/customer/session');
      this.session = result.session;
    } catch (error) {
      if (error.status !== 404 && error.status !== 401) return;
      this.session = null;
      this.disconnectEvents();
      this.showLanding();
      if (error.status === 401) {
        this.user = null;
        setCsrfToken('');
        toast('เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่', 'error');
      } else {
        toast('พนักงานปิดโต๊ะแล้ว หากต้องการเปิดโต๊ะใหม่ให้สแกน QR อีกครั้ง');
      }
    }
  }
}
