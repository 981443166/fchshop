const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const db = require('./db');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = 3000;

// 上传目录
const UPLOADS_DIR = path.join(__dirname, '..', 'public', 'uploads');
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// multer 配置
const storage = multer.diskStorage({
  destination: UPLOADS_DIR,
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const name = Date.now() + '-' + Math.round(Math.random() * 1e9) + ext;
    cb(null, name);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (req, file, cb) => {
    const allowed = /\.(jpg|jpeg|png|gif|webp|bmp)$/i;
    if (allowed.test(path.extname(file.originalname))) {
      cb(null, true);
    } else {
      cb(new Error('仅支持 JPG/PNG/GIF/WebP/BMP 格式'));
    }
  },
});

// 静态文件
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(UPLOADS_DIR));
app.use(express.json());

// ===== 图片缩放 =====
const PRODUCT_IMG_SIZE = 500; // 商品图片正方形边长
const MAX_CART_QTY = 99;      // 单件商品购物车数量上限

// 缩放失败时抛错（调用方负责删除文件并返回 400），不再静默保留原图
async function resizeProductImage(filePath) {
  const resizedPath = filePath + '.tmp';
  await sharp(filePath)
    .resize(PRODUCT_IMG_SIZE, PRODUCT_IMG_SIZE, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality: 85 })
    .toFile(resizedPath);
  fs.renameSync(resizedPath, filePath);
}

// 解析附加图列表（JSON 字符串 → 数组），仅接受 uploads 目录内的路径（防路径穿越）
function parseImages(str) {
  let list = [];
  try { list = JSON.parse(str || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  return list.filter(u => typeof u === 'string' && u.startsWith('/uploads/'));
}

// 删除 uploads 目录内的图片文件（path.basename 防路径穿越）
function removeUpload(url) {
  if (url && url.startsWith('/uploads/')) {
    fs.unlink(path.join(UPLOADS_DIR, path.basename(url)), () => {});
  }
}

// ===== Token 管理（SQLite 持久化，重启不丢失） =====
const tokens = new Map(); // token → { username, role, userId, expires }

// 启动时从数据库恢复未过期会话，并清理过期会话
function loadSessions() {
  const now = Date.now();
  for (const r of db.prepare('SELECT * FROM sessions WHERE expires > ?').all(now)) {
    tokens.set(r.token, { username: r.username, role: r.role, userId: r.user_id, expires: r.expires });
  }
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(now);
}

function saveSession(token, session) {
  tokens.set(token, session);
  db.prepare('INSERT OR REPLACE INTO sessions (token, username, role, user_id, expires) VALUES (?, ?, ?, ?, ?)')
    .run(token, session.username, session.role, session.userId ?? null, session.expires);
}

function deleteSession(token) {
  tokens.delete(token);
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function parseToken(req) {
  // 兼容大小写与多余空格：Bearer xxx / bearer xxx / Bearer  xxx
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  const token = m ? m[1].trim() : '';
  if (!token || !tokens.has(token)) return null;
  const session = tokens.get(token);
  if (Date.now() > session.expires) {
    deleteSession(token);
    return null;
  }
  return session;
}

// 定时清理过期会话（每小时）
setInterval(() => {
  db.prepare('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
}, 60 * 60 * 1000).unref();

// ===== 登录限流：连续失败 5 次锁定 15 分钟（按 IP + 用户名） =====
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCK_MS = 15 * 60 * 1000;
const loginFailures = new Map(); // key → { count, lockedUntil }

function loginKey(req, username) {
  return `${req.ip}|${String(username || '').toLowerCase()}`;
}

function isLoginLocked(key) {
  const rec = loginFailures.get(key);
  if (!rec) return false;
  if (rec.lockedUntil && Date.now() < rec.lockedUntil) return true;
  if (rec.lockedUntil) loginFailures.delete(key); // 锁定到期，清除记录
  return false;
}

function recordLoginFailure(key) {
  const rec = loginFailures.get(key) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_ATTEMPTS) {
    rec.lockedUntil = Date.now() + LOGIN_LOCK_MS;
    rec.count = 0;
  }
  loginFailures.set(key, rec);
}

function clearLoginFailures(key) {
  loginFailures.delete(key);
}

// 带 Authorization 头但 token 无效/过期 → 返回 401，避免静默降级为匿名
function invalidToken(req, session) {
  return req.headers.authorization && !session;
}

// ===== 匿名访客标识（guestId cookie） =====
// 每个未登录访客拥有独立购物车，不再全站共享
function getCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach(p => {
    const i = p.indexOf('=');
    if (i > -1) {
      try {
        out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
      } catch {
        // 非法百分号编码（如 %zz）→ 忽略该 cookie，避免请求 500
      }
    }
  });
  return out;
}

function getGuestId(req, res) {
  const gid = getCookies(req).guest_id;
  if (gid && gid.length >= 16 && /^[a-f0-9]+$/i.test(gid)) return gid;
  const newGid = crypto.randomBytes(16).toString('hex');
  res.setHeader('Set-Cookie', `guest_id=${newGid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}`);
  return newGid;
}

// 当前购物车归属：登录用户按 user_id，匿名按 guest_id
function cartOwnerWhere(req, res) {
  const session = parseToken(req);
  if (session && session.role === 'user') {
    return { sql: 'user_id = ?', params: [session.userId] };
  }
  return { sql: 'guest_id = ?', params: [getGuestId(req, res)] };
}

function authMiddleware(req, res, next) {
  const session = parseToken(req);
  if (!session || session.role !== 'admin') {
    return res.status(401).json({ error: '未登录或登录已过期' });
  }
  req.admin = session;
  next();
}

function userMiddleware(req, res, next) {
  const session = parseToken(req);
  if (!session) {
    return res.status(401).json({ error: '请先登录' });
  }
  req.user = session;
  next();
}

// ==================== 用户注册 & 登录 ====================

// 注册
app.post('/api/auth/register', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !username.trim()) return res.status(400).json({ error: '请输入用户名' });
  if (username.trim().length < 2 || username.trim().length > 20) return res.status(400).json({ error: '用户名需 2-20 个字符' });
  if (!password || password.length < 6) return res.status(400).json({ error: '密码至少 6 位' });

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username.trim());
  if (existing) return res.status(400).json({ error: '用户名已被注册' });

  const hash = await bcrypt.hash(password, 10);
  db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username.trim(), hash);
  res.json({ ok: true });
});

