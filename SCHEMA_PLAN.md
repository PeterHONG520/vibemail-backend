# VibeMail Supabase 数据库模式计划

**状态为本地 Dev 已验证，等待 PR 审查。** 服务器逻辑已在 `master` 通过现有门槛测试。本阶段已在本地 `vibemail-dev` 应用并重复执行迁移，生成 `types/database.ts`。生产 Supabase 未执行迁移。依据 [项目契约](CONTRACT.md) §2–7 和 [构建顺序](BUILD_SEQUENCE.md)。数据库会话负责 `migrations/` 和 `types/`，不修改 `src/db/`。

## 一、核心设计决策

本地迁移与幂等验证使用 [本地 Dev 数据库](AGENTS.md#本地-dev-数据库)（`vibemail-dev`，`127.0.0.1:54322`）。先确认本地目标再应用迁移，从同一实例生成类型。仅 PostgreSQL 可用时不能认定 Supabase HTTP 集成或真实 Gmail 验收通过。

以全新数据库作为规划假设。执行前先检查目标环境、已有对象、数据及迁移历史。若存在业务表或数据，暂停初始化，先评估兼容性和数据保护措施。

| 设计项 | 采用方案 |
|---|---|
| 身份认证 | 后端签发和验证 JWT，不使用 Supabase Auth |
| 数据隔离 | 后端显式校验归属，PostgreSQL RLS 再次限制访问 |
| OAuth 凭证 | 在 users 表分别保存 AES-256-GCM 加密的访问令牌和刷新令牌 |
| 用户主键 | UUID，一个 Google sub 对应一个用户 |
| 邮件主键 | (user_id, gmail_message_id) 联合主键 |
| 已读、星标状态 | 后端计算，数据库 CHECK 约束校验 |
| 标签 | PostgreSQL text[]，去重并排序 |
| 时间 | timestamptz，接口输出 UTC 毫秒时间 |
| History ID | 十进制字符串无损保存，按整数比较，不使用 JS Number |
| 数据库迁移 | 幂等 SQL 迁移 |
| TypeScript 类型 | Supabase CLI 自动生成 |

## 二、数据库表结构

| 表名 | 用途与关键约束 |
|---|---|
| users | 用户身份、OAuth 凭证、Watch 元数据及同步进度 |
| messages | Gmail 邮件完整数据，遵循契约 §3 和 §5 |
| oauth_flows | 绑定 state、nonce、PKCE verifier 和浏览器流程，10 分钟有效，原子消费 state |
| oauth_exchange_codes | 只保存票据摘要，绑定用户、流程与浏览器，60 秒有效，原子消费 |
| sync_jobs | 首次同步、增量同步、失败重试、Watch 续订及覆盖缺口记录 |
| webhook_events | 以订阅和 Pub/Sub messageId 去重，持久化任务后确认通知 |
| send_requests | 保存用户、幂等键、请求摘要、唯一 RFC Message-ID 和发送结果，键至少保留 24 小时 |
| message_reconciliations | 记录已读状态等待核对操作，支持按用户和邮件修复 |

### 2.1 users

| 字段 | 类型 | 用途 |
|---|---|---|
| id | uuid | 用户主键 |
| google_sub | text | Google 身份，唯一 |
| email | text | 已验证邮箱，唯一，用于通知路由 |
| access_token_ciphertext | bytea | 访问令牌密文 |
| access_token_iv | bytea | 初始化向量 |
| access_token_tag | bytea | 认证标签 |
| access_token_key_version | integer | 加密密钥版本 |
| refresh_token_ciphertext | bytea | 刷新令牌密文 |
| refresh_token_iv | bytea | 初始化向量 |
| refresh_token_tag | bytea | 认证标签 |
| refresh_token_key_version | integer | 加密密钥版本 |
| token_expires_at | timestamptz | 访问令牌过期时间 |
| oauth_status | text | 授权状态 |
| history_id | text | 已提交的同步游标 |
| watch_history_id | text | Watch 初始化起点 H0 |
| watch_expires_at | timestamptz | Watch 到期时间 |
| sync_status | text | 同步阶段 |
| sync_lease_owner | uuid | 同步租约持有者 |
| sync_lease_expires_at | timestamptz | 同步租约到期时间 |
| created_at | timestamptz | 创建时间 |
| updated_at | timestamptz | 更新时间 |

每次加密使用新的 12 字节随机 IV 和 16 字节认证标签，附加认证数据绑定用户和令牌类型。加密密钥独立于 JWT 密钥。刷新时未返回新刷新令牌则保留本人旧值。授权撤销后暂停同步，重复登录复用账户和进度。

### 2.2 messages

严格遵循契约 §5 的全部 18 个字段，不另设自增 ID。

| 字段 | 类型 | 可空 |
|---|---|---|
| user_id | uuid | 否 |
| gmail_message_id | text | 否 |
| thread_id | text | 否 |
| from_header | text | 是 |
| to_addresses | text[] | 否 |
| subject | text | 否 |
| snippet | text | 否 |
| internal_date | timestamptz | 否 |
| label_ids | text[] | 否 |
| is_read | boolean | 否 |
| is_starred | boolean | 否 |
| body_plain | text | 是 |
| body_html | text | 是 |
| gmail_history_id | text | 是 |
| sent_by_app | boolean | 否 |
| remote_deleted | boolean | 否 |
| created_at | timestamptz | 否 |
| updated_at | timestamptz | 否 |

- user_id 外键关联 users.id。联合主键保证同一账户内消息唯一。
- 缺失的收件人和标签使用空数组，缺失的主题和摘要使用空串。internal_date 来自 Gmail internalDate。
- is_read 等于标签不含 UNREAD，is_starred 等于标签含 STARRED。
- 首次写入设置 created_at，仅内容实际变化时更新 updated_at。
- sent_by_app 和 remote_deleted 默认 false。已确认的 sent_by_app=true 不得被同步覆盖。
- 普通邮件离开 INBOX 后移除。系统发送邮件永久删除后保留最后快照并标记 remote_deleted=true。
- 消息级 gmail_history_id 不得替代用户同步游标。

## 三、表关系与恢复规则

```mermaid
erDiagram
    users ||--o{ messages : owns
    users ||--o{ oauth_exchange_codes : receives
    users ||--o{ sync_jobs : schedules
    users ||--o{ webhook_events : receives
    users ||--o{ send_requests : creates
    users ||--o{ message_reconciliations : tracks
    oauth_flows ||--o| oauth_exchange_codes : issues
    messages ||--o{ message_reconciliations : requires
```

OAuth 流程在身份确认前即可创建。涉及邮件的关联须同时校验用户和消息 ID，禁止跨账户引用。

首次建立 Watch 后暂存 H0，导入最近 50 封 INBOX，再追赶历史。按用户串行处理，全部分页落库后原子推进游标。失败保留旧游标，通知只触发处理。历史失效时重建受限快照，复核已有邮件并记录覆盖缺口。按到期时间提前 24 小时安排续订，保留原游标。临时故障按契约退避重试，耗尽后保留失败任务并告警。禁止轮询 Gmail。

发送结果不明时冻结幂等键，核实前禁止自动重发。Gmail 接受但本地保存失败时按 Gmail ID 或 RFC Message-ID 修复。已读操作先记录待核对项，再根据 Gmail 确认的标签更新本地状态。

## 四、RLS 安全设计

1. 后端验证自签 JWT 的签名、签发者、受众、时间及账户有效性，从可信 sub 取得用户 UUID。拒绝客户端指定账户。
2. 计划由后端通过专用受限角色调用受控 RPC。在同一事务内设置仅本事务有效的用户上下文并执行查询。RLS 读取该上下文，与 users.id 或业务表 user_id 比较。不得假定 auth.uid() 自动识别自签 JWT。
3. 用户级角色不得拥有表或绕过 RLS。所有业务表启用 RLS，默认拒绝访问。读取、修改和删除校验原行归属，插入和更新校验新行归属。上下文缺失或无效时拒绝访问。
4. 禁止匿名及前端直接访问表或身份设置入口。OAuth 登录前流程仅允许专用后端操作。通过列级授权隔离凭证，普通查询不得读取令牌字段。
5. service_role 仅限必要的后台管理及系统任务。仓储层始终显式限定用户归属。审查时核验角色授权、RPC 调用权限和连接复用下的身份隔离。

## 五、索引设计

| 索引目标 | 用途 |
|---|---|
| users(google_sub) | Google 身份匹配 |
| users(email) | Webhook 用户路由 |
| messages(user_id, internal_date DESC, gmail_message_id DESC) | 游标分页，消息 ID 使用固定字节序 |
| messages(user_id, thread_id) | 邮件会话查询 |
| messages(label_ids) GIN | 标签过滤 |
| sync_jobs(status, run_at) | 到期任务调度 |
| webhook_events(subscription, message_id) | 推送去重，唯一 |
| send_requests(user_id, idempotency_key) | 发送幂等控制，唯一 |

唯一约束已提供的索引不重复创建。

## 六、迁移文件规划

以下仅为拟定路径。执行前确认 Supabase CLI 的迁移目录及版本命名与仓库约定兼容。

```text
migrations/
├── 001_create_users.sql
├── 002_create_messages.sql
├── 003_create_oauth_tables.sql
├── 004_create_sync_tables.sql
├── 005_create_operation_tables.sql
├── 006_create_indexes.sql
├── 007_create_functions.sql
└── 008_enable_rls.sql

types/
└── database.ts
```

创建表时即限制访问，避免策略就绪前暴露数据。所有迁移应可重复执行，核对已有对象定义，不重复创建对象，不删除业务数据，不通过破坏性重建解决差异。在隔离环境连续执行两次完整迁移，比较对象定义、权限和已有数据。

## 七、测试与验收

| 编号 | 验证内容 |
|---|---|
| DB-01 | 全新数据库迁移成功 |
| DB-02 | 重复执行迁移无错误、无重复对象、无数据损失 |
| DB-03 | 邮件表 18 个字段的类型及可空性与契约一致 |
| DB-04 | 同一用户并发重复写入消息仅保留一行，重复事件不刷新更新时间 |
| DB-05 | 不同用户允许使用相同 Gmail Message ID |
| DB-06 | 跨账户 SELECT、INSERT、UPDATE、DELETE、篡改归属和关联越权均被阻止，另一方数据不变 |
| DB-07 | 拒绝匿名、前端直连和无身份访问，连接复用不串号，普通角色无法读取凭证 |
| DB-08 | OAuth 令牌无明文副本，刷新保留旧凭证，密文篡改或跨用户调换时拒绝解密 |
| DB-09 | 已读、星标与标签约束有效 |
| DB-10 | 重复及乱序通知不产生重复任务或错误推进游标 |
| DB-11 | 并发消费一次性票据最多成功一次 |
| DB-12 | 重复发送请求不重复投递，结果不明时禁止自动重发 |
| DB-13 | 同步失败保留原游标，恢复后数据一致 |
| DB-14 | 生成 TypeScript 类型并通过严格类型检查 |

## 八、执行顺序

- [x] 阅读 CONTRACT.md 和 BUILD_SEQUENCE.md，完成需求澄清和计划。
- [ ] 等待服务器逻辑会话交付构建单元 1–6。
- [ ] 核验服务器提交 SHA、严格类型检查、完整 npm test 报告及退出码。要求退出码 0，S1 全部通过，零失败、零跳过、零待办。
- [ ] 门槛通过后方可审查数据库模式、索引和访问策略，记录审查时间和版本。
- [x] 编写幂等迁移，在本地 Dev 环境重复执行并生成 `types/database.ts`。
- [x] 完成本地 PostgreSQL 数据隔离验证，覆盖跨账户读取、插入、修改、删除、归属篡改和关联越权。
- [ ] 完成 Supabase HTTP API 集成验证。当前本地仅启动 PostgreSQL，54321 API 和 54323 Studio 尚未启动。
- [ ] 由服务器会话接入 `vibemail_user` 受限角色及 `vibemail.user_id` 事务上下文。当前服务器仍使用 `service_role` RPC 客户端，仓储显式限制用户归属，RLS 脚本验证不等于该运行时隔离已完成。
- [ ] 审查通过后方可合并。仓库当前主分支为 master，项目指南写作 main，合并前核实目标分支。
- [ ] 合并后复验完整 S1、S2 及 AC-01 至 AC-09，记录对应提交和测试报告。
