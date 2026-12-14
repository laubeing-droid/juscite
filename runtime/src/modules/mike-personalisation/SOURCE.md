## P12-W92 用户个性化

mike 20261206_克隆/mike，backend/src/modules/user/user.customInstructions.ts:16–115、user.responseStyle.ts:20 起。原许可 MIT，Copyright (c) 2026 Open Legal Products, Inc.。仓库根 LICENSE 原字节保留在 runtime/src/modules/mike-personalisation/LICENSE.txt，未检出根 NOTICE。仅移植至同目录 preferences.ts 的自定义指令长度、规范化、选项约束和按字段合并逻辑。保留 8000 上限，实现前先按原输入长度限制。原 verbosity/formatting/tone/language 改为施工单规定的 length/tone/format/riskExplanation，允许 null。原 user.routes.ts:389–476、user.profile.operations.ts:109–136 只核接口含义，沿既有 settings_kv 事务实现，不迁移账号、Supabase 或 Web 检索配置。

runtime/src/modules/settings-book.ts、server/http-server.ts、cli/serve-entry.ts、delegate/pi-delegate.ts 和 shell-source/src/renderer/src/components/{SettingsView.tsx,settings-sections.tsx,settings-section-personalisation.tsx} 自写接线。Pi 只在当次模型上下文里追加隔离的用户表达偏好，不写系统配置、工具策略或历史。A0582 仅按 cn-doc v0.3.17 SOUL.md:1–37 的卡片语义重新撰写中文示例，无许可不复制，不读取或创建用户人格文件。探针位置 probes/absorb-P12.suite.mjs 的 P12-W92 段。