// 登录
app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

  const key = loginKey(req, username);
  if (isLoginLocked(key)) {
    return res.status(429).json({ error: '尝试次数过多，请 15 分钟后再试' });
  }

  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user) {
    recordLoginFailure(key);
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) {
    recordLoginFailure(key);
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  clearLoginFailures(key);

  const token = crypto.randomBytes(32).toString('hex');
  saveSession(token, { username: user.username, role: 'user', userId: user.id, expires: Date.now() + 8 * 3600 * 1000 });
  res.json({ token, username: user.username });
});

// 退出登录
app.post('/api/auth/logout', userMiddleware, (req, res) => {
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (m) deleteSession(m[1].trim());
  res.json({ ok: true });
});

// ==================== 用户端 API ====================

// 获取分类（嵌套结构：一级分类含 children）
app.get('/api/categories', (req, res) => {
  const parents = db.prepare('SELECT * FROM categories WHERE parent_id IS NULL ORDER BY id').all();
  const children = db.prepare('SELECT * FROM categories WHERE parent_id IS NOT NULL ORDER BY id').all();

  const result = parents.map(p => ({
    ...p,
    children: children.filter(c => c.parent_id === p.id),
  }));
  res.json(result);
});

// 获取商品（支持 ?q= 搜索、?categoryId= 分类筛选、?sort= 排序、?page= 分页）
// 无 page 参数 → 返回数组（兼容旧调用）；带 page → 返回 { items, total, page, pageSize, hasMore }
app.get('/api/products', (req, res) => {
  const q = req.query.q || '';
  const categoryId = parseInt(req.query.categoryId) || 0;
  const sort = req.query.sort || '';

  // 用户端仅展示上架商品
  let where = ' WHERE is_active = 1';
  const params = [];

  // 分类筛选（含子分类）
  if (categoryId) {
    const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(categoryId);
    if (!cat) return res.json([]);

    if (cat.parent_id === null) {
      // 一级分类 → 含所有子分类
      const ids = db.prepare('SELECT id FROM categories WHERE parent_id = ?').all(categoryId)
        .map(c => c.id);
      ids.push(categoryId);
      where += ` AND category_id IN (${ids.map(() => '?').join(',')})`;
      params.push(...ids);
    } else {
      // 二级分类 → 精确匹配
      where += ' AND category_id = ?';
      params.push(categoryId);
    }
  }

  // 搜索（转义 LIKE 通配符）
  if (q) {
    const escaped = q.replace(/[\\%_]/g, ch => '\\' + ch);
    where += " AND name LIKE ? ESCAPE '\\'";
    params.push(`%${escaped}%`);
  }

  // 服务端排序（分页后必须由服务端保证全局顺序）
  const orderBy = {
    'price-asc':  ' ORDER BY price ASC, id ASC',
    'price-desc': ' ORDER BY price DESC, id ASC',
    'name-asc':   ' ORDER BY name COLLATE NOCASE ASC, id ASC',
    'name-desc':  ' ORDER BY name COLLATE NOCASE DESC, id ASC',
    'new':        ' ORDER BY created_at DESC, id DESC',
  }[sort] || ' ORDER BY id ASC';

  // 兼容模式：无 page 参数 → 返回数组
  const page = parseInt(req.query.page);
  if (!(page >= 1)) {
    const products = db.prepare('SELECT * FROM products' + where + orderBy).all(...params);
    return res.json(products);
  }

  // 分页模式
  const pageSize = Math.min(Math.max(parseInt(req.query.pageSize) || 12, 1), 50);
  const total = db.prepare('SELECT COUNT(*) AS cnt FROM products' + where).get(...params).cnt;
  const items = db.prepare('SELECT * FROM products' + where + orderBy + ' LIMIT ? OFFSET ?')
    .all(...params, pageSize, (page - 1) * pageSize);
  res.json({ items, total, page, pageSize, hasMore: page * pageSize < total });
});

