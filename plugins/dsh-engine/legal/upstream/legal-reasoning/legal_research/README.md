# upstream/legal-reasoning/legal_research — legal-reasoning 原件（P05-W07 复制）

来源：legal-reasoning 20261206_克隆 `backend/app/services/legal_research/`（补读源码「legal-reasoning纯算法原件」original/services/legal_research 同件）；无许可文件（未授予复制权）。逐字节照搬（schemas.py / errors.py / providers/pkulaw_schemas.py），零改动。

边界：纯函数——pydantic 模型 + pkulaw 响应字段映射 + 错误类型；无 FastAPI、无数据库、无 LLM、无网络。唯一进程入口是 `legal/providers/legal-reasoning-worker.py`（标准 IO JSON worker，不联网/不存数据库/不加载原服务 __init__）。登记详见同上游根 `SOURCE.md` 与 `plugins/dsh-engine/PROVENANCE.md` 本包节。
