# upstream/legal-reasoning — legal-reasoning 纯算法原件（P05-W07）来源登记

| 来源仓库 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| legal-reasoning（20261206_克隆 `<local>/1.法律工作区\竞品情报工作区\产品\juscite线\2-观察\legal-reasoning\20261206_克隆\legal-reasoning`）＋ 补读源码「legal-reasoning纯算法原件」`original/services/` | 无许可文件（未授予复制权；照搬须自有授权或另获授权） | 取复制原件（逐字节照搬，`cmp` 实测七件 IDENTICAL） | `legal_research/schemas.py`、`legal_research/errors.py`、`legal_research/providers/pkulaw_schemas.py`、`case_comparison/{schemas.py,validator.py,prompts.py,errors.py}`（保原相对目录） |

## 明细

- 七件 .py 均为上游原件逐字节复制，本包零改动；相对导入（`..errors`／`..schemas`）靠原相对目录结构 + PEP 420 命名空间包解析（未复制原服务 `__init__.py`，worker 不加载原服务初始化链）。
- 纯函数边界：只含 pydantic 模型/校验/映射纯函数——无 FastAPI、无数据库、无 LLM 调用、无网络 IO；唯一进程入口是同包 `legal/providers/legal-reasoning-worker.py`（标准 IO JSON worker，不联网/不存库）。
- ID 边界由 int→稳定 str 的折算发生在 worker 输出边界（`legal-reasoning-worker.py`），不在本目录原件上改。
- 许可义务：来源仓库无许可文件＝未授予复制权——对外分发前须自有授权或另获授权；本目录不得标成 MIT 或其他宽许可（plugins/dsh-engine/PROVENANCE.md 本包节同记）。
- 依赖：pydantic v2（随包分发沿 `packaging/pip-wheels` 同一份；P04-W06 负责受管解释器与 wheels 接线）。

## 消费面

- `parse-source`（P05-W07 本包）：`legal_research/providers/pkulaw_schemas.py` 的 `load_builtin_pkulaw_contract()` 四函数 + `to_provider_source`（338 行字段映射原样用，JS 不重写）。
- `validate-comparison`（P05-W60 消费）：`case_comparison/validator.py` 的 `validate_comparison` + `prompts.DISCLAIMER` + `schemas.CaseComparisonResponse`。