// 获取单个商品（用户端仅返回上架商品）
app.get('/api/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ? AND is_active = 1').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在或已下架' });
  res.json(product);
});

// ==================== 购物车 API ====================

// 获取购物车（登录用户按 user_id，匿名访客按 guest_id cookie 隔离）
app.get('/api/cart', (req, res) => {
  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
  const { sql, params } = cartOwnerWhere(req, res);
  const sqlText = `SELECT c.id, c.product_id, c.qty, p.name, p.price, p.image FROM cart c JOIN products p ON p.id = c.product_id WHERE ${sql}`;
  const items = db.prepare(sqlText).all(...params);
  res.json(items);
});

// 加入购物车
app.post('/api/cart', (req, res) => {
  const { product_id } = req.body;
  if (!product_id) return res.status(400).json({ error: '缺少 product_id' });

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
  if (!product) return res.status(404).json({ error: '商品不存在' });
  if (product.is_active !== 1) return res.status(400).json({ error: '商品已下架，无法加入购物车' });
  if (product.stock === 0) return res.status(400).json({ error: '商品已售罄，无法加入购物车' });

  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }

  const { sql, params } = cartOwnerWhere(req, res);

  // 原子写入：INSERT OR IGNORE 防并发竞态（唯一约束冲突时忽略），
  // changes=0 说明已存在 → 数量 +1（封顶 MAX_CART_QTY）
  const col = sql === 'user_id = ?' ? 'user_id' : 'guest_id';
  const result = db.prepare(`INSERT OR IGNORE INTO cart (${col}, product_id, qty) VALUES (?, ?, 1)`).run(...params, product_id);
  if (result.changes === 0) {
    db.prepare(`UPDATE cart SET qty = MIN(qty + 1, ?) WHERE product_id = ? AND ${sql}`).run(MAX_CART_QTY, product_id, ...params);
  }
  res.json({ ok: true });
});

// 修改数量（只允许操作当前归属的购物车项）
app.patch('/api/cart/:id', (req, res) => {
  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }

  const { sql, params } = cartOwnerWhere(req, res);
  const item = db.prepare(`SELECT id FROM cart WHERE id = ? AND ${sql}`).get(req.params.id, ...params);
  if (!item) return res.status(404).json({ error: '购物车项不存在' });

  const rawQty = req.body.qty;
  if (rawQty === undefined || rawQty === null || rawQty === '') {
    return res.status(400).json({ error: '缺少数量' });
  }
  const qty = Number(rawQty);
  if (!Number.isInteger(qty)) {
    return res.status(400).json({ error: '数量必须是整数' });
  }
  if (qty < 1) {
    // 数量 ≤ 0 → 移除该购物车项
    db.prepare(`DELETE FROM cart WHERE id = ? AND ${sql}`).run(req.params.id, ...params);
    return res.json({ ok: true, removed: true });
  }
  if (qty > MAX_CART_QTY) {
    return res.status(400).json({ error: `单件商品最多购买 ${MAX_CART_QTY} 件` });
  }
  db.prepare(`UPDATE cart SET qty = ? WHERE id = ? AND ${sql}`).run(qty, req.params.id, ...params);
  res.json({ ok: true });
});

