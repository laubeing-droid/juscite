## P13-W20 · 2026-12-14

case-access-ref，获准本机 20261206 快照 fdb81bc0e66b3a8cfbe4437eab07287b769def8a，GNU AGPL-3.0，许可原文见 cases/upstream/prism/LICENSE.txt。backend/src/modules/ai/usagePolicy.ts 全件转 cases/upstream/prism/usagePolicy.mjs，仅剥类型及转构造器属性，保留 UsagePolicyError、ReviewUsageBudget、UsagePolicyService 和 mapWithConcurrency；追加 createUsagePolicy 以恢复审查预算快照，按回合回执收敛预留。backend/src/jobs/{repository,enqueue,types,workerRuntime}.ts 的幂等入队、单次租约、续约、过期恢复和有界失败处理转写为 cases/jobs-lease.js 及 contract-reviews.js，改用原 cases 主库 SQLite 短事务和受控 Pi 回合。审查步骤同案保存，保留人工续跑，未复制跨域队列框架或新建模型执行器；客户端沿原审查入口显示状态。未迁移其余 owner 的作业，未更改原许可。
