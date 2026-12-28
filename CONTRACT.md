# VibeMail Engine · MVP 契约

版本 1.1 草案 · 待审查 · 交付物仅为契约

## 1. 边界与决策

独立 REST 后端，Vercel Serverless Functions，Node.js 20，TypeScript strict。api/ 放 HTTP 入口，src/ 放服务和适配器。使用 googleapis、Google Cloud Pub/Sub、Supabase PostgreSQL、@supabase/supabase-js、Jest 和 Supertest。不使用 Next.js 或 Supabase Auth。

**部署冲突**　[Vercel 公告](https://vercel.com/changelog/node-js-20-is-being-deprecated)规定自 2026-10-01 起弃用 Node.js 20 构建及函数。保留原定 20 作为兼容测试基线。建议审查批准后将部署运行时改为 Node.js 24，并在该版本重跑全部测试。未解决前不能宣称 Vercel 部署兼容。MVP 必须在 Vercel 生产环境上线。压测与完整监控系统不作为本期验收条件。

**默认假设**　除用户已确认的范围外，下文路径细节、时限、字段约束、状态码、恢复策略与测试阈值均为可审查的工程默认值。一个 Google sub 对应一个独立用户和邮箱。同一浏览器可切换账户，每个 JWT 只代表一个账户。列表展示当前 INBOX 与本系统发送记录的并集，按消息去重。仅收到过的普通邮件离开 INBOX 后移出本地集合。系统发送记录继续保留，即使远端永久删除也只标为不可操作。搜索使用 GET /api/v1/messages/search。转发、抄送、密送、HTML 发送、全邮箱历史导入均不在本期。

## 2. HTTP 与身份约定

所有路径以 /api/v1 开头。HTTPS，UTF-8，JSON 键采用 camelCase。写入 JSON 须带 Content-Type: application/json。除 Google 回调及 Pub/Sub 标准信封允许额外提供方字段外，拒绝未知字段、重复参数、错误类型和未声明的 null。所有响应带 X-Request-Id 和 Cache-Control: no-store。时间为 UTC RFC 3339 毫秒字符串。ID 为非空不透明字符串，路径段须编码。

列表、发送、读写状态仅接受 Authorization: Bearer <token>。后端固定 HS256，JWT_SECRET 为至少 32 字节随机密钥，校验签名、iss=vibemail、aud=vibemail-api、sub=内部用户 UUID、iat、exp 和用户有效性，有效期 10,000 小时。到期重新登录。禁止由客户端指定账户。所有查询、修改、任务、缓存和幂等记录均绑定用户，跨账户资源与不存在资源返回相同的 404。Supabase 特权密钥仅服务器持有，禁止匿名及前端直接读写。即使特权连接绕过 RLS，仓储也必须强制限定用户。

### 统一错误与重试

```json
{"error":{"code":"INVALID_REQUEST","message":"limit 必须在 1 到 100 之间","retryable":false,"requestId":"req_01","field":"limit"}}
```

code 为下列各节列举的字符串联合类型，message 和 requestId 为必填字符串，retryable 为布尔值，field 为可选字符串。客户端按 code 分支。公共错误与各端点表合并构成完整错误集。

|适用范围|HTTP / code|条件|
|---|---|---|
|全部|400 INVALID_REQUEST、405 METHOD_NOT_ALLOWED、413 PAYLOAD_TOO_LARGE、415 UNSUPPORTED_MEDIA_TYPE|格式、方法、超过 1 MiB JSON、媒体类型错误|
|全部|429 RATE_LIMITED、500 INTERNAL_ERROR、503 STORAGE_UNAVAILABLE|限流、未分类故障、存储不可用|
|业务接口|401 AUTH_REQUIRED、401 INVALID_TOKEN、401 TOKEN_EXPIRED|缺失、无效或过期 JWT|
|访问 Gmail 的业务写操作|403 GMAIL_REAUTH_REQUIRED、403 GMAIL_FORBIDDEN、429 GMAIL_RATE_LIMITED、502 GMAIL_UNAVAILABLE|授权失效、权限不足、上游限流、确定未执行的暂时故障|

默认仅 429、502、503 可重试，429 返回 Retry-After 秒数。下文特例优先。发送重试须复用原幂等键。不得返回 Google 原始异常、令牌或其他账户信息。日志屏蔽授权头、Cookie、查询中的凭证、地址和邮件内容。

## 3. 核心端点

### 3.1 GET /api/v1/oauth/callback

无请求体。成功查询为 code 和 state 两个非空字符串，拒绝授权时为 error 和 state，可带 error_description。code 与 error 互斥。要求发起流程的浏览器 Cookie。先验证并原子消费 state，再处理拒绝或使用固定 redirect_uri 和 PKCE verifier 交换 Google code。

按 [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect) 校验 ID Token 签名、发行者、客户端受众、有效期、nonce 及已验证邮箱。以 sub 唯一映射用户，邮箱仅作通知路由。核实 Gmail 权限。Google Access Token 与 Refresh Token 分别以 AES-256-GCM 加密，独立于 JWT_SECRET 的 32 字节密钥，每次新用 12 字节随机 IV，保存密文、IV、16 字节认证标签和密钥版本，附加认证数据绑定用户及令牌类型。解密校验失败须停止使用。过期前 60 秒按用户串行刷新。缺少新 refresh token 时保留本人旧值，首次缺失须重新同意。撤销后暂停同步并要求重新授权。

持久化凭证、首次同步任务及一次性票据后返回 **302**，Location 为固定前端回调地址加 ?code=<一次性票据>，空正文，Referrer-Policy: no-referrer。禁止开放重定向、URL 中放 JWT 或转交 Google code。重复登录复用账户和同步进度。失败直接返回 JSON，不发票据。

|HTTP / code|条件|
|---|---|
|400 INVALID_STATE|state 缺失、过期、已使用或浏览器不匹配|
|400 INVALID_GRANT|Google code 无效、过期或已消费|
|401 INVALID_IDENTITY|OIDC 校验失败|
|403 ACCESS_DENIED、403 INSUFFICIENT_SCOPE、403 REFRESH_TOKEN_REQUIRED|用户拒绝、权限不足、缺离线凭证|
|502 OAUTH_UPSTREAM_ERROR、500 TOKEN_PROTECTION_FAILED|交换失败、加密失败|

state 消费后的错误均 retryable=false，需重新发起登录，包括存储错误。

### 3.2 GET /api/v1/messages

无请求体。仅查询当前用户的 Supabase 数据，禁止调用 Gmail。全部参数可选，多个过滤条件取交集。

|查询参数|类型与规则|
|---|---|
|limit|十进制整数 1–100，默认 20|
|cursor|服务端签名的 Base64URL 游标，默认从第一页开始|
|label|单个非空 Gmail label ID，区分大小写|
|isRead、isStarred|分别接受字面值 true 或 false，缺省不限|

按 (internalDate, id) 降序，id 使用固定字节序。游标绑定用户、过滤条件和上一页最后一条排序键，下一页严格小于该键。读取 limit+1 条判断是否还有下一页。静态数据下不漏不重。拒绝 q。**200** 示例包含全部列表字段，类型见第 5 节。空页返回空数组、null 和 false。同步中可读已提交记录。

```json
{
  "messages": [{
    "id":"18abc","threadId":"18aaa","from":"Li <li@example.com>",
    "to":["me@example.com"],"subject":"周报","snippet":"请查收",
    "internalDate":"2026-12-20T08:00:00.000Z","labelIds":["INBOX","UNREAD"],
    "isRead":false,"isStarred":false,"sentByApp":false,"remoteDeleted":false
  }],
  "nextCursor":null,"hasMore":false
}
```

nextCursor 为 string 或 null，非空当且仅当 hasMore 为 true。永不返回正文、令牌、内部用户 ID。400 INVALID_CURSOR 表示游标损坏、签名错误、跨用户或过滤条件改变。其余参数非法返回 400 INVALID_REQUEST。

### 3.3 POST /api/v1/messages（兼容 /api/v1/messages/send）

要求 Idempotency-Key 请求头，16–128 个 ASCII 字母、数字、下划线或连字符。JSON 请求如下。

```json
{"to":"lee@example.com","subject":"周报","body":"请查收。","threadId":"18aaa"}
```

to 为单个有效邮箱地址字符串，禁止地址列表。subject 为 1–998 个 UTF-8 字节的字符串，body 为非空纯文本字符串，最多 512 KiB。三者均必填且不能全为空白。拒绝头字段换行注入。threadId 和 attachmentIds 均可省略，省略表示新邮件。发件人来自授权账户。生成符合邮件标准的 UTF-8 text/plain MIME，Base64URL 编码后提交 Gmail。正文即使含标签也按纯文本处理。

指定 threadId 时仅访问本人 Gmail 会话，按时间取最新可用父邮件。依照 [Gmail 会话要求](https://developers.google.com/workspace/gmail/api/guides/threads) 传入 threadId，要求主题匹配，以父邮件 Message-ID 设置 In-Reply-To，将其追加到父邮件 References。缺少必要头或主题不符时拒绝发送。以 Gmail 返回的实际 ID 为准。

**201** 表示 Gmail 已接受且本地已保存。**202** 表示 Gmail 已接受、本地待修复，禁止再次投递。响应字段均必填，id、threadId 为字符串，syncStatus 分别为 stored 或 pending。

```json
{"id":"18abc","threadId":"18aaa","syncStatus":"stored"}
```

发送前持久化用户、键、规范化请求摘要及唯一 RFC Message-ID。相同用户同键同请求只允许一次在途投递，完成后重放原结果，键至少保存 24 小时。接受后按 ID 获取完整消息并写入 sent_by_app=true。若写入失败，由预存任务按 Gmail ID 或 RFC Message-ID 查证并补写。超时或崩溃导致结果不明时冻结该键，查证前禁止自动重发，无法确认则人工核对。不得承诺跨系统恰好一次投递。

|HTTP / code|条件|
|---|---|
|400 INVALID_RECIPIENT、400 INVALID_IDEMPOTENCY_KEY|地址非法、键缺失或格式错误|
|404 THREAD_NOT_FOUND、422 THREAD_MISMATCH|会话不可见、无法满足关联条件|
|409 IDEMPOTENCY_CONFLICT、409 SEND_IN_PROGRESS|同键不同请求、原请求处理中。后者可延迟同键重试|
|422 MESSAGE_REJECTED|Gmail 明确拒收请求|
|504 SEND_OUTCOME_UNKNOWN|无法确定是否接受，retryable=false|

### 3.4 PATCH /api/v1/messages/{id}/read

id 为本账户已存 Gmail Message ID。无查询参数。JSON 仅含必填布尔值 isRead。

```json
{"isRead":false}
```

先验证本地归属并记录待核对操作，随后调用 Gmail messages.modify。true 移除 UNREAD，false 添加 UNREAD。禁止先修改本地已读值。按返回标签重新派生状态，重复设置同值结果一致。Gmail 明确失败时本地状态不变。成功后本地更新失败由后续同步按 ID 重读修复，覆盖非 INBOX 的系统发送件。

**200** 已持久化，**202** Gmail 已成功、本地待修复。id 为字符串，isRead 为 Gmail 确认的布尔值，syncStatus 分别为 stored 或 pending。

```json
{"id":"18abc","isRead":false,"syncStatus":"pending"}
```

404 MESSAGE_NOT_FOUND 表示本地不存在、跨账户或远端已删除。502 MODIFY_OUTCOME_UNKNOWN 表示上游状态不明，先安排核对，可重试相同目标状态。字符串 "false" 等非布尔值返回 400 INVALID_REQUEST。

## 4. 辅助接口

- **GET /api/v1/oauth/start** 无参数。生成独立随机 state、nonce、PKCE S256 和浏览器流程标识，有效 10 分钟。服务端保存绑定关系，设置 Secure、HttpOnly、SameSite=Lax、Path=/ 的流程 Cookie。302 空正文跳转 Google，请求 offline、openid、email 和 https://www.googleapis.com/auth/gmail.modify。缺失配置返回 500 OAUTH_CONFIG_ERROR。假设前端与 API 同站，跨源仅允许固定前端 Origin 携带凭证。
- **POST /api/v1/oauth/token** 请求为 {"code":"一次性票据"}，必须携带原流程 Cookie 并通过前端 Origin 校验。票据使用 32 字节安全随机数，服务端仅存摘要，绑定用户、登录流程与浏览器，60 秒失效。校验和消费须原子完成，并发请求最多一份成功。200 返回 {"accessToken":"<JWT>","tokenType":"Bearer","expiresIn":36000000}，前两项为字符串，末项为整数秒。消费后清除 Cookie，前端立即清理 URL。400 INVALID_EXCHANGE_CODE 覆盖未知、过期及重放，403 FLOW_MISMATCH 覆盖来源或流程不符。不得返回 Google 令牌。
- **POST /api/v1/webhooks/gmail** 使用 [Pub/Sub 推送身份验证](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions)。独立校验 Bearer Google OIDC 签名、发行者、有效期、精确 audience、已验证服务账户邮箱白名单及订阅全名，拒绝业务 JWT。JSON 必含 subscription 字符串和 message 对象，后者含 messageId、data 字符串。data 按 Base64URL 解码为含 emailAddress 和 historyId 的 JSON，historyId 无损转为十进制字符串。仅按已验证且唯一的邮箱映射用户。持久化去重任务后返回 204 空正文，重复通知或已解绑邮箱也返回 204。400 INVALID_NOTIFICATION 表示格式错误，401 INVALID_PUSH_TOKEN 表示身份无效，403 UNTRUSTED_PUSH_SOURCE 表示来源不符，503 STORAGE_UNAVAILABLE 不确认投递，等待重试。
- **GET /api/cron/renew-watch** 是仅供 Vercel Cron 调用的运维路由，不接受客户端 JWT。要求 `Authorization: Bearer <CRON_SECRET>`，缺失或不匹配时返回统一错误信封 `401 INVALID_TOKEN`。Vercel 计划为 `0 6 * * *`（UTC）。每次查询 `watch_expiry` 早于当前时间加 24 小时的用户，逐户用其已保存的 Gmail 授权调用 `users.watch` 和 `GOOGLE_PUBSUB_TOPIC`，成功后更新 `watch_expiry`，保留 `history_id`；单户失败不得阻止其他用户处理，存在失败时返回 `502 GMAIL_UNAVAILABLE`，以便运维发现并在下次计划重试。Gmail `users.watch` 响应只有 `historyId` 和 `expiration`，不含 resource ID，因此不得伪造或清空 `watch_resource_id`。

### 4.11 POST /api/v1/attachments

要求业务 Bearer JWT。multipart/form-data 中只允许一个二进制字段 file，文件名不含路径或控制字符。非空文件及单封邮件附件合计均不得超过 25 MB（25,000,000 字节）。服务端使用当前用户的 Gmail drafts API 暂存，返回 201 和 `{attachmentId: string, filename: string, mimeType: string, size: number}`。size 是原始字节数。标识绑定账户及不可变的草稿消息版本，客户端不得设置 draftId。

为兼容 Vercel 请求体限制，超过 3,000,000 字节时依次 POST 同名同类型文件切片，携带文本字段 totalSize 和 offset（十进制字节数，从 0 起），后续片还须携带上次 202 返回的 uploadId。每片至多 3,000,000 字节，非末片须满额。202 返回 `{uploadId, offset}`，offset 指下一片起点。最后一片返回 201。标识仅用于当前账户，不记录到日志。移除时使用 DELETE /api/v1/attachments，JSON 仅含 attachmentId，可传未完成的 uploadId 清理分片。成功返回 204。仅清理确认未被用户编辑的临时草稿，网络中断时可能需要用户手工清理。

§3.3 可附加 attachmentIds（最多 20 个不重复的已完成标识），参与幂等摘要。服务端取回附件并组装 multipart/mixed，发送成功后清理临时草稿。相同幂等键重放已完成结果不再读取附件。400 INVALID_REQUEST 表示格式错误，400 INVALID_ATTACHMENT 表示标识无效、已编辑、缺失或不属于当前账户，413 FILE_TOO_LARGE 表示文件或总量超限，415 UNSUPPORTED_MEDIA_TYPE 表示上传格式不符。沿用公共认证、上游错误和重试规则。

### 4.12 GET /api/v1/realtime

同源 Bearer JWT，禁止查询参数。服务端以 Supabase Realtime 订阅 messages 的 INSERT，仅为本人 INBOX 发布 SSE 通知。200 text/event-stream 发送 ready 和 inbox，浏览器通过 §3.2 重新读取数据。订阅不可用时返回 503 STORAGE_UNAVAILABLE。会话过期后清除本地 JWT 并回到登录页。

### 4.13 搜索与星标

- GET /api/v1/messages/search 要求 Bearer JWT 和 q（去除首尾空格后 1–128 字符）。只查询当前账户已同步的发件人、主题、摘要、纯文本正文。支持 §3.2 相同的过滤器和分页，游标还绑定 q。普通列表仍拒绝 q。
- PATCH /api/v1/messages/{id} 支持单个布尔字段 isStarred。验证本地归属后在 Gmail 增删 STARRED，再用 Gmail 返回值更新本地。返回 {id, isStarred, syncStatus}，200 stored 或 202 pending。沿用 §3.4 的认证、未找到及上游错误。

### 4.14 应用草稿 /api/v1/drafts

要求 Bearer JWT。草稿存在当前用户的 Supabase compose_drafts，独立于 Gmail 临时附件。客户端禁止提交 draftId。

- POST 需要 to、subject、body 三个字符串（允许暂为空），可带 threadId、attachmentIds。201 新建，更新需将已读 revision 置于 If-Match，200 返回新版本。响应包含 revision、content 和 updatedAt。revision 是服务器生成的 UUID。
- GET 按 revision 升序每页 10 条，仅接受 cursor，返回 {drafts, nextCursor, hasMore}。每个草稿附 attachments 文件元数据，恢复时无需重新上传。
- DELETE 需 If-Match 和空 JSON 对象，成功 204。版本失效或不属于当前账户时更新和删除均返回 409 DRAFT_CONFLICT。非法字段返回 400 INVALID_REQUEST，存储故障返回 503 STORAGE_UNAVAILABLE。

## 5. 已存消息的完整逻辑模型

依据 [Gmail Message 与 MessagePart](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)。列表结果只提供定位信息时须按 id 获取 format=full。以下为全部持久化消息字段，未注明可空的均非空。逻辑唯一键为 (user_id, gmail_message_id)。不另设自增 ID。此表只定义数据语义，不构成数据库 Schema 审查。

|存储字段|PostgreSQL 类型|列表字段 / JSON 类型|来源与转换|
|---|---|---|---|
|user_id|uuid|不公开|本地用户 UUID，由已验证 Google sub 映射，无 Gmail 消息字段|
|gmail_message_id|text|id / string|Message.id，非邮件头 Message-ID|
|thread_id|text|threadId / string|Message.threadId|
|from_header|text 可空|from / string 或 null|payload.headers 中首个 From，解码显示名，缺失为 null|
|to_addresses|text[]|to / string[]|所有 To 头按邮件地址语法解析，取地址，缺失为 []|
|subject|text|subject / string|首个 Subject，解码后保存，缺失为空串|
|snippet|text|snippet / string|Message.snippet，缺失为空串|
|internal_date|timestamptz|internalDate / string|Message.internalDate 的 Unix 毫秒字符串转 UTC，禁止用 Date 头替代|
|label_ids|text[]|labelIds / string[]|Message.labelIds 去重并排序，缺失为 []|
|is_read|boolean|isRead / boolean|label_ids 不含 UNREAD|
|is_starred|boolean|isStarred / boolean|label_ids 含 STARRED|
|body_plain|text 可空|不公开|payload 或递归 parts 中 text/plain 的 body.data，缺失为 null|
|body_html|text 可空|不公开|同上，取 text/html，缺失为 null|
|gmail_history_id|text 可空|不公开|Message.historyId，缺失为 null，不能替代用户同步游标|
|sent_by_app|boolean|sentByApp / boolean|本地已确认发送操作关联，默认 false，不能仅凭 SENT 推断，同步不得覆盖 true|
|remote_deleted|boolean|remoteDeleted / boolean|默认 false，History.messagesDeleted 或确认永久删除后对保留发送记录置 true，其他内容保留最后快照|
|created_at|timestamptz|不公开|本地首次写入时间|
|updated_at|timestamptz|不公开|本地内容实际变化时间，重复事件不得刷新|

邮件头名称忽略大小写。单部分从根节点读取，多部分按顺序递归，跳过附件、带文件名的部分和嵌套转发邮件。每种正文取首个可用非附件部分，先 Base64URL 解码，再按 charset 转文字，缺省 UTF-8。正文只有 attachmentId 时仅取该正文数据，禁止保存附件文件及元数据。无法解码的部分留 null 并记录无内容诊断。HTML 视为不可信输入。缺失必需 ID 或时间时不得提交错误记录或推进对应进度。

## 6. 同步与故障恢复

1. 每用户独立持久化已提交 historyId、Watch 到期时间、同步阶段、互斥租约及待处理任务。Google historyId 以十进制字符串无损保存，按整数比较，禁止用 JS Number 比较或假设连续。所有任务在响应前持久化，由事件触发的消费者执行，不能依赖函数返回后的进程继续工作。
2. 首次授权先建立 [Gmail Watch](https://developers.google.com/workspace/gmail/api/guides/push)，暂存起点 H0。再取最新 50 封 INBOX 消息，少于 50 则全取，按 internalDate 倒序确定。完成快照后从 H0 追赶变更，期间通知合并等待。初始 50 是导入量，后续不按 50 条截断。普通重新登录不重复初始化。
3. Watch 默认接收邮箱级事件，避免遗漏移出 INBOX 及发送件变更。仅保留 INBOX 和本系统发送记录。通知只唤醒处理，不直接覆盖进度。按用户串行从已提交游标执行 history.list，遍历所有分页，合并新增、删除和标签变更涉及的消息 ID。依据最新 Gmail 状态按唯一键写入、移除或保留。无关变更不导入。业务写与同步按用户协调，防止旧快照覆盖新结果。
4. 以订阅和推送 messageId 去重，独立处理同一历史的重复及乱序通知。全部页成功落库后才原子提交最终 historyId。失败保留旧游标，重放须无副作用。处理期间收到更新通知需再次追赶。临时故障指数退避加抖动，默认最多 5 次，耗尽后保留失败任务并告警，支持人工重放。
5. 按 [Gmail 同步指南](https://developers.google.com/workspace/gmail/api/guides/sync)，历史起点失效返回 404 时重建受限快照，重新取得 H0、最近 50 封 INBOX，并逐一复核已有本地记录，保留系统发送件，再追赶历史。若缺口内新增超过 50 封，可能遗漏更早的未存邮件，须记录覆盖缺口并告警，不得声明完整恢复。
6. 依据 expiration 提前 24 小时安排一次性 Watch 续订，保留旧同步游标，续订成功通知触发追赶。禁止定时轮询 Gmail。续订、故障重试、待修复写操作均须有具体事件或到期依据。通知丢失时下一次通知从旧游标补齐，未承诺实时送达。
7. Vercel Cron 每日 06:00 UTC 扫描到期窗口并续订 Watch。续订失败的用户保留原到期时间，后续任务可重试。`users.watch` 不返回 resource ID，`watch_resource_id` 只能由实际提供该值的权威来源更新。

## 7. 双会话顺序与完成标准

### MVP 必须通过的九项验收标准

以下各项与 S1、S2 测试共同生效。勾选时须附对应版本的脱敏证据。

- [ ] AC-01 完成真实 Gmail OAuth。确认 Supabase 中 Access Token 和 Refresh Token 均为 AES-256-GCM 密文，无明文副本。新函数实例能读取、解密并调用 Gmail，证据中不展示令牌。
- [ ] AC-02 首次认证后，本地导入的 INBOX 消息 ID 与 Gmail 最近 50 封完全一致，不足 50 封时全部导入。按 S2-02 验证。
- [ ] AC-03 发送一封新邮件，追踪 Pub/Sub 通知、History 增量读取和本地入库，按 S2-04 验证时限。检查任务配置和调用记录，确认无定时轮询或人工触发。
- [ ] AC-04 持有效 JWT 通过发送接口投递，验证真实收件箱收到邮件且本地有唯一发送记录。缺失或失效 JWT 时拒绝请求且未调用 Gmail 发送。
- [ ] AC-05 双向验证已读状态。先通过 API 分别设为已读、未读并核对 Gmail。再在 Gmail 客户端分别设为已读、未读，确认每次变更通过推送同步至 Supabase 和列表，isRead 与 UNREAD 标签始终互为取反。
- [ ] AC-06 模拟 OAuth 拒绝、交换码失效、JWT 过期和 Gmail 授权撤销，分别断言 ACCESS_DENIED、INVALID_EXCHANGE_CODE、TOKEN_EXPIRED、GMAIL_REAUTH_REQUIRED。验证客户端可按错误码重新登录或授权并恢复访问。retryable=false 表示不能原样重试，恢复时必须使用新凭证。
- [ ] AC-07 最终版本的全部单元、集成、端到端及隔离测试通过。报告显示失败、跳过、待办均为零，禁止通过筛选或禁用测试达标。
- [ ] AC-08 后端已在 Vercel 生产环境上线。记录生产 URL、部署 ID、运行时及 Git 提交 SHA。通过生产 HTTPS 地址验证 OAuth 跳转、无凭证列表返回 401 AUTH_REQUIRED、测试账户登录后列表返回 200，以及真实推送可达。仅构建成功或预览部署不算通过。
- [ ] AC-09 Git 历史按可独立审查的工作单元提交，提交说明清楚标明变更目的。按先后列出服务器逻辑与测试、数据库模式与集成、上线版本对应的提交 SHA，关联测试报告、审查时间及部署记录，证明 Session 1 交付并通过测试后才审查、合并 Schema。

### Session 1 · 服务器先交付

仅以仓储接口和 Mock 适配器实现服务器逻辑。交付可定位的服务器版本、strict 类型检查结果、Jest 单元测试和 Supertest HTTP 集成测试报告。Google、Pub/Sub 和 Supabase 均用替身，HTTP 入口与服务逻辑使用真实实现。以下 S1 用例必须全部通过，零失败、零跳过。**交付且测试通过前，禁止审查或合并数据库 Schema、迁移、索引和访问策略。** 若服务器变更影响契约，重新运行门槛测试并记录版本。禁止通过削弱契约或删除失败用例放行。

|编号|必须验证的结果|
|---|---|
|S1-01|四个核心及三个辅助端点逐项验证成功状态、字段类型、必需响应头、所有适用错误码及 retryable。非法参数不得触发业务写入|
|S1-02|拒绝伪造 state、nonce、JWT、错误流程及重放。并发兑换只有一次成功。刷新保留旧凭证，密文篡改或跨用户调换时拒绝解密，日志无敏感内容|
|S1-03|0、不足 50、超过 50 封的初始化数量正确。覆盖单部分、多部分、缺头、附件跳过、中文解码、两种正文和标签派生|
|S1-04|验证默认 20、边界 1/100、拒绝 0/101、同时间分页、组合过滤、游标篡改及跨用户拒绝。列表 Gmail 调用数为零，不含正文|
|S1-05|新发送和关联会话的 MIME、头及本地记录正确。并发同键最多调用一次 send，模拟超时不重发，模拟本地失败返回 202 且修复后仅一条记录|
|S1-06|已读、未读、重复设置均验证 Gmail 先于本地状态写入。上游拒绝不改本地，写库失败经重放收敛|
|S1-07|验证伪造推送、重复、乱序、多页中断、历史 404、租约并发、续订、移出 INBOX 和系统发送件保留。断言进度无越过失败页、无重复记录、无定时 Gmail 拉取|

### Session 2 · 数据库审查、集成与验收

进入条件为可核验的 Session 1 版本及绿色报告。记录门槛通过、Schema 审查与合并的时间和版本，顺序必须为服务器交付及通过测试 → Schema 审查 → 审查通过后合并。用隔离测试环境接入真实 Supabase，再执行以下验收。

- [ ] S2-01 在真实 Supabase 重跑 API 集成测试。并发写同一用户同一消息仅一行，两个用户使用相同模拟消息 ID 可各存一行。匿名直读写失败，A 无法读取、修改、关联 B 的私有资源或复用 B 的游标。B 的记录、令牌、同步进度不变。
- [ ] S2-02 两个真实 Gmail 测试账户分别授权和换取 JWT。静态邮箱中一方超过 50 封、另一方不足 50 封，核对各自最新 INBOX 的 ID 集合、字段与本地分页结果。确认归档历史及外部发送历史未导入。
- [ ] S2-03 A 向 B 发送纯文本，核对 A 的系统发送记录、B 通过真实推送收到的副本及 History 游标推进。B 在本人会话回复，核对 Gmail 实际 threadId。分别切换已读和未读，核对 Gmail 与 Supabase 标签及派生值一致。移出收件箱后核对保留规则。
- [ ] S2-04 正常测试环境下每次推送触发的变更默认在 120 秒内收敛。保存脱敏事件时间、请求 ID、断言、测试报告与审查记录。超时记失败并调查，禁止以手动同步替代推送验收。
- [ ] S2-05 核实运行时兼容性决议及目标环境构建结果，最终版本重新通过全部 S1 和 S2 用例，确认无跳过、无未解决的隔离或数据一致性故障。

**完成判定**　AC-01 至 AC-09 全部通过，且上述顺序证据、Mock 单元测试、HTTP 集成测试、真实 Gmail 端到端结果和 Supabase 多用户隔离证据全部齐备且通过，方可认定 MVP 完成。文档交付本身不代表实现或验收通过。

## 追加接口 · GET /api/v1/threads/{threadId}

要求 Bearer 业务 JWT，无请求体。threadId 为非空 Gmail 会话 ID（英数、下划线或连字符）。仅从 Supabase 读取当前账户已经同步的同会话邮件。只接受 §3.2 的 limit、cursor，排序及分页规则与 §3.2 相同，游标独立绑定当前账户和会话。

**200** 返回 `{ messages, nextCursor, hasMore }`，每条消息在 §3.2 全部列表字段基础上增加 `bodyPlain: string | null` 和 `bodyHtml: string | null`。纯文本优先，仅当其为 null 时自动回退至隔离的 HTML 视图。不得将 HTML 直接插入主页面。

沿用统一错误信封及认证错误。400 INVALID_REQUEST 表示参数错误，400 INVALID_CURSOR 表示游标无效或绑定不符，404 THREAD_NOT_FOUND 表示首屏无可见邮件（含跨账户），503 STORAGE_UNAVAILABLE 表示存储不可用。