// 移除单项（只允许操作当前归属的购物车项）
app.delete('/api/cart/:id', (req, res) => {
  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }

  const { sql, params } = cartOwnerWhere(req, res);
  const result = db.prepare(`DELETE FROM cart WHERE id = ? AND ${sql}`).run(req.params.id, ...params);
  if (result.changes === 0) return res.status(404).json({ error: '购物车项不存在' });
  res.json({ ok: true });
});

// 清空当前归属的购物车
app.delete('/api/cart', (req, res) => {
  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }

  const { sql, params } = cartOwnerWhere(req, res);
  db.prepare(`DELETE FROM cart WHERE ${sql}`).run(...params);
  res.json({ ok: true });
});

// ==================== 用户身份 API ====================

// 获取当前用户角色（前台调用，检测登录状态）
app.get('/api/user/profile', (req, res) => {
  const session = parseToken(req);
  if (invalidToken(req, session)) {
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
  if (!session) {
    return res.json({ success: true, data: { role: 'user' } });
  }
  if (session.role === 'admin') {
    return res.json({ success: true, data: { role: 'admin', username: session.username } });
  }
  res.json({ success: true, data: { role: 'user', username: session.username } });
});

// ===== 管理员密码升级：明文 → bcrypt（旧库一次性迁移） =====
const adminRows = db.prepare('SELECT id, username, password FROM admins').all();
for (const a of adminRows) {
  if (!a.password.startsWith('$2')) {
    db.prepare('UPDATE admins SET password = ? WHERE id = ?').run(bcrypt.hashSync(a.password, 10), a.id);
    console.log(`✓ 管理员 ${a.username} 的密码已升级为 bcrypt 哈希`);
  }
}

// ==================== 管理员 API ====================

// 登录
app.post('/api/admin/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

  const key = loginKey(req, username);
  if (isLoginLocked(key)) {
    return res.status(429).json({ error: '尝试次数过多，请 15 分钟后再试' });
  }

  const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
  if (!admin) {
    recordLoginFailure(key);
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  const ok = await bcrypt.compare(password, admin.password);
  if (!ok) {
    recordLoginFailure(key);
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  clearLoginFailures(key);

  const token = crypto.randomBytes(32).toString('hex');
  saveSession(token, { username: admin.username, role: 'admin', expires: Date.now() + 8 * 3600 * 1000 });
  res.json({ token, username: admin.username });
});

// 退出登录
app.post('/api/admin/logout', authMiddleware, (req, res) => {
  const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
  if (m) deleteSession(m[1].trim());
  res.json({ ok: true });
});

// ------------------ 分类管理 ------------------

// 获取全部分类
app.get('/api/admin/categories', authMiddleware, (req, res) => {
  const categories = db.prepare('SELECT * FROM categories ORDER BY id').all();
  res.json(categories);
});

// 新增分类
app.post('/api/admin/categories', authMiddleware, (req, res) => {
  const { name, parent_id, sort } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '分类名称不能为空' });
  if (name.trim().length > 20) return res.status(400).json({ error: '分类名称最多20个字符' });

  const pid = parent_id ? Number(parent_id) : null;
  if (pid) {
    const parent = db.prepare('SELECT * FROM categories WHERE id = ?').get(pid);
    if (!parent) return res.status(400).json({ error: '父级分类不存在' });
    if (parent.parent_id !== null) return res.status(400).json({ error: '只能选择一级分类作为父级' });
  }

  const sortVal = sort !== undefined ? Number(sort) : 0;
  const result = db.prepare('INSERT INTO categories (name, parent_id, sort) VALUES (?, ?, ?)')
    .run(name.trim(), pid, sortVal);
  res.json({ ok: true, id: result.lastInsertRowid });
});

