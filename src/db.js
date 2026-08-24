const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');

const DB_PATH = path.join(__dirname, '..', 'data', 'fchshop.db');

// 确保 data 目录存在
const fs = require('fs');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// 启用 WAL 模式提升并发性能
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ===== 迁移辅助：仅当列缺失时执行 DDL（避免 try/catch 吞掉真实错误） =====
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  if (!cols.includes(column)) db.exec(ddl);
}

// ===== 迁移：为已有 categories 表添加 sort 列 =====
ensureColumn('categories', 'sort', 'ALTER TABLE categories ADD COLUMN sort INTEGER DEFAULT 0');

ensureColumn('products', 'specs', "ALTER TABLE products ADD COLUMN specs TEXT DEFAULT ''");

// ===== 迁移：商品展示增强字段 =====
// original_price 划线原价 / description 详情描述 / created_at 创建时间（最新上架排序）
// stock 库存（NULL=不显示，0=售罄，>0=有货）/ images 附加图 JSON 数组
// 注意：ALTER TABLE ADD COLUMN 不允许非恒定默认值，created_at 先用常量，再回填现有行
ensureColumn('products', 'original_price', 'ALTER TABLE products ADD COLUMN original_price REAL DEFAULT NULL');

ensureColumn('products', 'description', "ALTER TABLE products ADD COLUMN description TEXT DEFAULT ''");

ensureColumn('products', 'created_at', "ALTER TABLE products ADD COLUMN created_at TEXT DEFAULT ''");
if (db.prepare("SELECT COUNT(*) AS cnt FROM products WHERE created_at = ''").get().cnt > 0) {
  db.prepare("UPDATE products SET created_at = datetime('now','localtime') WHERE created_at = ''").run();
}

ensureColumn('products', 'stock', 'ALTER TABLE products ADD COLUMN stock INTEGER DEFAULT NULL');

ensureColumn('products', 'images', "ALTER TABLE products ADD COLUMN images TEXT DEFAULT '[]'");

// is_active：上架(1) / 下架(0)，下架商品前台不可见
ensureColumn('products', 'is_active', 'ALTER TABLE products ADD COLUMN is_active INTEGER DEFAULT 1');

// ===== 建表 =====
db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    name      TEXT    NOT NULL,
    parent_id INTEGER DEFAULT NULL,
    sort      INTEGER DEFAULT 0,
    FOREIGN KEY (parent_id) REFERENCES categories(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS products (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    name           TEXT    NOT NULL,
    price          REAL    NOT NULL,
    image          TEXT    NOT NULL,
    tag            TEXT    DEFAULT '',
    specs          TEXT    DEFAULT '',
    category_id    INTEGER DEFAULT NULL,
    original_price REAL    DEFAULT NULL,
    description    TEXT    DEFAULT '',
    created_at     TEXT    DEFAULT (datetime('now','localtime')),
    stock          INTEGER DEFAULT NULL,
    images         TEXT    DEFAULT '[]',
    is_active      INTEGER DEFAULT 1,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS cart (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    INTEGER DEFAULT NULL,
    guest_id   TEXT    DEFAULT NULL,
    product_id INTEGER NOT NULL,
    qty        INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS admins (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT    NOT NULL UNIQUE,
    password TEXT    NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    created_at    TEXT    NOT NULL DEFAULT (datetime('now','localtime'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token    TEXT PRIMARY KEY,
    username TEXT    NOT NULL,
    role     TEXT    NOT NULL,
    user_id  INTEGER DEFAULT NULL,
    expires  INTEGER NOT NULL
  );
`);

// ===== 迁移：cart 表升级为 user_id + guest_id 隔离购物车 =====
// 旧版本 cart 无 guest_id 列（旧匿名购物车为全站共享的 user_id IS NULL 记录）。
// 这类共享数据无法归属到具体访客，迁移时直接丢弃；登录用户的数据保留。
const cartCols = db.prepare("PRAGMA table_info('cart')").all().map(c => c.name);
if (!cartCols.includes('guest_id')) {
  const hasUser = cartCols.includes('user_id');
  const cols = hasUser ? 'id, user_id, product_id, qty' : 'id, product_id, qty';
  // 无 user_id 列的极旧版本：全部为匿名共享数据，无法归属，直接丢弃
  const where = hasUser ? ' WHERE user_id IS NOT NULL' : ' WHERE 1=0';
  db.exec(`
    CREATE TABLE cart_new (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id    INTEGER DEFAULT NULL,
      guest_id   TEXT    DEFAULT NULL,
      product_id INTEGER NOT NULL,
      qty        INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(user_id, product_id)
    );
    INSERT INTO cart_new (${cols}) SELECT ${cols} FROM cart${where};
    DROP TABLE cart;
    ALTER TABLE cart_new RENAME TO cart;
  `);
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_cart_guest ON cart(guest_id, product_id) WHERE guest_id IS NOT NULL');
  console.log('✓ cart 表已升级为 user_id + guest_id 隔离购物车');
}
// 匿名（guest）购物车：每个 guest_id 内同一商品唯一
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_cart_guest ON cart(guest_id, product_id) WHERE guest_id IS NOT NULL');

// ===== 初始化管理员（仅首次，密码用 bcrypt 哈希存储） =====
const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get();
if (adminCount.cnt === 0) {
  db.prepare('INSERT INTO admins (username, password) VALUES (?, ?)')
    .run('admin', bcrypt.hashSync('admin123', 10));
}

module.exports = db;
