# 仓库贡献指南

## 项目是什么

VibeMail Engine 是一个数据解放同步引擎，通过 OAuth 2.0 授权将 Gmail 邮件同步到 Supabase，在 `/api/v1` 下提供客户端 REST API，部署到 Vercel 无服务器函数。

## 技术栈

Node.js 20、TypeScript 严格模式、`googleapis`、Supabase JS 客户端（`@supabase/supabase-js`）、Jest、Supertest 和 Vercel。

## 双会话架构

| 会话 | 分支 | 负责目录 |
|---|---|---|
| 服务器逻辑 | `main` | `src/`、`api/`，包括 `src/db/` |
| 数据库模式 | `schema` | `migrations/`、`types/` |

## 顺序规则

先交付服务器逻辑，在对应提交上运行完整的 `npm test`，记录提交 SHA、退出码和测试报告。只有退出码为 0 且全部测试通过、无跳过或待办，才能审查数据库模式，审查通过后才能将 `schema` 合并到 `main`。

## 禁止事项

- 禁止使用 TypeScript 的 `any` 类型。对未知输入使用 `unknown` 并先校验类型。
- 禁止轮询 Gmail API 获取新消息。通过 Pub/Sub 推送 Webhook 触发增量同步。
- 禁止明文存储 OAuth 令牌。使用 AES-256-GCM 加密后再持久化。
- 禁止绕过 `googleapis` OAuth2 客户端调用 Gmail API。由该客户端自动刷新令牌，并通过监听器持久化更新。
- 禁止数据库模式会话写入 `src/db/`。
- 禁止在服务器逻辑的 `npm test` 以 0 退出之前合并数据库模式会话。
- 禁止硬编码凭据。

## 项目结构

在包含 `package.json` 的目录中执行命令。先阅读[项目契约](CONTRACT.md)，了解接口行为、数据映射和验收标准。按照[构建顺序](BUILD_SEQUENCE.md)逐项开发，每个单元验证通过后再进入下一项。

- `api/` 存放 Vercel 的 HTTP 函数入口。
- `src/` 存放邮件服务商接口、Gmail 适配器、同步和数据持久化逻辑。
- `tests/` 存放测试套件和脱敏后的测试数据。
- `docs/` 存放补充文档。

## 开发命令

- `npm ci` 按锁文件安装依赖。
- `npm run typecheck` 检查 TypeScript 类型，不生成文件。
- `npm run build` 将 `src/` 与 `api/` 编译到 `dist/`，对应配置使用仓库根目录作为 `rootDir`。
- `npm test` 串行运行 Jest 测试。在命令末尾追加 `-- tests/environment.test.ts` 可单独运行该套件。
- `npx vercel dev` 在接口实现后启动本地预览。

## 编码约定

- 所有错误响应统一使用 [CONTRACT.md](CONTRACT.md) 定义的错误信封（Error envelope）。
- 所有列表端点使用游标分页。
- 所有客户端端点使用 `/api/v1` 基础路径。除 OAuth 回调外，所有端点均要求 `Authorization: Bearer <JWT>`。客户端使用后端签发的 JWT。
- Pub/Sub 推送使用独立路径 `POST /webhook/gmail`，不加 `/api/v1` 前缀。验证 Google 签发的 OIDC JWT，拒绝客户端业务 JWT。

**契约冲突待解决**　现有契约与环境模板仍使用 `/api/v1/webhooks/gmail`。切换路径时须同步更新推送地址和 OIDC audience。现有 `/oauth/start` 与 `/oauth/token` 用于获取首个业务 JWT，若要求预先持有该 JWT，首次登录将无法完成。实现前须明确这两个辅助端点的认证方式。

启用 TypeScript 严格模式，使用两个空格缩进、单引号和行尾分号。类型和接口使用大驼峰命名（PascalCase），函数和 API 字段使用小驼峰命名（camelCase），数据库列名使用小写下划线格式（snake_case）。在适配器中完成字段转换。项目暂未配置自动格式化或代码风格检查工具。

## 测试与构建顺序

测试文件命名为 `*.test.ts` 或 `*.spec.ts`。使用 Jest 和 ts-jest 运行单元测试，使用 Supertest 验证 HTTP 响应。测试应覆盖成功响应、类型化错误、账户隔离和重复通知。

第 1–7 个单元使用模拟依赖验证服务器逻辑，包括 Watch 续期路由。第一阶段须交付服务器逻辑，并记录全部测试通过的结果，之后才可审查或合并数据库模式变更。第 8 个单元使用隔离的真实 Supabase 测试数据和真实 Gmail 测试账户，Gmail API 调用可使用测试替身。最终验收要求零失败、零跳过、零待办。项目暂未设置测试覆盖率百分比门槛。

## 提交与合并请求

沿用首次提交的 `类型: 摘要` 格式，例如 `feat: 定义邮件服务商接口`。每次提交应能独立审查。合并请求（PR）须注明构建单元，关联相关问题和验收条目，并附上验证命令与脱敏后的结果。

## 安全与配置

参照 `.env.example` 配置本地环境，将密钥保存在 Git 忽略的 `.env` 文件中。禁止提交凭据。日志和合并请求的验证材料中不得包含令牌、邮箱地址或邮件正文。

Vercel Cron 续期路由 `GET /api/cron/renew-watch` 使用独立 `CRON_SECRET`，不可复用 JWT、Google 或 Supabase 密钥。生产环境必须配置该随机密钥。

## 部署后验证

启用 Vercel 与 GitHub 的部署状态同步，在 GitHub Actions Secrets 中设置 `VIBEMAIL_PRODUCTION_URL`（生产站点的 HTTPS 根地址，不含路径）。当 `vercel[bot]` 报告 `Production` 部署成功时，`.github/workflows/post-deploy.yml` 自动验证匿名消息列表返回 401 和 `AUTH_REQUIRED`，并检查 OAuth 入口是否重定向至 Google。检查不跟随跳转，不需要账户令牌。

在 Actions 中核对部署提交和验证结果。检查失败时查看对应步骤，禁止将跳过的任务视为通过。该检查只验证生产域名上的公开行为，不能替代真实账户验收。若需外部触发，由已有 CI 或服务接收并验证 Webhook，相关 URL 和令牌仅存入 CI Secrets。
