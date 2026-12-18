# office-runtime/addons/legal-reasoning — P04-W06 纯算法离线闭包来源登记

| 来源 | 许可 | 取材方式 | 落点 |
|---|---|---|---|
| legal-reasoning / legal-reasoning纯算法原件（20261206 克隆 `backend/app/services/legal_reasoning` 原件备存 `补读源码/legal-reasoning纯算法原件`） | 无许可文件（未授予复制权；业主已授权照搬后适配，不标 MIT/宽许可） | 整目录复制 | `py311-site/`（pydantic 离线闭包）与 `wheels/`（四 wheel 存档） |

## 明细

- `py311-site/`：`补读源码/legal-reasoning纯算法原件/py311-site` 整目录复制，包含
  pydantic 2.10.4、pydantic_core 2.27.2、annotated_types 0.8.0、typing_extensions 4.16.0
  的完整离线 Python 3.11 win_amd64 闭包（含 `_pydantic_core.cp311-win_amd64.pyd`）。
  拷贝时仅排除源目录内的 `__pycache__` 缓存目录（正本树缓存纪律），其余文件逐字节保留；
  各 wheel 自带 `*.dist-info/licenses`（MIT/PSF 等原许可）原样保留。
- `wheels/`：`补读源码/legal-reasoning纯算法原件/win-py311-wheels` 下四个 wheel 原样存档：
  - `annotated_types-0.8.0-py3-none-any.whl`
  - `pydantic-2.10.4-py3-none-any.whl`
  - `pydantic_core-2.27.2-cp311-cp311-win_amd64.whl`
  - `typing_extensions-4.16.0-py3-none-any.whl`
- 许可：来源仓库无 LICENSE 文件＝未授予复制权——对外分发前须自有授权或另获授权；
  本目录不设 `LICENSE.txt`（无原件可迁），不得标 MIT 或其他宽许可。本包仅对 pure worker
  进程注入 `sys.path`（`legal-reasoning_ADDON_SITE`），不改 Office/OCR 共享 Python 环境与全局
  site-packages；worker 不联网、不读数据库、不调用模型。
- 消费面：`plugins/dsh-engine/cases/analysis-worker.py` 的 JSONL `validate` / `filter_claims`
  op，由 `plugins/dsh-engine/cases/case-analysis.js` 的 `runPureWorker` 调用；结构检查
  不等于法律正确性（输出恒标 `structuralOnly: true`）。
