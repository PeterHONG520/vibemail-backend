# VibeMail

**简体中文** · [English](README.en.md)

VibeMail 把 Gmail 邮件同步到 Supabase PostgreSQL。Glass 是浏览器里的邮箱界面，和 TypeScript 后端共用一个 Vercel 项目。登录后可以阅读会话、搜索已同步邮件、标记已读和星标、保存草稿、发送或回复带附件的邮件。

**从这里开始**　已启动开发服务时，打开 [本地邮箱](http://localhost:3000/glass/)。根路径用于独立的登录和 Postman 换票流程，日常使用请从 `/glass/` 登录。

## 1. 准备项目

首次下载包含前后端的开发分支。已有工作树可直接在包含 package.json 的目录操作。

```bash
git clone --branch feat/glass-api https://github.com/PeterHONG520/vibemail-backend.git
cd vibemail-backend
npm ci
cp -n .env.example .env
```

项目使用 npm、TypeScript strict、Jest 和 Vercel CLI。契约以 Node.js 20 为兼容基线，本次本地验证使用 Node.js 26.5.1 和 npm 11.17.0。部署前另行确认 Vercel 运行时。若 `npm ci` 报锁文件缺少 `@vercel/vc-native-linux-arm64`，可在本地用 `npm install` 安装，检查锁文件差异后再决定是否提交。无需分别启动前端和后端。

## 2. 准备隔离的开发数据库

使用本地 Supabase 项目。先核对服务地址，已有共享开发库不要重置。仅有 PostgreSQL 时还需启动网关、REST API 和 Realtime。

| 服务 | 本地地址 | 用途 |
| --- | --- | --- |
| Supabase API | `http://127.0.0.1:54321` | 后端 Supabase JS 客户端 |
| PostgreSQL | `127.0.0.1:54322` | 迁移和 SQL 检查 |
| Studio | `http://127.0.0.1:54323` | 查看表和同步状态 |

仅对**全新本地库**执行以下命令。需要 psql 和本地数据库凭证。已有库按迁移记录补齐缺失文件，避免重复执行历史迁移。

```bash
for file in migrations/[0-9]*.sql; do
  psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -f "$file" || break
done
```

迁移按文件名前缀依次创建基础表、后端 RPC、同步 RPC、Realtime 发布及应用草稿表。不要用指向已关联云库的 `npm run db:push` 做本地初始化。

## 3. 填写 .env

只在本机填写真实值。不要将 .env、Google 客户端密钥文件、JWT 或 service role 密钥放入 Git、截图或聊天。Vercel 的 Production 环境单独配置。

| 变量 | 如何填写 |
| --- | --- |
| `FRONTEND_URL` | `http://localhost:3000`，不含路径 |
| `GOOGLE_REDIRECT_URI` | `http://localhost:3000/api/v1/auth/google/callback` |
| `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET` | 同一个 Google Web OAuth 客户端的凭据 |
| `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY` | 上表中的本地 API 地址和同一开发实例的服务端密钥 |
| `GOOGLE_PUBSUB_TOPIC` | `projects/实际项目ID/topics/实际主题名`，与 OAuth 客户端属于同一 Google Cloud 项目 |
| `GOOGLE_PUBSUB_SUBSCRIPTION` | 完整订阅名，格式为 `projects/项目ID/subscriptions/订阅名` |
| `GOOGLE_PUBSUB_AUDIENCE`、`GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL` | 与推送订阅的 OIDC audience、签发身份完全一致 |
| `JWT_SECRET`、`CRON_SECRET` | 分别生成独立随机值，每个至少 32 字节 |
| `TOKEN_ENCRYPTION_KEY`、`TOKEN_ENCRYPTION_KEY_VERSION` | 32 字节随机值的 Base64 编码，起始版本为 1 |

在可信的本机终端分别运行 `openssl rand -hex 32` 两次生成 JWT 和 Cron 密钥，用 `openssl rand -base64 32` 生成加密密钥。保存后保持稳定。更换 JWT 密钥会使旧会话和附件引用失效，更换加密密钥会影响已存 Google 令牌的解密。

### Google 配置

1. 启用 Gmail API 和 Pub/Sub API。创建 Web OAuth 客户端，在「已获授权的重定向 URI」中登记与环境变量完全一致的地址。测试模式下将登录账户加入测试用户。
2. 为开发环境创建独立主题，授予 `gmail-api-push@system.gserviceaccount.com` 该主题的 Pub/Sub Publisher 权限。不要照抄模板中的 `your-project-id`。
3. 接收推送时，将订阅指向开发环境可公开访问的 HTTPS `/webhook/gmail`，启用 OIDC。Google 无法直接访问 localhost。开发环境复用生产主题可能触发线上同步。
4. 生产部署时将前端地址和回调地址换成实际 HTTPS 域名，在 Google 客户端中保留本地地址并另加生产回调地址。

## 4. 启动和登录

```bash
npm run dev:local
```

如果本机 CLI 没有加载 .env，可在支持 `--env-file` 的 Node.js 下运行以下命令，先停止原服务并确认终端没有预设生产变量。

```bash
node --env-file=.env node_modules/vercel/dist/vc.js dev --local --listen 127.0.0.1:3000
```

使用真实 Chrome 在同一标签页打开 [Glass](http://localhost:3000/glass/)，点击 **Continue with Google** 并授予 Gmail 权限。首次登录注册 Watch、同步最近最多 50 封 INBOX 邮件，再换取应用 JWT。登录期间不要切换主机名、重复发起授权或刷新旧回调。

Glass 自动使用同源 `localStorage.jwt`。地址栏里的 code 是短期票据，不能当作 Bearer 令牌。退出登录或接口返回 401 后需重新登录。

## 5. 验证功能

| 操作 | 应看到的结果 |
| --- | --- |
| 打开收件箱，筛选标签、已读状态并搜索 | 服务器返回本人匹配的已同步消息。超过一页时 Load more 追加结果 |
| 打开会话并切换 Plain / HTML | 默认优先纯文本。HTML 在沙箱中显示，外部图片需主动加载，可能通知发件人 |
| 切换已读和星标 | 在 Gmail 中核对同一封邮件的状态。View in Gmail 默认打开浏览器的第一个 Gmail 账户 |
| 保存草稿并关闭，进入 Drafts | 可重新打开、编辑和删除应用草稿。客户端不提交 draftId |
| 给测试账户自己发送一个小文本附件 | 上传期间 Send 禁用。发送后在 Gmail 中下载核对内容。单封附件合计上限 25,000,000 字节 |
| Settings → Logout | 回到登录页，旧邮件不再显示 |

**实时收信有两段链路。** Gmail Watch 经 Pub/Sub 通知 Webhook，后者将任务写入队列。仓库已实现 [processNext](src/webhook/gmail.ts)，尚未接入自动调用它的后台执行入口。只配置 Webhook 无法保证新邮件自动入库。第二段由 Supabase Realtime 监听 messages 插入，服务端通过 `/api/v1/realtime` 向本人浏览器发 SSE 通知。刷新页面只能读取已入库数据。每日 06:00 UTC 的 Cron 负责续订 Watch。

## 6. 测试与排错

```bash
npm run typecheck
npm run build
npm test
curl -i http://localhost:3000/api/v1/messages
```

最后一项不带凭证，预期返回 401 和 `AUTH_REQUIRED`。Jest 与 [Chrome 冒烟测试](docs/VIBEMAIL_GLASS.md) 不代替真实 Gmail 收发验证。

| 现象 | 优先检查 |
| --- | --- |
| `redirect_uri_mismatch` | Google 已登记的协议、域名、端口和完整路径 |
| `INVALID_STATE` | 从 localhost 重新登录，确认浏览器允许流程 Cookie，避免复用已消费或过期的地址 |
| `INVALID_EXCHANGE_CODE` | 从 Glass 重新开始，使用同一浏览器流程，换票有效期 60 秒 |
| `OAUTH_CONFIG_ERROR` 或 `OAUTH_UPSTREAM_ERROR` | 核对密钥格式、OAuth 客户端和 Pub/Sub 主题。若用户已入库而 watch_expiry 为空，优先排查 Watch 权限 |
| 登录成功但没有新邮件 | 依次核对 Watch、推送订阅、队列消费、messages 表和 Realtime 服务 |

## 代码导航

- [public/glass](public/glass/) 包含邮箱界面，[api](api/) 包含 Vercel 函数，[src](src/) 包含认证、同步、发送和存储逻辑。
- [接口契约](CONTRACT.md) · [界面规范](docs/VIBEMAIL_DESIGN.md) · [构建顺序](BUILD_SEQUENCE.md) · [Postman 集合](docs/vibemail-api.postman_collection.json)
