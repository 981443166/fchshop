# FCH Shop

一个轻量级在线商城，Node.js + SQLite 全栈应用。用户端浏览商品、分类筛选、注册登录、加入购物车，后台管理商品与分类。

## 技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js + Express |
| 数据库 | SQLite（better-sqlite3，WAL 模式） |
| 图片处理 | Sharp（上传自动缩放） |
| 密码哈希 | bcryptjs |
| 前端样式 | SCSS（Sass 编译） |
| 前端脚本 | 原生 JavaScript，零框架 |
| 进程管理 | PM2（生产环境推荐） |

## 项目结构

```
fchshop/
├── src/
│   ├── index.js          # 入口
│   ├── server.js         # Express 路由 + API
│   └── db.js             # SQLite 初始化 + 建表
├── public/
│   ├── index.html        # 用户端首页
│   ├── js/app.js         # 用户端逻辑
│   ├── admin/
│   │   ├── index.html    # 管理后台
│   │   └── js/admin.js   # 管理后台逻辑
│   ├── css/              # 编译后的 CSS
│   └── uploads/          # 上传的商品图片
├── scss/                 # SCSS 源文件
│   ├── style.scss
│   └── admin.scss
├── data/
│   └── fchshop.db        # SQLite 数据库文件
└── package.json
```

## 快速开始

```bash
# 安装依赖
npm install

# 编译 SCSS（生产环境）
npm run build

# 启动
npm start

# 开发模式（文件变更自动重启）
npm run dev

# 开发 SCSS（实时编译 + 监听）
npm run sass
```

启动后访问：
- 用户端：`http://localhost:3000`
- 管理后台：`http://localhost:3000/admin/`

## 管理后台

默认管理员账号（密码以 bcrypt 哈希存储）：

| 用户名 | 密码 |
|---|---|
| `admin` | `admin123` |

> ⚠️ 请务必在首次部署后登录后台修改默认密码。

功能：
- 商品增删改查，支持图片上传（自动缩放至 500×500，非图片文件会被拒绝）
- 分类管理，支持二级分类（父级/子级）
- 搜索、排序、筛选

## 购物车说明

- **登录用户**：购物车按用户隔离（`user_id`），不同账号互不可见
- **匿名访客**：浏览器下发 `guest_id` cookie（HttpOnly，30 天），每个访客拥有独立购物车，不再全站共享
- 登录后匿名购物车不会自动合并进用户购物车

## API 概览

### 用户认证

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/auth/register` | 注册（用户名 2-20 字符，密码 ≥6 位） |
| POST | `/api/auth/login` | 登录，返回 Bearer Token（8 小时有效） |
| POST | `/api/auth/logout` | 退出登录（需登录） |
| GET | `/api/user/profile` | 当前用户角色/登录态（需登录） |

### 用户端

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/categories` | 获取分类（嵌套结构） |
| GET | `/api/products?q=&categoryId=` | 商品列表（搜索 + 分类筛选） |
| GET | `/api/products/:id` | 商品详情 |
| GET | `/api/cart` | 购物车列表（登录用户/匿名访客各自独立） |
| POST | `/api/cart` | 加入购物车 |
| PATCH | `/api/cart/:id` | 修改数量（仅限自己的购物车项） |
| DELETE | `/api/cart/:id` | 移除单项（仅限自己的购物车项） |
| DELETE | `/api/cart` | 清空自己的购物车 |

### 管理端（需 Bearer Token）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/admin/login` | 登录（bcrypt 校验密码） |
| POST | `/api/admin/logout` | 退出 |
| GET/POST | `/api/admin/products` | 商品列表 / 新增 |
| PUT | `/api/admin/products/:id` | 更新商品 |
| DELETE | `/api/admin/products/:id` | 删除商品（同时清理上传的图片文件） |
| GET/POST | `/api/admin/categories` | 分类列表 / 新增 |
| PUT | `/api/admin/categories/:id` | 更新分类 |
| DELETE | `/api/admin/categories/:id` | 删除分类 |

## 部署

### 宝塔面板

1. 安装 Node.js 版本管理器，选择 v18/v20 LTS
2. 上传代码至 `/www/wwwroot/站点目录/`
3. `npm install && npm run build`
4. 添加 Node 项目：启动文件 `src/index.js`，端口 `3000`
5. 站点设置中配置反向代理到 `http://127.0.0.1:3000`

### 命令行 / PM2

```bash
npm install -g pm2
npm run build
pm2 start src/index.js --name fchshop
pm2 save
pm2 startup
```

### Nginx 反代示例

```nginx
server {
    listen 80;
    server_name your-domain.com;
    client_max_body_size 10M;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

## 更新部署

```bash
cd /www/wwwroot/站点目录
git pull
npm run build        # 仅修改样式时需要
# 宝塔/PM2 重启项目
```

## 注意事项

- 数据库文件 `data/fchshop.db` 和上传图片 `public/uploads/` 需备份
- 部署后确保 `data/` 和 `public/uploads/` 有写权限
- 管理员密码首次部署后请立即修改（bcrypt 哈希存储，旧版本明文密码会在启动时自动升级）
- 旧版本数据库启动时会自动执行迁移（购物车表升级为 `user_id + guest_id` 隔离结构），登录用户的购物车数据保留，旧的共享匿名购物车数据会被清理
- 上传仅接受真实图片（按扩展名白名单过滤 + Sharp 内容校验），非图片文件会被拒绝
