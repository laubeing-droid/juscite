# upstream/legal-reasoning/case_comparison — legal-reasoning 原件（P05-W07 复制，P05-W60 消费）

来源：legal-reasoning 20261206_克隆 `backend/app/services/case_comparison/`（补读源码「legal-reasoning纯算法原件」original/services/case_comparison 同件）；无许可文件（未授予复制权）。逐字节照搬（schemas.py / validator.py / prompts.py / errors.py），零改动。

边界：纯函数——pydantic 模型 + 类案比较结果结构校验（逐字段不可变原文/状态规则原样保留）+ 固定免责声明常量；无 FastAPI、无数据库、无 LLM、无网络。唯一进程入口是 `legal/providers/legal-reasoning-worker.py`（validate-comparison 模式；不联网/不存数据库/不加载原服务 __init__）。登记详见同上游根 `SOURCE.md` 与 `plugins/dsh-engine/PROVENANCE.md` 本包节。
