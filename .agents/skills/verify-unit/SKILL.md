---
name: verify-unit
description: 验证 VibeMail 当前原子化构建单元并只报告结果，适用于单元交付或提交前检查。
---

从 BUILD_SEQUENCE.md 和 CONTRACT.md 确定当前单元及允许范围，对照开始时的工作树区分已有修改。只检查，不修复、不暂存、不提交。

1. 执行 npx tsc --noEmit，记录退出码和类型错误。
2. 执行 npm test，记录退出码、通过、失败、跳过、待办数及失败信息。无测试或跳过、待办均不通过。
3. 执行 git diff --name-only、git diff --cached --name-only 和 git status --short -uall，列出变更，标记范围外文件。单列已确认的既有无关修改，不把它们纳入交付。

所有检查通过且没有意外变更时报告 UNIT VERIFIED，否则报告 UNIT FAILED 并逐项列出原因。区分 Mock 与真实集成结果。
