# P12-W12 element-templatesHybridSystem 指派/财产线索许可来源

- 来源仓库：`element-templatesHybridSystem`（`20261206_克隆/element-templatesHybridSystem`）
- 识别许可：**MIT**（原仓库根 `LICENSE` 逐字复制为本目录 `LICENSE.txt`）
- 参考/适配文件：
  - `backend/apps/contracts/services/assignment/lawyer_assignment_service.py`（差量同步与唯一主办 `is_primary`）
  - `backend/apps/contracts/models/party.py`（`ContractAssignment` 排序 `["-is_primary", "order"]`）
  - `backend/apps/client/models/property_clue.py`（五类线索 `bank/alipay/wechat/real_estate/other` 及同主体多条并存语义）
- 落点：`plugins/dsh-engine/cases/assignments.js`、`plugins/dsh-engine/cases/parties.js`
