// FCH Shop — 前端逻辑（数据来自 SQLite API）
document.addEventListener('DOMContentLoaded', () => {

  // ===== 状态 =====
  let cart = [];
  let currentCategoryId = ''; // 当前选中分类 ID（空 = 全部）
  let categories = [];
  let currentProducts = [];   // 当前加载的商品（用于前端排序 + 筛选）
  let currentSubCatId  = '';  // 当前子分类筛选 ID

  // ===== DOM 引用 =====
  const productsEl  = document.getElementById('products');
  const searchInput = document.getElementById('searchInput');
  const adminLink   = document.getElementById('adminLink');
  const cartBtn     = document.getElementById('cartBtn');
  const cartCount   = document.getElementById('cartCount');
  const cartOverlay = document.getElementById('cartOverlay');
  const cartPanel   = document.getElementById('cartPanel');
  const cartClose   = document.getElementById('cartClose');
  const cartList    = document.getElementById('cartList');
  const cartTotal   = document.getElementById('cartTotal');
  const checkoutBtn = document.getElementById('checkoutBtn');
  const catNav      = document.getElementById('catNav');
  const catMoreBtn  = document.getElementById('catMoreBtn');
  const catMorePanel = document.getElementById('catMorePanel');
  const sortSelect   = document.getElementById('sortSelect');
  const subCatFilter = document.getElementById('subCatFilter');
  const detailOverlay = document.getElementById('detailOverlay');
  const detailPanel   = document.getElementById('detailPanel');
  const detailClose   = document.getElementById('detailClose');
  const detailBody    = document.getElementById('detailBody');
  const lightbox      = document.getElementById('lightbox');
  const lightboxClose = document.getElementById('lightboxClose');
  const lightboxImg   = document.getElementById('lightboxImg');
  const TOKEN_KEY    = 'fchshop_admin_token';
  const USER_TOKEN_KEY = 'fchshop_user_token';

  // ===== API 封装 =====
  // HTML 转义，防止商品/分类等用户可控数据注入（存储型 XSS）
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function api(url, options = {}) {
    const headers = { 'Content-Type': 'application/json' };
    // 携带用户 token（优先）或管理员 token
    const userToken = localStorage.getItem(USER_TOKEN_KEY);
    const adminToken = localStorage.getItem(TOKEN_KEY);
    if (userToken) headers['Authorization'] = `Bearer ${userToken}`;
    else if (adminToken) headers['Authorization'] = `Bearer ${adminToken}`;

    const res = await fetch(url, { headers, ...options });
    if (!res.ok) throw new Error(`API ${res.status}`);
    return res.json();
  }

  // ===== 加载分类导航 =====
  async function loadCategories() {
    try {
      categories = await api('/api/categories');
      renderCategories();
    } catch {
      catNav.style.display = 'none'; // 加载失败 → 隐藏导航
    }
  }

  function renderCategories() {
    const inner = catNav.querySelector('.cat-nav__inner');
    const menusContainer = document.getElementById('catMenus');

    // 清除旧内容
    inner.querySelectorAll('.cat-nav__dropdown').forEach(d => d.remove());
    menusContainer.innerHTML = '';

    categories.forEach(cat => {
      const wrapper = document.createElement('div');
      wrapper.className = 'cat-nav__dropdown';

      const btn = document.createElement('button');
      btn.className = 'cat-nav__item';
      btn.dataset.catId = cat.id;
      btn.textContent = cat.name;

      // 下拉菜单 — 渲染到 catMenus（避免被 overflow 裁切）
      let menu = null;
      if (cat.children && cat.children.length) {
        menu = document.createElement('div');
        menu.className = 'cat-nav__menu';
        menu.dataset.forCat = cat.id;
        cat.children.forEach(child => {
          const childBtn = document.createElement('button');
          childBtn.className = 'cat-nav__subitem';
          childBtn.dataset.catId = child.id;
          childBtn.textContent = child.name; // textContent 天然防 XSS
          menu.appendChild(childBtn);
        });
        menusContainer.appendChild(menu);

        // 鼠标悬浮 → 显示菜单并定位
        wrapper.addEventListener('mouseenter', () => {
          clearTimeout(menuTimer);
          positionMenu(btn, menu);
        });
        wrapper.addEventListener('mouseleave', () => hideMenuDelayed(menu));
        menu.addEventListener('mouseenter', () => clearTimeout(menuTimer));
        menu.addEventListener('mouseleave', () => hideMenuDelayed(menu));
      }

      wrapper.appendChild(btn);
      inner.appendChild(wrapper);
    });

    highlightCategory(currentCategoryId);
    renderMorePanel(); // 填充「更多分类」下拉面板
    populateSubCatFilter(); // 填充子分类筛选下拉
  }

  // 关闭所有菜单
  function closeAllMenus(except = null) {
    clearTimeout(menuTimer);
    catNav.querySelectorAll('.cat-nav__menu.is-open').forEach(m => {
      if (m !== except) m.classList.remove('is-open');
    });
  }

  // 定位菜单到按钮正下方
  function positionMenu(btn, menu) {
    closeAllMenus(menu); // 互斥：只保留当前菜单
    const navRect = catNav.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    menu.style.left = (btnRect.left - navRect.left) + 'px';
    menu.style.top = '0px';
    menu.classList.add('is-open');
  }

  function hideMenu(menu) {
    menu.classList.remove('is-open');
  }

  // 延迟关闭（给鼠标移到菜单上的时间）
  let menuTimer = null;
  function hideMenuDelayed(menu) {
    clearTimeout(menuTimer);
    menuTimer = setTimeout(() => hideMenu(menu), 200);
  }

  // ===== 高亮当前分类 =====
  function highlightCategory(catId) {
    currentCategoryId = catId;
    catNav.querySelectorAll('.cat-nav__item, .cat-nav__subitem').forEach(el => {
      el.classList.toggle('cat-nav__item--active', el.dataset.catId === String(catId));
    });
  }

  // ===== 「更多分类」下拉面板 =====
  function renderMorePanel() {
    let html = '';

    // 「全部商品」入口
    html += `<button class="cat-nav__more-all" data-cat-id="">📋 全部商品</button>`;

    // 只展示一级父级分类
    categories.forEach(cat => {
      html += `<button class="cat-nav__more-parent" data-cat-id="${cat.id}">${escapeHtml(cat.name)}</button>`;
    });

    catMorePanel.innerHTML = html;
  }

  function openMorePanel() {
    catMorePanel.classList.add('is-open');
    catMoreBtn.classList.add('is-open');
  }

  function closeMorePanel() {
    catMorePanel.classList.remove('is-open');
    catMoreBtn.classList.remove('is-open');
  }

  function toggleMorePanel() {
    if (catMorePanel.classList.contains('is-open')) {
      closeMorePanel();
    } else {
      openMorePanel();
    }
  }

  catMoreBtn.addEventListener('click', e => {
    e.stopPropagation();
    toggleMorePanel();
  });

  // 点击面板内的分类项
  catMorePanel.addEventListener('click', e => {
    const item = e.target.closest('[data-cat-id]');
    if (!item) return;

    const catId = item.dataset.catId || '';
    highlightCategory(catId);
    currentSubCatId = ''; // 切换主分类时重置子分类筛选
    loadProducts(searchInput.value, catId).then(() => populateSubCatFilter());
    closeMorePanel();
  });

  // 点击面板外部 → 关闭
  document.addEventListener('click', e => {
    if (!catMorePanel.classList.contains('is-open')) return;
    if (!catMorePanel.contains(e.target) && e.target !== catMoreBtn) {
      closeMorePanel();
    }
  });

  // ===== 分类导航事件（委托） =====
  catNav.addEventListener('click', e => {
    const item = e.target.closest('.cat-nav__item, .cat-nav__subitem');
    if (!item) return;

    // 排除「更多分类」按钮 — 它由自己的 toggle 处理
    if (item.classList.contains('cat-nav__more')) return;

    const catId = item.dataset.catId || '';
    highlightCategory(catId);
    currentSubCatId = ''; // 切换主分类时重置子分类筛选
    loadProducts(searchInput.value, catId).then(() => populateSubCatFilter());
  });

  // ===== 辅助：在嵌套分类中查找 =====
  function findCategoryById(id) {
    for (const cat of categories) {
      if (cat.id === id) return cat;
      if (cat.children) {
        const found = cat.children.find(c => c.id === id);
        if (found) return found;
      }
    }
    return null;
  }

  // ===== 子分类筛选下拉 =====
  // 选中父级后展示其子分类；未选中父级时仅显示「全部分类」
  function populateSubCatFilter() {
    if (!currentCategoryId) {
      subCatFilter.innerHTML = '<option value="">全部分类</option>';
      subCatFilter.value = '';
      currentSubCatId = '';
      return;
    }

    const current = findCategoryById(Number(currentCategoryId));
    if (!current) {
      subCatFilter.innerHTML = '<option value="">全部分类</option>';
      subCatFilter.value = '';
      return;
    }

    // 确定目标父级分类及其子分类
    let parent, subs, defaultLabel;
    if (current.parent_id === null) {
      // 当前选中的是一级分类 → 直接用它的 children
      parent = current;
      subs = current.children || [];
      defaultLabel = `全部（${current.name}）`;
    } else {
      // 当前选中的是二级分类 → 找它的父级分类，展示同级
      parent = findCategoryById(current.parent_id);
      subs = parent ? (parent.children || []) : [];
      defaultLabel = parent ? `全部（${parent.name}）` : '全部分类';
    }

    let html = `<option value="">${escapeHtml(defaultLabel)}</option>`;
    subs.forEach(sub => {
      html += `<option value="${sub.id}">${escapeHtml(sub.name)}</option>`;
    });

    subCatFilter.innerHTML = html;
    subCatFilter.value = currentSubCatId;
  }

  // ===== 组合筛选 + 排序 + 渲染 =====
  function applyFiltersAndSort() {
    let filtered = [...currentProducts];

    // 1. 子分类筛选（客户端）
    if (currentSubCatId) {
      filtered = filtered.filter(p => p.category_id === Number(currentSubCatId));
    }

    // 2. 排序
    const sorted = sortProducts(filtered, sortSelect.value);

    // 3. 渲染
    renderProducts(sorted);
  }

  // ===== 排序逻辑 =====
  function sortProducts(products, sortKey) {
    const sorted = [...products];
    switch (sortKey) {
      case 'price-asc':
        sorted.sort((a, b) => a.price - b.price);
        break;
      case 'price-desc':
        sorted.sort((a, b) => b.price - a.price);
        break;
      case 'name-asc':
        sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        break;
      case 'name-desc':
        sorted.sort((a, b) => b.name.localeCompare(a.name, 'zh-CN'));
        break;
      default:
        // 默认排序 — 保持原始顺序
        break;
    }
    return sorted;
  }

  function renderProducts(products) {
    if (products.length === 0) {
      productsEl.innerHTML = '<p class="products__empty">没有找到匹配的商品</p>';
      return;
    }

    productsEl.innerHTML = products
      .map(p => `
        <div class="product-card" data-id="${p.id}">
          <div class="product-card__img">
            <img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy">
            ${p.tag ? `<span class="product-card__tag">${escapeHtml(p.tag)}</span>` : ''}
          </div>
          <div class="product-card__body">
            <h3 class="product-card__name">${escapeHtml(p.name)}</h3>
            <p class="product-card__price">¥${p.price}</p>
            ${p.specs ? `<div class="product-card__specs">${p.specs.split(',').map(s => `<span class="product-card__spec">${escapeHtml(s.trim())}</span>`).join('')}</div>` : ''}
            <button class="btn btn--primary btn--block product-card__add" data-id="${p.id}">加入购物车</button>
          </div>
        </div>
      `)
      .join('');
  }

  // ===== 加载商品 =====
  async function loadProducts(filter = '', categoryId = '') {
    productsEl.innerHTML = '<p class="products__loading">加载中...</p>';

    try {
      const params = new URLSearchParams();
      if (filter) params.set('q', filter);
      if (categoryId) params.set('categoryId', categoryId);

      currentProducts = await api(`/api/products?${params.toString()}`);
      applyFiltersAndSort();
    } catch {
      productsEl.innerHTML = '<p class="products__empty">加载失败，请刷新重试</p>';
    }
  }

  // ===== 加载购物车 =====
  async function loadCart() {
    try {
      cart = await api('/api/cart');
    } catch {
      cart = [];
    }
    renderCart();
  }

  function renderCart() {
    if (cart.length === 0) {
      cartList.innerHTML = '<li class="cart-panel__empty">购物车是空的</li>';
    } else {
      cartList.innerHTML = cart
        .map(item => `
          <li class="cart-item">
            <span class="cart-item__name">${escapeHtml(item.name)}</span>
            <span class="cart-item__qty">x${item.qty}</span>
            <span class="cart-item__price">¥${item.price * item.qty}</span>
            <button class="cart-item__remove" data-id="${item.id}">×</button>
          </li>
        `)
        .join('');
    }

    const count = cart.reduce((sum, i) => sum + i.qty, 0);
    cartCount.textContent = count;

    const total = cart.reduce((sum, i) => sum + i.price * i.qty, 0);
    cartTotal.textContent = `¥${total}`;
  }

  async function addToCart(productId) {
    await api('/api/cart', {
      method: 'POST',
      body: JSON.stringify({ product_id: productId }),
    });
    await loadCart();
  }

  async function removeFromCart(cartId) {
    const item = cart.find(i => i.id === cartId);
    if (!item) return;

    if (item.qty > 1) {
      await api(`/api/cart/${cartId}`, {
        method: 'PATCH',
        body: JSON.stringify({ qty: item.qty - 1 }),
      });
    } else {
      await api(`/api/cart/${cartId}`, { method: 'DELETE' });
    }
    await loadCart();
  }

  function openCart()  { loadCart(); cartOverlay.classList.add('is-open'); cartPanel.classList.add('is-open'); }
  function closeCart() { cartOverlay.classList.remove('is-open'); cartPanel.classList.remove('is-open'); }

  // ===== 商品详情弹窗 =====
  let currentDetailId = null; // 当前打开详情的商品 ID

  // 解析 specs：含 ":" 的项渲染为参数行，其余渲染为小标签
  function renderSpecs(specs) {
    if (!specs) return '';
    const items = String(specs).split(',').map(s => s.trim()).filter(Boolean);
    const rows = items.filter(s => s.includes(':'));
    const tags = items.filter(s => !s.includes(':'));

    let html = '';
    if (rows.length) {
      html += '<dl class="detail-panel__params">'
        + rows.map(r => {
            const idx = r.indexOf(':');
            return `<div class="detail-panel__param"><dt>${escapeHtml(r.slice(0, idx).trim())}</dt><dd>${escapeHtml(r.slice(idx + 1).trim())}</dd></div>`;
          }).join('')
        + '</dl>';
    }
    if (tags.length) {
      html += '<div class="detail-panel__specs">'
        + tags.map(t => `<span class="detail-panel__spec">${escapeHtml(t)}</span>`).join('')
        + '</div>';
    }
    return html;
  }

  // 渲染详情主体（大图 + 信息 + 同类推荐）
  function renderDetailBody(product) {
    const img = product.image
      ? `<img class="detail-panel__img" src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" data-zoom="${escapeHtml(product.image)}" title="点击放大">`
      : `<div class="detail-panel__img detail-panel__img--empty">暂无图片</div>`;

    detailBody.innerHTML = `
      <div class="detail-panel__main">
        <div class="detail-panel__gallery">
          ${img}
          ${product.tag ? `<span class="detail-panel__tag">${escapeHtml(product.tag)}</span>` : ''}
        </div>
        <div class="detail-panel__info">
          <h3 class="detail-panel__name">${escapeHtml(product.name)}</h3>
          <p class="detail-panel__price">¥${product.price}</p>
          ${renderSpecs(product.specs)}
          <button class="btn btn--primary btn--block detail-panel__add" data-id="${product.id}">加入购物车</button>
        </div>
      </div>
      <div class="detail-panel__related">
        <h4 class="detail-panel__related-title">同类推荐</h4>
        <div class="detail-panel__related-list" id="detailRelated">加载中...</div>
      </div>
    `;
    loadRelatedProducts(product);
  }

  async function openProductDetail(id) {
    currentDetailId = Number(id);
    detailOverlay.classList.add('is-open');
    detailPanel.classList.add('is-open');
    detailBody.innerHTML = '<p class="detail-panel__loading">加载中...</p>';
    try {
      const product = await api(`/api/products/${id}`);
      if (currentDetailId !== Number(id)) return; // 期间已切换到其他商品
      renderDetailBody(product);
    } catch {
      if (currentDetailId === Number(id)) {
        detailBody.innerHTML = '<p class="detail-panel__error">商品加载失败，请稍后重试</p>';
      }
    }
  }

  function closeDetail() {
    currentDetailId = null;
    detailOverlay.classList.remove('is-open');
    detailPanel.classList.remove('is-open');
    closeLightbox();
  }

  // 同类推荐：同分类下最多 4 件（排除当前商品）
  async function loadRelatedProducts(product) {
    const relatedEl = document.getElementById('detailRelated');
    if (!relatedEl) return;
    if (!product.category_id) {
      relatedEl.innerHTML = '<p class="detail-panel__related-empty">该商品暂无同类推荐</p>';
      return;
    }
    try {
      const list = await api(`/api/products?categoryId=${product.category_id}`);
      const others = list.filter(p => p.id !== product.id).slice(0, 4);
      if (others.length === 0) {
        relatedEl.innerHTML = '<p class="detail-panel__related-empty">暂无更多同类商品</p>';
        return;
      }
      relatedEl.innerHTML = others.map(p => `
        <div class="detail-panel__related-card" data-id="${p.id}">
          <div class="detail-panel__related-img">
            ${p.image ? `<img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" loading="lazy">` : ''}
          </div>
          <div class="detail-panel__related-body">
            <p class="detail-panel__related-name">${escapeHtml(p.name)}</p>
            <p class="detail-panel__related-price">¥${p.price}</p>
          </div>
        </div>
      `).join('');
    } catch {
      relatedEl.innerHTML = '';
    }
  }

  // ===== 图片放大 =====
  function openLightbox(src) {
    lightboxImg.src = src;
    lightbox.classList.add('is-open');
  }
  function closeLightbox() {
    lightbox.classList.remove('is-open');
    lightboxImg.src = '';
  }

  // 详情弹窗事件（委托）
  detailBody.addEventListener('click', e => {
    // 点击大图 → 放大查看
    const zoom = e.target.closest('[data-zoom]');
    if (zoom) { openLightbox(zoom.dataset.zoom); return; }
    // 点击「加入购物车」
    const addBtn = e.target.closest('.detail-panel__add');
    if (addBtn) { addToCart(Number(addBtn.dataset.id)); return; }
    // 点击同类推荐 → 切换详情
    const card = e.target.closest('.detail-panel__related-card');
    if (card) openProductDetail(Number(card.dataset.id));
  });

  detailClose.addEventListener('click', closeDetail);
  detailOverlay.addEventListener('click', closeDetail);
  lightboxClose.addEventListener('click', closeLightbox);
  lightbox.addEventListener('click', e => {
    if (e.target === lightbox) closeLightbox();
  });

  // Esc 关闭（优先关闭图片放大层，再关详情）
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (lightbox.classList.contains('is-open')) closeLightbox();
    else if (detailPanel.classList.contains('is-open')) closeDetail();
  });

  // ===== 事件绑定 =====
  productsEl.addEventListener('click', e => {
    // 「加入购物车」按钮 → 只加购，不打开详情
    const addBtn = e.target.closest('.product-card__add');
    if (addBtn) {
      addToCart(Number(addBtn.dataset.id));
      return;
    }
    // 点击卡片其他区域 → 打开商品详情
    const card = e.target.closest('.product-card');
    if (card) openProductDetail(Number(card.dataset.id));
  });

  cartList.addEventListener('click', e => {
    const btn = e.target.closest('.cart-item__remove');
    if (btn) removeFromCart(Number(btn.dataset.id));
  });

  cartBtn.addEventListener('click', openCart);
  cartClose.addEventListener('click', closeCart);
  cartOverlay.addEventListener('click', closeCart);
  // ===== Toast 通知 =====
  const toastContainer = document.getElementById('toastContainer');

  function showToast(message) {
    // 移除已有 toast
    toastContainer.innerHTML = '';

    const overlay = document.createElement('div');
    overlay.className = 'toast-overlay';

    const box = document.createElement('div');
    box.className = 'toast-box';
    box.innerHTML = `
      <div class="toast-icon">🛠️</div>
      <p class="toast-msg">${escapeHtml(message)}</p>
      <button class="toast-close">我知道了</button>
    `;

    toastContainer.appendChild(overlay);
    toastContainer.appendChild(box);

    // 开启动画
    requestAnimationFrame(() => {
      toastContainer.classList.add('is-open');
    });

    // 关闭函数
    const dismiss = () => {
      toastContainer.classList.remove('is-open');
      setTimeout(() => { toastContainer.innerHTML = ''; }, 300);
    };

    box.querySelector('.toast-close').addEventListener('click', dismiss);
    overlay.addEventListener('click', dismiss);

    // 5 秒后自动关闭
    setTimeout(dismiss, 5000);
  }

  checkoutBtn.addEventListener('click', () => {
    showToast('此功能正在开发，请联系商家');
  });

  // ===== 排序 + 筛选 事件 =====
  sortSelect.addEventListener('change', () => applyFiltersAndSort());
  subCatFilter.addEventListener('change', () => {
    currentSubCatId = subCatFilter.value;
    applyFiltersAndSort();
  });

  // ===== 搜索 =====
  let searchTimer;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => loadProducts(searchInput.value, currentCategoryId), 200);
  });

  // ===== 管理员入口 =====
  async function checkAdminRole() {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    try {
      const res = await fetch('/api/user/profile', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return;
      const { data } = await res.json();
      if (data.role === 'admin') {
        adminLink.style.display = 'inline-flex';
      }
    } catch { /* 静默 */ }
  }

  // ===== 用户登录/注册 =====
  const authOverlay = document.getElementById('authOverlay');
  const authModal = document.getElementById('authModal');
  const authTitle = document.getElementById('authTitle');
  const authSwitch = document.getElementById('authSwitch');
  const authSwitchLink = document.getElementById('authSwitchLink');
  const authUsername = document.getElementById('authUsername');
  const authPassword = document.getElementById('authPassword');
  const authError = document.getElementById('authError');
  const authSubmit = document.getElementById('authSubmit');
  const authClose = document.getElementById('authClose');
  const authCancel = document.getElementById('authCancel');
  const userBtn = document.getElementById('userBtn');
  const userLabel = document.getElementById('userLabel');

  let authMode = 'login'; // 'login' | 'register'

  function openAuth(mode = 'login') {
    authMode = mode;
    authTitle.textContent = mode === 'login' ? '登录' : '注册';
    authSubmit.textContent = mode === 'login' ? '登录' : '注册';
    authSwitch.innerHTML = mode === 'login'
      ? '还没有账号？<a href="#" id="authSwitchLink">立即注册</a>'
      : '已有账号？<a href="#" id="authSwitchLink">去登录</a>';
    document.getElementById('authSwitchLink').addEventListener('click', e => {
      e.preventDefault();
      openAuth(mode === 'login' ? 'register' : 'login');
    });
    authError.textContent = '';
    authUsername.value = '';
    authPassword.value = '';
    authOverlay.style.display = 'block';
    authModal.style.display = 'block';
    authUsername.focus();
  }

  function closeAuth() {
    authOverlay.style.display = 'none';
    authModal.style.display = 'none';
  }

  async function handleAuth() {
    const username = authUsername.value.trim();
    const password = authPassword.value;
    authError.textContent = '';

    if (!username) { authError.textContent = '请输入用户名'; return; }
    if (!password) { authError.textContent = '请输入密码'; return; }

    const endpoint = authMode === 'login' ? '/api/auth/login' : '/api/auth/register';
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        authError.textContent = data.error || '操作失败';
        return;
      }

      if (authMode === 'register') {
        // 注册成功 → 自动登录
        const loginRes = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        });
        const loginData = await loginRes.json();
        localStorage.setItem(USER_TOKEN_KEY, loginData.token);
        closeAuth();
        updateUserUI(loginData.username);
        await loadCart(); // 切换到用户购物车
      } else {
        localStorage.setItem(USER_TOKEN_KEY, data.token);
        closeAuth();
        updateUserUI(data.username);
        await loadCart(); // 切换到用户购物车
      }
    } catch {
      authError.textContent = '网络错误，请重试';
    }
  }

  function updateUserUI(username) {
    if (username) {
      userLabel.textContent = username;
      userBtn.classList.add('header__user--logged');
    } else {
      userLabel.textContent = '登录';
      userBtn.classList.remove('header__user--logged');
    }
  }

  async function logout() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem(USER_TOKEN_KEY)}` },
      });
    } catch { /* 静默 */ }
    localStorage.removeItem(USER_TOKEN_KEY);
    updateUserUI(null);
    await loadCart(); // 切换回匿名购物车
  }

  userBtn.addEventListener('click', () => {
    const token = localStorage.getItem(USER_TOKEN_KEY);
    if (token) {
      // 已登录 → 显示退出确认
      if (confirm(`确定要退出「${userLabel.textContent}」吗？`)) logout();
    } else {
      openAuth('login');
    }
  });

  authSubmit.addEventListener('click', handleAuth);
  authClose.addEventListener('click', closeAuth);
  authCancel.addEventListener('click', closeAuth);
  authOverlay.addEventListener('click', closeAuth);

  // 回车提交
  authPassword.addEventListener('keydown', e => {
    if (e.key === 'Enter') handleAuth();
  });

  // ===== 页面加载时恢复登录态 =====
  async function restoreUserSession() {
    const token = localStorage.getItem(USER_TOKEN_KEY);
    if (!token) return;
    try {
      const res = await fetch('/api/user/profile', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) { localStorage.removeItem(USER_TOKEN_KEY); return; }
      const { data } = await res.json();
      if (data.role === 'user' && data.username) {
        updateUserUI(data.username);
      } else {
        // 非用户 token（如 admin token 存在 USER_TOKEN_KEY）
        localStorage.removeItem(USER_TOKEN_KEY);
      }
    } catch { /* 静默 */ }
  }

  // ===== 初始加载 =====
  loadCategories();
  loadProducts();
  loadCart(); // 页面加载时即显示购物车数量
  checkAdminRole();
  restoreUserSession();
});
