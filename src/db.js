const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, '..', 'data', 'fchshop.db');

// 确保 data 目录存在
const fs = require('fs');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// 启用 WAL 模式提升并发性能
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ===== 迁移：为已有 categories 表添加 sort 列 =====
try {
  db.exec('ALTER TABLE categories ADD COLUMN sort INTEGER DEFAULT 0');
} catch {
  // 列已存在，忽略
}

try {
  db.exec('ALTER TABLE products ADD COLUMN specs TEXT DEFAULT \'\'');
} catch {
  // 列已存在，忽略
}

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
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT    NOT NULL,
    price       REAL    NOT NULL,
    image       TEXT    NOT NULL,
    tag         TEXT    DEFAULT '',
    specs       TEXT    DEFAULT '',
    category_id INTEGER DEFAULT NULL,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS cart (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL UNIQUE,
    qty        INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS admins (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT    NOT NULL UNIQUE,
    password TEXT    NOT NULL
  );
`);

// ===== 初始化管理员（仅首次） =====
const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get();
if (adminCount.cnt === 0) {
  db.prepare('INSERT INTO admins (username, password) VALUES (?, ?)').run('admin', 'admin123');
}

module.exports = db;