// 更新分类
app.put('/api/admin/categories/:id', authMiddleware, (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!cat) return res.status(404).json({ error: '分类不存在' });

  const { name, parent_id, sort } = req.body;
  if (!name || !name.trim()) return res.status(400).json({ error: '分类名称不能为空' });
  if (name.trim().length > 20) return res.status(400).json({ error: '分类名称最多20个字符' });

  // 不允许将自己设为父级
  const pid = parent_id ? Number(parent_id) : null;
  if (pid === cat.id) return res.status(400).json({ error: '不能将自己设为父级分类' });

  if (pid) {
    const parent = db.prepare('SELECT * FROM categories WHERE id = ?').get(pid);
    if (!parent) return res.status(400).json({ error: '父级分类不存在' });
    if (parent.parent_id !== null) return res.status(400).json({ error: '只能选择一级分类作为父级' });
    // 防止循环引用：不能把一级分类挂到自己的二级分类下
    if (cat.parent_id === null) {
      const children = db.prepare('SELECT id FROM categories WHERE parent_id = ?').all(cat.id);
      if (children.some(c => c.id === pid)) {
        return res.status(400).json({ error: '不能将父级分类设为它的子分类' });
      }
    }
  }

  const sortVal = sort !== undefined ? Number(sort) : cat.sort;
  db.prepare('UPDATE categories SET name = ?, parent_id = ?, sort = ? WHERE id = ?')
    .run(name.trim(), pid, sortVal, req.params.id);
  res.json({ ok: true });
});

