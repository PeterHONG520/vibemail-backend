# VibeMail Glass 本地预览

在仓库根目录启动静态服务器，访问 [演示邮箱](http://127.0.0.1:48763/glass/)。需要现代浏览器，支持原生 ES 模块、Popover、dialog 和容器查询。原有根路径与 OAuth 回调仍用于获取 API 令牌。

```sh
python3 -m http.server 48763 --bind 127.0.0.1 --directory public
```

点击 Continue with Google 进入样例邮箱。此入口不请求 Google 授权。收信、写信、草稿、标签操作均在内存中演示，刷新或退出会还原样例。请勿输入真实邮件或凭据。布局与外观分别保存在浏览器的 `vm-layout` 与 `vm-settings`。附件入口禁用。View in Gmail 使用样例 ID 拼接外链，无法定位真实邮件。

## 验证路径

- 第一封邮件包含三条消息，最新消息有纯文本和 HTML。第二封仅有 HTML。可检查切换、沙箱、回复、弹窗与草稿。
- Inbox 初始 58 条，可在底部加载第二页。按 ? 查看快捷键，按 / 搜索。开启浏览器离线模拟后点击刷新或发送可验证内联错误，恢复网络后点 Try again。
- 在另一终端运行以下命令做端到端冒烟检查。需要 Node、npm 和 Chrome。测试使用独立的 Playwright 临时环境，不修改后端依赖或锁文件。可在脚本名后追加本地页面 URL。

```sh
npm exec --yes --package=playwright -- sh -c 'NODE_PATH="$(dirname "$(dirname "$(command -v playwright)")")" node tests/glass-smoke.cjs'
```

## 代码位置

`public/glass/index.html` 加载原生模块。外壳、分栏与设置由 app、layout、preferences 和 shell.css 管理。list、reader、compose 分别负责列表、阅读和写信。样例数据在 lib/sample-data.js。assets 内含 JetBrains Mono 拉丁可变字体（@fontsource-variable/jetbrains-mono 6.0.1）、Lucide SVG 子集（lucide-static 1.96.0）和对应许可。

## Phase 2 对接前

[设计规范](VIBEMAIL_DESIGN.md) 描述多收件人发送。当前 [接口契约](../CONTRACT.md) 第 3.3 节规定 `POST /api/v1/messages/send`，要求单收件人、非空正文及幂等键。接入前需统一契约与交互，不能把本地模拟发送视为投递成功。页面当前使用限制网络请求的 CSP，接入时需按真实 API 范围调整。
