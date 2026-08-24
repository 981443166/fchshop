// FCH Shop — 管理后台逻辑
document.addEventListener('DOMContentLoaded', () => {
  const TOKEN_KEY = 'fchshop_admin_token';

  // ===== DOM 引用 — 登录 =====
  const loginPage  = document.getElementById('loginPage');
  const loginUser  = document.getElementById('loginUser');
  const loginPass  = document.getElementById('loginPass');
  const loginError = document.getElementById('loginError');
  const loginBtn   = document.getElementById('loginBtn');

  // ===== DOM 引用 — 面板 =====
  const dashboard  = document.getElementById('dashboard');
  const adminName  = document.getElementById('adminName');
  const logoutBtn  = document.getElementById('logoutBtn');
  const productTbl = document.getElementById('productTable');
  const addBtn     = document.getElementById('addBtn');
  const addCatBtn  = document.getElementById('addCatBtn');
  const adminSearch = document.getElementById('adminSearch');

  // ===== DOM 引用 — 商品弹窗 =====
  const modalOverlay = document.getElementById('modalOverlay');
  const modal        = document.getElementById('modal');
  const modalTitle   = document.getElementById('modalTitle');
  const modalClose   = document.getElementById('modalClose');
  const modalCancel  = document.getElementById('modalCancel');
  const modalSave    = document.getElementById('modalSave');
  const prodName      = document.getElementById('prodName');
  const prodPrice     = document.getElementById('prodPrice');
  const prodOriginalPrice = document.getElementById('prodOriginalPrice');
  const prodStock     = document.getElementById('prodStock');
  const prodImageFile = document.getElementById('prodImageFile');
  const imgPreview    = document.getElementById('imgPreview');
  const imgPreviewSrc = document.getElementById('imgPreviewSrc');
  const prodImageFiles = document.getElementById('prodImageFiles');
  const imgList       = document.getElementById('imgList');
  const prodCategory  = document.getElementById('prodCategory');
  const prodTag       = document.getElementById('prodTag');
  const prodSpecs     = document.getElementById('prodSpecs');
  const prodDesc      = document.getElementById('prodDesc');
  const prodActive    = document.getElementById('prodActive');

  // ===== DOM 引用 — 统计 & 批量操作 =====
  const statProducts   = document.getElementById('statProducts');
  const statActive     = document.getElementById('statActive');
  const statCategories = document.getElementById('statCategories');
  const statSoldOut    = document.getElementById('statSoldOut');
  const statImages     = document.getElementById('statImages');
  const cleanOrphansBtn = document.getElementById('cleanOrphansBtn');
  const prodCatFilter  = document.getElementById('prodCatFilter');
  const batchActions   = document.getElementById('batchActions');
  const batchInfo      = document.getElementById('batchInfo');
  const batchActiveBtn = document.getElementById('batchActiveBtn');
  const batchInactiveBtn = document.getElementById('batchInactiveBtn');
  const batchDelBtn    = document.getElementById('batchDelBtn');
  const selectAll      = document.getElementById('selectAll');

  // ===== DOM 引用 — 分类面板 & 弹窗 =====
  const catParentFilter = document.getElementById('catParentFilter');
  const catSortSelect   = document.getElementById('catSortSelect');
  const categoryTable   = document.getElementById('categoryTable');
  const filterInfo      = document.getElementById('filterInfo');
  const catModalOverlay = document.getElementById('catModalOverlay');
  const catModal        = document.getElementById('catModal');
  const catModalTitle   = document.getElementById('catModalTitle');
  const catModalClose   = document.getElementById('catModalClose');
  const catModalCancel  = document.getElementById('catModalCancel');
  const catModalSave    = document.getElementById('catModalSave');
  const catName         = document.getElementById('catName');
  const catNameHint     = document.getElementById('catNameHint');
  const catParent       = document.getElementById('catParent');
  const catSort         = document.getElementById('catSort');

  // ===== DOM 引用 — 确认弹窗 =====
  const confirmOverlay  = document.getElementById('confirmOverlay');
  const confirmModal    = document.getElementById('confirmModal');
  const confirmTitle    = document.getElementById('confirmTitle');
  const confirmMsg      = document.getElementById('confirmMsg');
  const confirmCancel   = document.getElementById('confirmCancel');
  const confirmOk       = document.getElementById('confirmOk');

  // ===== 状态 =====
  let token = localStorage.getItem(TOKEN_KEY);
  let editingId = null;       // 商品编辑 ID
  let editingCatId = null;       // 分类编辑 ID
  let allCategories = [];
  let allProducts = [];           // 原始商品数据（用于搜索）
  let currentParentFilter = '';  // 当前父级筛选 ID
  let adminSearchTerm = '';       // 搜索关键词
  let currentProdCatFilter = '';  // 商品分类筛选 ID
  let selectedIds = new Set();    // 批量选中的商品 ID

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
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(url, { headers, ...options });
    // token 失效 → 自动登出（登录接口除外，避免登录失败被登出）
    if (res.status === 401 && !url.includes('/api/admin/login')) {
      doLogout();
      throw new Error('登录已过期，请重新登录');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  // ===== 登录 =====
  async function doLogin() {
    loginError.textContent = '';
    try {
      const data = await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ username: loginUser.value, password: loginPass.value }),
      });
      token = data.token;
      localStorage.setItem(TOKEN_KEY, token);
      adminName.textContent = data.username;
      loginPage.style.display = 'none';
      dashboard.style.display = '';  // 恢复 CSS 默认 flex 布局
      await loadCategories();
      loadProducts();
      loadStats();
    } catch (e) {
      loginError.textContent = e.message;
    }
  }

  function doLogout() {
    token = null;
    localStorage.removeItem(TOKEN_KEY);
    loginPage.style.display = '';  // 恢复 CSS 默认 flex 布局
    dashboard.style.display = 'none';
    loginUser.value = '';
    loginPass.value = '';
  }

  // ===== 分类加载 =====
  async function loadCategories() {
    try {
      allCategories = await api('/api/admin/categories');
      populateCategorySelects();
    } catch { /* 静默 */ }
  }

  // 填充所有分类下拉框
  function populateCategorySelects() {
    // 商品弹窗分类下拉
    prodCategory.innerHTML = '<option value="">无分类</option>';

    const topLevel = allCategories.filter(c => !c.parent_id);
    const children = allCategories.filter(c => c.parent_id);

    topLevel.forEach(cat => {
      prodCategory.innerHTML += `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`;
      children
        .filter(c => c.parent_id === cat.id)
        .forEach(sub => {
          prodCategory.innerHTML += `<option value="${sub.id}">&nbsp;&nbsp;└ ${escapeHtml(sub.name)}</option>`;
        });
    });

    // 分类弹窗父级下拉（只显示一级分类）
    catParent.innerHTML = '<option value="">无（作为一级分类）</option>';
    topLevel.forEach(cat => {
      catParent.innerHTML += `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`;
    });

    // 商品列表分类筛选下拉（含二级分类，缩进显示）
    prodCatFilter.innerHTML = '<option value="">全部分类</option>';
    topLevel.forEach(cat => {
      prodCatFilter.innerHTML += `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`;
      children
        .filter(c => c.parent_id === cat.id)
        .forEach(sub => {
          prodCatFilter.innerHTML += `<option value="${sub.id}">&nbsp;&nbsp;└ ${escapeHtml(sub.name)}</option>`;
        });
    });
    prodCatFilter.value = currentProdCatFilter;
  }

  // ===== 商品加载 & 渲染 =====
  async function loadProducts() {
    try {
      allProducts = await api('/api/admin/products');
      renderProductTable();
    } catch (e) {
      if (e.message.includes('401')) doLogout();
    }
  }

  function renderProductTable() {
    // 搜索过滤
    let products = allProducts;
    if (adminSearchTerm) {
      const term = adminSearchTerm.toLowerCase();
      products = allProducts.filter(p =>
        p.name.toLowerCase().includes(term) ||
        String(p.id).includes(term)
      );
    }
    // 分类筛选
    if (currentProdCatFilter) {
      products = products.filter(p => p.category_id === Number(currentProdCatFilter));
    }

    if (products.length === 0) {
      productTbl.innerHTML = `<tr><td colspan="7" class="empty-row">${adminSearchTerm ? '没有匹配的商品' : '暂无商品'}</td></tr>`;
      updateBatchBar();
      return;
    }

    // 构建分类 ID → 名称映射
    const catMap = {};
    allCategories.forEach(c => { catMap[c.id] = c.name; });

    productTbl.innerHTML = products.map(p => {
      const active = p.is_active !== 0;
      const checked = selectedIds.has(p.id) ? 'checked' : '';
      const hasDiscount = p.original_price && Number(p.original_price) > Number(p.price);
      const priceHtml = hasDiscount
        ? `¥${p.price} <s class="tbl-price-orig">¥${p.original_price}</s>`
        : `¥${p.price}`;
      return `
      <tr class="${active ? '' : 'row-inactive'}">
        <td><input type="checkbox" class="row-check" data-id="${p.id}" ${checked}></td>
        <td>${p.id}</td>
        <td><img src="${escapeHtml(p.image)}" alt="${escapeHtml(p.name)}" class="tbl-img" loading="lazy"></td>
        <td>
          ${escapeHtml(p.name)}
          ${p.category_id && catMap[p.category_id] ? `<div class="tbl-cat">${escapeHtml(catMap[p.category_id])}</div>` : ''}
        </td>
        <td>${priceHtml}</td>
        <td>
          <span class="status-badge${active ? ' status-badge--on' : ' status-badge--off'}">${active ? '上架' : '下架'}</span>
          <button class="btn btn--sm status-toggle" data-toggle-active="${p.id}" data-active="${active ? 1 : 0}">${active ? '下架' : '上架'}</button>
        </td>
        <td>
          <div class="actions">
            <button class="btn btn--sm btn--primary" data-edit="${p.id}">编辑</button>
            <button class="btn btn--sm btn--danger" data-del="${p.id}">删除</button>
          </div>
        </td>
      </tr>
    `;
    }).join('');

    updateSelectAll();
    updateBatchBar();
  }

  // ===== 批量选择 =====
  function updateSelectAll() {
    const boxes = productTbl.querySelectorAll('.row-check');
    selectAll.checked = boxes.length > 0 && selectedIds.size === boxes.length;
    selectAll.indeterminate = selectedIds.size > 0 && selectedIds.size < boxes.length;
  }

  function updateBatchBar() {
    const n = selectedIds.size;
    batchInfo.textContent = `已选 ${n} 项`;
    batchActions.style.display = n > 0 ? 'inline-flex' : 'none';
  }

  // 清空选择（过滤条件变化时保持选中状态，仅在重新加载数据后保留）
  function clearSelection() {
    selectedIds.clear();
    updateBatchBar();
    updateSelectAll();
  }

  // ===== 后台统计 & 孤儿图片 =====
  function formatBytes(b) {
    if (b >= 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
    if (b >= 1024) return (b / 1024).toFixed(1) + ' KB';
    return b + ' B';
  }

  async function loadStats() {
    try {
      const s = await api('/api/admin/stats');
      statProducts.textContent = s.productCount;
      statActive.textContent = `上架中 ${s.activeCount}`;
      statCategories.textContent = s.categoryCount;
      statSoldOut.textContent = s.soldOutCount;
      statImages.textContent = formatBytes(s.imageBytes);

      // 孤儿图片提示
      const o = await api('/api/admin/uploads/orphans');
      cleanOrphansBtn.style.display = o.count > 0 ? 'inline-block' : 'none';
      cleanOrphansBtn.textContent = `🧹 清理孤儿图片（${o.count} 张 / ${formatBytes(o.totalSize)}）`;
    } catch { /* 静默 */ }
  }

  async function cleanOrphans() {
    try {
      const o = await api('/api/admin/uploads/orphans');
      if (o.count === 0) {
        cleanOrphansBtn.style.display = 'none';
        return;
      }
      const ok = await showConfirm('清理孤儿图片',
        `将删除 ${o.count} 张未被任何商品引用的图片（共 ${formatBytes(o.totalSize)}），此操作不可恢复。确定继续？`);
      if (!ok) return;
      const r = await api('/api/admin/uploads/orphans', { method: 'DELETE' });
      alert(`已清理 ${r.removed} 张孤儿图片`);
      loadStats();
    } catch (e) {
      alert(e.message);
    }
  }

  // ===== 批量操作 =====
  async function batchSetActive(is_active) {
    if (selectedIds.size === 0) return;
    const label = is_active ? '批量上架' : '批量下架';
    const ok = await showConfirm(label, `将${is_active ? '上架' : '下架'}选中的 ${selectedIds.size} 件商品，确定？`);
    if (!ok) return;
    try {
      await api('/api/admin/products/batch', {
        method: 'PATCH',
        body: JSON.stringify({ ids: [...selectedIds], is_active }),
      });
      clearSelection();
      await loadProducts();
      loadStats();
    } catch (e) {
      alert(e.message);
    }
  }

  async function batchDelete() {
    if (selectedIds.size === 0) return;
    const ok = await showConfirm('批量删除',
      `将删除选中的 ${selectedIds.size} 件商品及其图片文件，此操作不可恢复。确定？`);
    if (!ok) return;
    try {
      const r = await api('/api/admin/products/batch', {
        method: 'DELETE',
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      clearSelection();
      await loadProducts();
      loadStats();
      alert(`已删除 ${r.deleted} 件商品`);
    } catch (e) {
      alert(e.message);
    }
  }

  // 单商品快捷上架/下架
  async function toggleActive(id, isActive) {
    try {
      await api(`/api/admin/products/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: isActive ? 0 : 1 }),
      });
      await loadProducts();
      loadStats();
    } catch (e) {
      alert(e.message);
    }
  }

  // ===== 商品弹窗 =====
  // 附加图状态：keptExtras = 已上传保留的附加图路径；pendingFiles = 新选择的待上传文件
  let keptExtras = [];
  let pendingFiles = [];

  // 渲染附加图列表（缩略图 + 删除按钮）
  function renderImgList() {
    if (keptExtras.length === 0 && pendingFiles.length === 0) {
      imgList.innerHTML = '<p class="modal__hint">暂无附加图片</p>';
      return;
    }
    const keptHtml = keptExtras.map((url, i) => `
      <div class="modal__img-item">
        <img src="${escapeHtml(url)}" alt="附加图${i + 1}">
        <button type="button" class="modal__img-remove" data-keep="${i}" title="移除">&times;</button>
      </div>
    `).join('');
    const pendingHtml = pendingFiles.map((file, i) => `
      <div class="modal__img-item">
        <img src="${URL.createObjectURL(file)}" alt="新图${i + 1}">
        <button type="button" class="modal__img-remove" data-pending="${i}" title="移除">&times;</button>
      </div>
    `).join('');
    imgList.innerHTML = keptHtml + pendingHtml;
  }

  imgList.addEventListener('click', e => {
    const keepBtn = e.target.closest('[data-keep]');
    if (keepBtn) {
      keptExtras.splice(Number(keepBtn.dataset.keep), 1);
      renderImgList();
      return;
    }
    const pendingBtn = e.target.closest('[data-pending]');
    if (pendingBtn) {
      pendingFiles.splice(Number(pendingBtn.dataset.pending), 1);
      renderImgList();
    }
  });

  // 选择附加图文件
  prodImageFiles.addEventListener('change', () => {
    const files = Array.from(prodImageFiles.files || []);
    pendingFiles.push(...files);
    prodImageFiles.value = ''; // 允许重复选择同一文件
    renderImgList();
  });

  async function openModal(title, product = null) {
    modalTitle.textContent = title;
    if (product) {
      editingId = product.id;
      prodName.value  = product.name;
      prodPrice.value = product.price;
      prodOriginalPrice.value = product.original_price ?? '';
      prodStock.value = product.stock ?? '';
      prodCategory.value = product.category_id || '';
      prodTag.value   = product.tag;
      prodSpecs.value = product.specs || '';
      prodDesc.value  = product.description || '';
      prodActive.value = product.is_active !== undefined ? String(product.is_active) : '1';
      prodImageFile.value = ''; // 清除文件选择
      // 已有附加图（JSON 字符串 → 数组）
      try { keptExtras = JSON.parse(product.images || '[]'); } catch { keptExtras = []; }
      if (!Array.isArray(keptExtras)) keptExtras = [];
      pendingFiles = [];
      renderImgList();
      // 显示已有图片预览
      if (product.image) {
        imgPreviewSrc.src = product.image;
        imgPreview.style.display = 'block';
      } else {
        imgPreview.style.display = 'none';
      }
    } else {
      editingId = null;
      prodName.value = prodPrice.value = prodTag.value = prodSpecs.value = '';
      prodOriginalPrice.value = prodStock.value = prodDesc.value = '';
      prodActive.value = '1';
      prodCategory.value = '';
      prodImageFile.value = '';
      imgPreview.style.display = 'none';
      keptExtras = [];
      pendingFiles = [];
      renderImgList();
    }
    modalOverlay.classList.add('is-open');
    modal.classList.add('is-open');
  }

  function closeModal() {
    modalOverlay.classList.remove('is-open');
    modal.classList.remove('is-open');
  }

  // 图片选择预览
  prodImageFile.addEventListener('change', () => {
    const file = prodImageFile.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (e) => {
        imgPreviewSrc.src = e.target.result;
        imgPreview.style.display = 'block';
      };
      reader.readAsDataURL(file);
    } else {
      imgPreview.style.display = 'none';
    }
  });

  async function saveProduct() {
    const name = prodName.value.trim();
    const price = Number(prodPrice.value);
    if (!name || isNaN(price)) {
      alert('请填写商品名称和价格');
      return;
    }

    // 使用 FormData 支持文件上传
    const formData = new FormData();
    formData.append('name', name);
    formData.append('price', price);
    formData.append('tag', prodTag.value.trim());
    formData.append('specs', prodSpecs.value.trim());
    formData.append('category_id', prodCategory.value || '');
    formData.append('original_price', prodOriginalPrice.value.trim());
    formData.append('stock', prodStock.value.trim());
    formData.append('description', prodDesc.value.trim());
    formData.append('is_active', prodActive.value);
    // 附加图：保留的已上传路径（JSON）+ 新选择的文件
    formData.append('images', JSON.stringify(keptExtras));
    pendingFiles.forEach(file => formData.append('imageFiles', file));

    const file = prodImageFile.files[0];
    if (file) {
      formData.append('imageFile', file);
    }

    const url = editingId
      ? `/api/admin/products/${editingId}`
      : '/api/admin/products';
    const method = editingId ? 'PUT' : 'POST';

    // 不带 Content-Type — 浏览器自动设置 multipart boundary
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    try {
      const res = await fetch(url, { method, headers, body: formData });
      const data = await res.json();
      if (res.status === 401) { doLogout(); throw new Error('登录已过期，请重新登录'); }
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      closeModal();
      loadProducts();
    } catch (e) {
      alert(e.message);
    }
  }

  // ===== 自定义确认弹窗 =====
  function showConfirm(title, message) {
    return new Promise((resolve) => {
      confirmTitle.textContent = title;
      confirmMsg.textContent = message;
      confirmOverlay.classList.add('is-open');
      confirmModal.classList.add('is-open');

      const cleanup = () => {
        confirmOverlay.classList.remove('is-open');
        confirmModal.classList.remove('is-open');
        confirmOk.removeEventListener('click', onOk);
        confirmCancel.removeEventListener('click', onCancel);
        confirmOverlay.removeEventListener('click', onCancel);
      };

      const onOk = () => { cleanup(); resolve(true); };
      const onCancel = () => { cleanup(); resolve(false); };

      confirmOk.addEventListener('click', onOk);
      confirmCancel.addEventListener('click', onCancel);
      confirmOverlay.addEventListener('click', onCancel);
    });
  }

  async function deleteProduct(id) {
    const ok = await showConfirm('确认删除', '确定要删除该商品吗？此操作不可撤销。');
    if (!ok) return;
    try {
      await api(`/api/admin/products/${id}`, { method: 'DELETE' });
      loadProducts();
    } catch (e) {
      alert(e.message);
    }
  }

  // ===== 分类弹窗 =====
  // 打开分类弹窗 — 不传参 = 新增模式，传入 category 对象 = 编辑模式
  function openCatModal(category = null) {
    if (category) {
      // 编辑模式：预填当前数据
      editingCatId = category.id;
      catModalTitle.textContent = '编辑分类';
      catName.value = category.name;
      catParent.value = category.parent_id || '';
      catSort.value = category.sort || 0;
      catModalSave.textContent = '更 新';
    } else {
      // 新增模式：清空表单
      editingCatId = null;
      catModalTitle.textContent = '新增分类';
      catName.value = '';
      catParent.value = '';
      catSort.value = '0';
      catModalSave.textContent = '保 存';
    }
    catNameHint.textContent = '';
    catName.classList.remove('modal__input--error');
    catModalSave.disabled = false;
    catModalOverlay.classList.add('is-open');
    catModal.classList.add('is-open');
    catName.focus();
  }

  function closeCatModal() {
    catModalOverlay.classList.remove('is-open');
    catModal.classList.remove('is-open');
  }

  // 实时校验名称长度
  catName.addEventListener('input', () => {
    const len = catName.value.length;
    if (len > 20) {
      catNameHint.textContent = `已超出 ${len - 20} 个字符`;
      catNameHint.className = 'modal__hint modal__hint--error';
      catName.classList.add('modal__input--error');
    } else if (len >= 16) {
      catNameHint.textContent = `剩余 ${20 - len} 个字符`;
      catNameHint.className = 'modal__hint';
      catName.classList.remove('modal__input--error');
    } else {
      catNameHint.textContent = '';
      catNameHint.className = 'modal__hint';
      catName.classList.remove('modal__input--error');
    }
  });

  // 保存分类 — 新增 (POST) 或 更新 (PUT)
  async function saveCategory() {
    const name = catName.value.trim();
    if (!name) {
      catNameHint.textContent = '请输入分类名称';
      catNameHint.className = 'modal__hint modal__hint--error';
      catName.classList.add('modal__input--error');
      catName.focus();
      return;
    }
    if (name.length > 20) return;

    const sortVal = Number(catSort.value);
    if (isNaN(sortVal) || sortVal < 0) {
      catNameHint.textContent = '排序值请输入非负整数';
      catNameHint.className = 'modal__hint modal__hint--error';
      return;
    }

    // 提交状态
    catModalSave.disabled = true;
    catModalSave.textContent = '保存中...';

    const body = {
      name: name,
      parent_id: catParent.value ? Number(catParent.value) : null,
      sort: sortVal,
    };

    /*
     * ============================================================
     *  MOCK 模式切换说明：
     *  如需使用前端模拟数据，请将下方 try 块替换为注释中的 mock 代码，
     *  并注释掉真实 API 调用。
     * ============================================================
     *
     * // --- MOCK: 开始 ---
     * if (editingCatId) {
     *   const idx = allCategories.findIndex(c => c.id === editingCatId);
     *   if (idx !== -1) Object.assign(allCategories[idx], body);
     * } else {
     *   body.id = Math.max(0, ...allCategories.map(c => c.id)) + 1;
     *   allCategories.push(body);
     * }
     * closeCatModal();
     * renderCategoryTable();
     * populateCategorySelects();
     * // --- MOCK: 结束 ---
     */

    try {
      if (editingCatId) {
        // 更新 — PUT
        await api(`/api/admin/categories/${editingCatId}`, {
          method: 'PUT',
          body: JSON.stringify(body),
        });
      } else {
        // 新增 — POST
        await api('/api/admin/categories', {
          method: 'POST',
          body: JSON.stringify(body),
        });
      }
      closeCatModal();
      await loadCategories();
      populateParentFilter(); // 刷新父级筛选下拉
      renderCategoryTable();
      loadProducts(); // 刷新商品表中的分类信息
    } catch (e) {
      alert(e.message);
      catModalSave.disabled = false;
      catModalSave.textContent = editingCatId ? '更 新' : '保 存';
    }
  }

  // ===== 父级筛选下拉 =====
  function populateParentFilter() {
    const topLevel = allCategories.filter(c => !c.parent_id);
    let html = '<option value="">全部父级（显示所有）</option>';
    topLevel.forEach(cat => {
      html += `<option value="${cat.id}">${escapeHtml(cat.name)}</option>`;
    });
    catParentFilter.innerHTML = html;
    catParentFilter.value = currentParentFilter;
  }

  // ===== 分类表格渲染 & 排序 =====
  function sortCategories(cats, sortKey) {
    const sorted = [...cats];
    switch (sortKey) {
      case 'sort-asc':
        sorted.sort((a, b) => (a.sort || 0) - (b.sort || 0));
        break;
      case 'sort-desc':
        sorted.sort((a, b) => (b.sort || 0) - (a.sort || 0));
        break;
      case 'name-asc':
        sorted.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
        break;
      case 'name-desc':
        sorted.sort((a, b) => b.name.localeCompare(a.name, 'zh-CN'));
        break;
      case 'id-asc':
        sorted.sort((a, b) => a.id - b.id);
        break;
      case 'id-desc':
        sorted.sort((a, b) => b.id - a.id);
        break;
      default:
        break;
    }
    return sorted;
  }

  function renderCategoryTable() {
    if (!allCategories.length) {
      categoryTable.innerHTML = '<tr><td colspan="5" class="empty-row">暂无分类</td></tr>';
      filterInfo.style.display = 'none';
      return;
    }

    // 构建父级名称映射
    const parentMap = {};
    allCategories.forEach(c => { parentMap[c.id] = c.name; });

    // 搜索过滤
    let filtered = allCategories;
    if (adminSearchTerm) {
      const term = adminSearchTerm.toLowerCase();
      filtered = filtered.filter(c =>
        c.name.toLowerCase().includes(term) ||
        String(c.id).includes(term)
      );
    }

    // 父级筛选
    if (currentParentFilter) {
      filtered = allCategories.filter(c => c.parent_id === Number(currentParentFilter));

      // 显示筛选提示
      const parentName = parentMap[currentParentFilter] || '';
      if (filtered.length) {
        filterInfo.innerHTML = `
          <span class="filter-info__label">📂 当前筛选：${escapeHtml(parentName)} 的子分类</span>
          <span style="color:#64748b">（共 ${filtered.length} 个）</span>
          <button class="filter-info__clear" id="filterClear">✕ 清除筛选</button>
        `;
      } else {
        filterInfo.innerHTML = `
          <span class="filter-info__label">📂 ${escapeHtml(parentName)} 下暂无子分类</span>
          <button class="filter-info__clear" id="filterClear">✕ 清除筛选</button>
        `;
      }
      filterInfo.style.display = 'flex';

      // 绑定清除按钮（每次重新渲染后重新绑定）
      setTimeout(() => {
        const clearBtn = document.getElementById('filterClear');
        if (clearBtn) {
          clearBtn.addEventListener('click', () => {
            currentParentFilter = '';
            catParentFilter.value = '';
            renderCategoryTable();
          });
        }
      }, 0);
    } else {
      filterInfo.style.display = 'none';
    }

    if (filtered.length === 0 && currentParentFilter) {
      categoryTable.innerHTML = '<tr><td colspan="5" class="empty-row">暂无子分类</td></tr>';
      return;
    }

    const sorted = sortCategories(filtered, catSortSelect.value);

    categoryTable.innerHTML = sorted.map(cat => `
      <tr>
        <td>${cat.id}</td>
        <td>${escapeHtml(cat.name)}</td>
        <td>${cat.parent_id && parentMap[cat.parent_id]
          ? `<span class="cat-parent-badge">${escapeHtml(parentMap[cat.parent_id])}</span>`
          : '<span style="color:#94a3b8">—</span>'}</td>
        <td>${cat.sort ?? 0}</td>
        <td>
          <div class="actions">
            <button class="btn btn--sm btn--primary" data-cat-edit="${cat.id}">编辑</button>
            <button class="btn btn--sm btn--danger" data-cat-del="${cat.id}">删除</button>
          </div>
        </td>
      </tr>
    `).join('');
  }

  async function deleteCategory(id) {
    const ok = await showConfirm('确认删除', '确定要删除该分类吗？如有关联子分类或商品，可能失败。');
    if (!ok) return;

    /*
     * MOCK 模式：
     * allCategories = allCategories.filter(c => c.id !== id);
     * renderCategoryTable();
     * populateCategorySelects();
     */

    try {
      await api(`/api/admin/categories/${id}`, { method: 'DELETE' });
      await loadCategories();
      populateParentFilter(); // 刷新父级筛选下拉
      renderCategoryTable();
      loadProducts();
    } catch (e) {
      alert(e.message);
    }
  }

  // ===== 标签切换逻辑 =====
  document.querySelector('.tabs').addEventListener('click', e => {
    const tab = e.target.closest('.tabs__item');
    if (!tab) return;

    // 更新激活态
    document.querySelectorAll('.tabs__item').forEach(t => t.classList.remove('tabs__item--active'));
    tab.classList.add('tabs__item--active');

    // 切换面板
    const target = tab.dataset.tab;
    document.getElementById('tabProducts').style.display   = target === 'products'   ? '' : 'none';
    document.getElementById('tabCategories').style.display = target === 'categories' ? '' : 'none';

    // 切换时刷新对应表格，应用当前搜索词
    if (target === 'products') renderProductTable();
    if (target === 'categories') renderCategoryTable();
  });

  // ===== 搜索 =====
  let searchTimer;
  adminSearch.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      adminSearchTerm = adminSearch.value.trim();
      // 根据当前激活的标签页刷新对应表格
      const isProductTab = document.getElementById('tabProducts').style.display !== 'none';
      if (isProductTab) {
        renderProductTable();
      } else {
        renderCategoryTable();
      }
    }, 250);
  });

  // ===== 父级筛选 + 排序切换 =====
  catParentFilter.addEventListener('change', () => {
    currentParentFilter = catParentFilter.value;
    renderCategoryTable();
  });
  catSortSelect.addEventListener('change', () => renderCategoryTable());

  // ===== 分类表格事件委托（编辑 / 删除） =====
  categoryTable.addEventListener('click', e => {
    const editBtn = e.target.closest('[data-cat-edit]');
    const delBtn  = e.target.closest('[data-cat-del]');

    if (editBtn) {
      const id = Number(editBtn.dataset.catEdit);
      const cat = allCategories.find(c => c.id === id);
      if (cat) openCatModal(cat);
    }

    if (delBtn) {
      deleteCategory(Number(delBtn.dataset.catDel));
    }
  });

  // ===== 事件绑定 — 登录 =====
  loginBtn.addEventListener('click', doLogin);
  [loginUser, loginPass].forEach(el => el.addEventListener('keydown', e => {
    if (e.key === 'Enter') doLogin();
  }));

  // ===== 事件绑定 — 面板 =====
  logoutBtn.addEventListener('click', doLogout);
  addBtn.addEventListener('click', () => openModal('新增商品'));
  addCatBtn.addEventListener('click', () => openCatModal());  // 新增分类（不传参）

  productTbl.addEventListener('click', e => {
    // 快捷上架/下架
    const toggleBtn = e.target.closest('[data-toggle-active]');
    if (toggleBtn) {
      toggleActive(Number(toggleBtn.dataset.toggleActive), Number(toggleBtn.dataset.active));
      return;
    }
    const editBtn = e.target.closest('[data-edit]');
    const delBtn  = e.target.closest('[data-del]');
    if (editBtn) {
      const id = Number(editBtn.dataset.edit);
      // 直查单个商品，避免全量拉取
      api(`/api/admin/products/${id}`).then(p => {
        if (p) openModal('编辑商品', p);
      });
    }
    if (delBtn) deleteProduct(Number(delBtn.dataset.del));
  });

  // 行复选框选中/取消
  productTbl.addEventListener('change', e => {
    const box = e.target.closest('.row-check');
    if (!box) return;
    const id = Number(box.dataset.id);
    if (box.checked) selectedIds.add(id);
    else selectedIds.delete(id);
    updateSelectAll();
    updateBatchBar();
  });

  // 全选/取消全选（作用于当前渲染的行）
  selectAll.addEventListener('change', () => {
    productTbl.querySelectorAll('.row-check').forEach(box => {
      const id = Number(box.dataset.id);
      box.checked = selectAll.checked;
      if (selectAll.checked) selectedIds.add(id);
      else selectedIds.delete(id);
    });
    updateSelectAll();
    updateBatchBar();
  });

  // ===== 批量操作 & 筛选 & 孤儿清理事件 =====
  batchActiveBtn.addEventListener('click', () => batchSetActive(true));
  batchInactiveBtn.addEventListener('click', () => batchSetActive(false));
  batchDelBtn.addEventListener('click', batchDelete);
  prodCatFilter.addEventListener('change', () => {
    currentProdCatFilter = prodCatFilter.value;
    renderProductTable();
  });
  cleanOrphansBtn.addEventListener('click', cleanOrphans);

  // ===== 事件绑定 — 商品弹窗 =====
  modalClose.addEventListener('click', closeModal);
  modalCancel.addEventListener('click', closeModal);
  modalOverlay.addEventListener('click', closeModal);
  modalSave.addEventListener('click', saveProduct);

  // ===== 事件绑定 — 分类弹窗 =====
  catModalClose.addEventListener('click', closeCatModal);
  catModalCancel.addEventListener('click', closeCatModal);
  catModalOverlay.addEventListener('click', closeCatModal);
  catModalSave.addEventListener('click', saveCategory);
  catName.addEventListener('keydown', e => {
    if (e.key === 'Enter') saveCategory();
  });

  // ===== 自动登录 =====
  if (token) {
    loginPage.style.display = 'none';
    dashboard.style.display = '';  // 恢复 CSS 默认 flex 布局
    adminName.textContent = 'admin';
    loadCategories().then(() => {
      loadProducts();
      populateParentFilter(); // 填充父级筛选下拉
      renderCategoryTable();  // 初始化分类表格
    });
    loadStats();
  }
});