// 删除分类
app.delete('/api/admin/categories/:id', authMiddleware, (req, res) => {
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(req.params.id);
  if (!cat) return res.status(404).json({ error: '分类不存在' });

  // 检查是否有关联商品
  const productCount = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE category_id = ?').get(req.params.id);
  if (productCount.cnt > 0) {
    return res.status(400).json({ error: `该分类下有 ${productCount.cnt} 件商品，请先移除或转移商品后再删除` });
  }

  // 检查是否有子分类
  const childCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories WHERE parent_id = ?').get(req.params.id);
  if (childCount.cnt > 0) {
    return res.status(400).json({ error: `该分类下有 ${childCount.cnt} 个子分类，请先删除子分类` });
  }

  db.prepare('DELETE FROM categories WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// ------------------ 商品管理 ------------------

// 获取全部商品
app.get('/api/admin/products', authMiddleware, (req, res) => {
  const products = db.prepare('SELECT * FROM products ORDER BY id').all();
  res.json(products);
});

// 获取单个商品（管理端专用，含下架商品）
app.get('/api/admin/products/:id', authMiddleware, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在' });
  res.json(product);
});

// 新增商品（支持主图 imageFile + 附加图 imageFiles 多文件上传）
app.post('/api/admin/products', authMiddleware, upload.fields([
  { name: 'imageFile', maxCount: 1 },
  { name: 'imageFiles', maxCount: 5 },
]), async (req, res) => {
  const { name, price } = req.body;
  if (!name || !String(name).trim()) return res.status(400).json({ error: '商品名不能为空' });

  const priceNum = Number(price);
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    return res.status(400).json({ error: '价格无效' });
  }

  const originalPrice = req.body.original_price !== undefined && req.body.original_price !== ''
    ? Number(req.body.original_price) : null;
  if (originalPrice !== null && (!Number.isFinite(originalPrice) || originalPrice < 0)) {
    return res.status(400).json({ error: '划线价无效' });
  }

  const stock = req.body.stock !== undefined && req.body.stock !== ''
    ? Number(req.body.stock) : null;
  if (stock !== null && (!Number.isInteger(stock) || stock < 0)) {
    return res.status(400).json({ error: '库存必须是非负整数' });
  }

  const isActive = req.body.is_active === undefined || req.body.is_active === '1' || req.body.is_active === 1 ? 1 : 0;

  // 缩放上传的图片；文件不是有效图片时删除并拒绝
  const files = [req.files?.imageFile?.[0], ...(req.files?.imageFiles || [])].filter(Boolean);
  try {
    for (const f of files) await resizeProductImage(f.path);
  } catch (err) {
    for (const f of files) fs.unlink(f.path, () => {});
    return res.status(400).json({ error: '图片处理失败：文件不是有效的图片' });
  }

  const main = req.files?.imageFile?.[0];
  const image = main ? `/uploads/${main.filename}` : (req.body.image || '');
  const extras = (req.files?.imageFiles || []).map(f => `/uploads/${f.filename}`);
  const cid = req.body.category_id ? Number(req.body.category_id) : null;
  const result = db.prepare(`
    INSERT INTO products (name, price, image, tag, specs, category_id, original_price, description, stock, images, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    String(name).trim(), priceNum, image, req.body.tag || '', req.body.specs || '', cid,
    originalPrice, req.body.description || '', stock, JSON.stringify(extras), isActive
  );
  res.json({ ok: true, id: result.lastInsertRowid });
});

// 更新商品（支持主图 imageFile + 附加图 imageFiles；images 字段传保留的附加图 JSON 列表）
app.put('/api/admin/products/:id', authMiddleware, upload.fields([
  { name: 'imageFile', maxCount: 1 },
  { name: 'imageFiles', maxCount: 5 },
]), async (req, res) => {
  const { name, price, tag, specs, category_id, description } = req.body;
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在' });

  // 价格校验（仅当提交了价格时）
  let priceNum = product.price;
  if (price !== undefined && price !== '') {
    priceNum = Number(price);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      return res.status(400).json({ error: '价格无效' });
    }
  }

  // 划线价：字段缺失 → 不修改；空串 → 置 null（清空）
  let originalPrice = product.original_price;
  if (req.body.original_price !== undefined) {
    if (req.body.original_price === '' || req.body.original_price === null) {
      originalPrice = null;
    } else {
      originalPrice = Number(req.body.original_price);
      if (!Number.isFinite(originalPrice) || originalPrice < 0) {
        return res.status(400).json({ error: '划线价无效' });
      }
    }
  }

  // 库存：字段缺失 → 不修改；空串 → 置 null（不显示库存）；0 → 售罄
  let stock = product.stock;
  if (req.body.stock !== undefined) {
    if (req.body.stock === '' || req.body.stock === null) {
      stock = null;
    } else {
      stock = Number(req.body.stock);
      if (!Number.isInteger(stock) || stock < 0) {
        return res.status(400).json({ error: '库存必须是非负整数' });
      }
    }
  }

  // 缩放上传的图片；文件不是有效图片时删除并拒绝
  const files = [req.files?.imageFile?.[0], ...(req.files?.imageFiles || [])].filter(Boolean);
  try {
    for (const f of files) await resizeProductImage(f.path);
  } catch (err) {
    for (const f of files) fs.unlink(f.path, () => {});
    return res.status(400).json({ error: '图片处理失败：文件不是有效的图片' });
  }

  // 新上传的主图优先，否则保留旧图；更换主图时清理旧主图文件
  const main = req.files?.imageFile?.[0];
  const image = main ? `/uploads/${main.filename}` : (req.body.image || product.image);
  if (main && product.image && image !== product.image) removeUpload(product.image);
  const cid = category_id !== undefined ? (category_id ? Number(category_id) : null) : product.category_id;

  // 附加图：请求未携带 images 字段时保留原列表（防止误删）；
  // 显式提交 images（含空数组）才按提交列表处理，并清理被移除的旧图文件
  const oldExtras = parseImages(product.images);
  const finalExtras = req.body.images === undefined
    ? oldExtras
    : [...parseImages(req.body.images), ...(req.files?.imageFiles || []).map(f => `/uploads/${f.filename}`)];
  for (const url of oldExtras) {
    if (!finalExtras.includes(url)) removeUpload(url);
  }

  const isActive = req.body.is_active === undefined
    ? product.is_active
    : (req.body.is_active === '1' || req.body.is_active === 1 ? 1 : 0);

  db.prepare(`
    UPDATE products SET name = ?, price = ?, image = ?, tag = ?, specs = ?, category_id = ?,
      original_price = ?, description = ?, stock = ?, images = ?, is_active = ?
    WHERE id = ?
  `).run(
    (name !== undefined && String(name).trim() !== '') ? String(name).trim() : product.name,
    priceNum,
    image,
    tag !== undefined ? tag : product.tag,
    specs !== undefined ? specs : product.specs,
    cid,
    originalPrice,
    description !== undefined ? description : product.description,
    stock,
    JSON.stringify(finalExtras),
    isActive,
    req.params.id
  );
  res.json({ ok: true });
});

// ===== 后台统计 =====
app.get('/api/admin/stats', authMiddleware, (req, res) => {
  const productCount  = db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt;
  const activeCount   = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE is_active = 1').get().cnt;
  const soldOutCount  = db.prepare('SELECT COUNT(*) AS cnt FROM products WHERE stock = 0').get().cnt;
  const categoryCount = db.prepare('SELECT COUNT(*) AS cnt FROM categories').get().cnt;

  // 上传图片总占用空间
  let imageBytes = 0;
  try {
    for (const f of fs.readdirSync(UPLOADS_DIR)) {
      const st = fs.statSync(path.join(UPLOADS_DIR, f));
      if (st.isFile()) imageBytes += st.size;
    }
  } catch { /* 目录不存在时忽略 */ }

  res.json({ productCount, activeCount, soldOutCount, categoryCount, imageBytes });
});

// ===== 批量操作 =====
// 批量上架/下架（PATCH，避免与 PUT /:id 冲突）
app.patch('/api/admin/products/batch', authMiddleware, (req, res) => {
  const { ids, is_active } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: '请选择商品' });
  const clean = [...new Set(ids.map(Number))].filter(Number.isInteger);
  if (clean.length === 0) return res.status(400).json({ error: '商品 ID 无效' });

  const value = is_active ? 1 : 0;
  db.prepare(`UPDATE products SET is_active = ? WHERE id IN (${clean.map(() => '?').join(',')})`)
    .run(value, ...clean);
  res.json({ ok: true, updated: clean.length });
});

// 批量删除（含图片文件清理）
app.delete('/api/admin/products/batch', authMiddleware, (req, res) => {
  const { ids } = req.body;
  if (!Array.isArray(ids) || ids.length === 0) return res.status(400).json({ error: '请选择商品' });
  const clean = [...new Set(ids.map(Number))].filter(Number.isInteger);

  let deleted = 0;
  for (const id of clean) {
    if (deleteProductById(id)) deleted++;
  }
  res.json({ ok: true, deleted });
});

// ===== 孤儿图片清理 =====
// 扫描 uploads 目录中未被任何商品引用的图片
function scanOrphanUploads() {
  const referenced = new Set();
  for (const p of db.prepare('SELECT image, images FROM products').all()) {
    if (p.image) referenced.add(p.image);
    for (const u of parseImages(p.images)) referenced.add(u);
  }
  const orphans = [];
  for (const f of fs.readdirSync(UPLOADS_DIR)) {
    const st = fs.statSync(path.join(UPLOADS_DIR, f));
    if (!st.isFile()) continue;
    if (!referenced.has('/uploads/' + f)) orphans.push({ name: f, size: st.size });
  }
  return orphans;
}

app.get('/api/admin/uploads/orphans', authMiddleware, (req, res) => {
  const orphans = scanOrphanUploads();
  res.json({
    count: orphans.length,
    totalSize: orphans.reduce((s, o) => s + o.size, 0),
    files: orphans,
  });
});

app.delete('/api/admin/uploads/orphans', authMiddleware, (req, res) => {
  const orphans = scanOrphanUploads();
  let removed = 0;
  for (const o of orphans) {
    try {
      fs.unlinkSync(path.join(UPLOADS_DIR, o.name));
      removed++;
    } catch { /* 文件可能已被删除 */ }
  }
  res.json({ ok: true, removed });
});

// 删除单个商品（含主图与附加图文件清理），供单删/批删复用
function deleteProductById(id) {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  if (!product) return false;

  db.prepare('DELETE FROM cart WHERE product_id = ?').run(id);
  db.prepare('DELETE FROM products WHERE id = ?').run(id);

  // 清理主图与附加图文件（仅限 uploads 目录内的文件，path.basename 防路径穿越）
  removeUpload(product.image);
  for (const url of parseImages(product.images)) removeUpload(url);
  return true;
}

// 删除商品
app.delete('/api/admin/products/:id', authMiddleware, (req, res) => {
  if (!deleteProductById(Number(req.params.id))) {
    return res.status(404).json({ error: '商品不存在' });
  }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  loadSessions(); // 恢复持久化的登录会话
  console.log(`FCH Shop 已启动 → http://localhost:${PORT}`);
  console.log(`管理后台 → http://localhost:${PORT}/admin/`);
});
