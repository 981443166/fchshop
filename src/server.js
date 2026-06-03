const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const db = require('./db');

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

async function resizeProductImage(filePath) {
  try {
    const resizedPath = filePath + '.tmp';
    await sharp(filePath)
      .resize(PRODUCT_IMG_SIZE, PRODUCT_IMG_SIZE, { fit: 'contain', background: { r: 255, g: 255, b: 255 } })
      .jpeg({ quality: 85 })
      .toFile(resizedPath);
    fs.renameSync(resizedPath, filePath);
  } catch (err) {
    console.error('图片缩放失败:', err.message);
    // 缩放失败不阻断流程，保留原图
  }
}

// ===== 简易 Token 管理 =====
const tokens = new Map(); // token → { username, expires }

function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token || !tokens.has(token)) {
    return res.status(401).json({ error: '未登录或登录已过期' });
  }
  const session = tokens.get(token);
  if (Date.now() > session.expires) {
    tokens.delete(token);
    return res.status(401).json({ error: '登录已过期，请重新登录' });
  }
  req.admin = session;
  next();
}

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

// 获取全部商品（支持 ?q=xxx 搜索 和 ?categoryId=xxx 分类筛选）
app.get('/api/products', (req, res) => {
  const q = req.query.q || '';
  const categoryId = parseInt(req.query.categoryId) || 0;

  let sql = 'SELECT * FROM products WHERE 1=1';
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
      sql += ` AND category_id IN (${ids.map(() => '?').join(',')})`;
      params.push(...ids);
    } else {
      // 二级分类 → 精确匹配
      sql += ' AND category_id = ?';
      params.push(categoryId);
    }
  }

  // 搜索
  if (q) {
    sql += ' AND name LIKE ?';
    params.push(`%${q}%`);
  }

  sql += ' ORDER BY id';
  const products = db.prepare(sql).all(...params);
  res.json(products);
});

// 获取单个商品
app.get('/api/products/:id', (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在' });
  res.json(product);
});

// ==================== 购物车 API ====================

// 获取购物车
app.get('/api/cart', (req, res) => {
  const items = db.prepare(`
    SELECT c.id, c.product_id, c.qty, p.name, p.price, p.image
    FROM cart c JOIN products p ON p.id = c.product_id
  `).all();
  res.json(items);
});

// 加入购物车
app.post('/api/cart', (req, res) => {
  const { product_id } = req.body;
  if (!product_id) return res.status(400).json({ error: '缺少 product_id' });

  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(product_id);
  if (!product) return res.status(404).json({ error: '商品不存在' });

  const existing = db.prepare('SELECT * FROM cart WHERE product_id = ?').get(product_id);
  if (existing) {
    db.prepare('UPDATE cart SET qty = qty + 1 WHERE product_id = ?').run(product_id);
  } else {
    db.prepare('INSERT INTO cart (product_id, qty) VALUES (?, 1)').run(product_id);
  }
  res.json({ ok: true });
});

// 修改数量
app.patch('/api/cart/:id', (req, res) => {
  const { qty } = req.body;
  if (qty < 1) {
    db.prepare('DELETE FROM cart WHERE id = ?').run(req.params.id);
    return res.json({ ok: true, removed: true });
  }
  db.prepare('UPDATE cart SET qty = ? WHERE id = ?').run(qty, req.params.id);
  res.json({ ok: true });
});

// 移除单项
app.delete('/api/cart/:id', (req, res) => {
  db.prepare('DELETE FROM cart WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

// 清空购物车
app.delete('/api/cart', (req, res) => {
  db.prepare('DELETE FROM cart').run();
  res.json({ ok: true });
});

// ==================== 用户身份 API ====================

// 获取当前用户角色（前台调用，检测是否为管理员）
app.get('/api/user/profile', (req, res) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token || !tokens.has(token)) {
    // 未登录 → 普通用户
    return res.json({ success: true, data: { role: 'user' } });
  }
  const session = tokens.get(token);
  if (Date.now() > session.expires) {
    tokens.delete(token);
    return res.json({ success: true, data: { role: 'user' } });
  }
  res.json({ success: true, data: { role: 'admin', username: session.username } });
});

// ==================== 管理员 API ====================

// 登录
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });

  const admin = db.prepare('SELECT * FROM admins WHERE username = ? AND password = ?')
    .get(username, password);
  if (!admin) return res.status(401).json({ error: '用户名或密码错误' });

  const token = crypto.randomBytes(32).toString('hex');
  tokens.set(token, { username: admin.username, expires: Date.now() + 8 * 3600 * 1000 });
  res.json({ token, username: admin.username });
});

// 退出登录
app.post('/api/admin/logout', authMiddleware, (req, res) => {
  const token = req.headers.authorization.replace('Bearer ', '');
  tokens.delete(token);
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

// 新增商品（支持图片上传）
app.post('/api/admin/products', authMiddleware, upload.single('imageFile'), async (req, res) => {
  const { name, price, tag, specs, category_id } = req.body;
  if (!name || !price) return res.status(400).json({ error: '商品名和价格不能为空' });

  // 缩放上传的图片
  if (req.file) await resizeProductImage(req.file.path);

  const image = req.file ? `/uploads/${req.file.filename}` : (req.body.image || '');
  const cid = category_id ? Number(category_id) : null;
  const result = db.prepare('INSERT INTO products (name, price, image, tag, specs, category_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(name, Number(price), image, tag || '', specs || '', cid);
  res.json({ ok: true, id: result.lastInsertRowid });
});

// 更新商品（支持图片上传）
app.put('/api/admin/products/:id', authMiddleware, upload.single('imageFile'), async (req, res) => {
  const { name, price, tag, specs, category_id } = req.body;
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在' });

  // 缩放上传的图片
  if (req.file) await resizeProductImage(req.file.path);

  // 新上传的图片优先，否则保留旧图
  const image = req.file ? `/uploads/${req.file.filename}` : (req.body.image || product.image);
  const cid = category_id !== undefined ? (category_id ? Number(category_id) : null) : product.category_id;

  db.prepare('UPDATE products SET name = ?, price = ?, image = ?, tag = ?, specs = ?, category_id = ? WHERE id = ?')
    .run(
      name || product.name,
      price !== undefined ? Number(price) : product.price,
      image,
      tag !== undefined ? tag : product.tag,
      specs !== undefined ? specs : product.specs,
      cid,
      req.params.id
    );
  res.json({ ok: true });
});

// 删除商品
app.delete('/api/admin/products/:id', authMiddleware, (req, res) => {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(req.params.id);
  if (!product) return res.status(404).json({ error: '商品不存在' });

  db.prepare('DELETE FROM cart WHERE product_id = ?').run(req.params.id);
  db.prepare('DELETE FROM products WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`FCH Shop 已启动 → http://localhost:${PORT}`);
  console.log(`管理后台 → http://localhost:${PORT}/admin/`);
});
