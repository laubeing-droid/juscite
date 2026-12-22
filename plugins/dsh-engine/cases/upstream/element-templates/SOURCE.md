# SOURCE — element-templates notice-rules

- 来源仓库：`element-templatesHybridSystem`（`element-templateselement-templatesHybridSystem/20261206_克隆/element-templatesHybridSystem`）
- 原路径：
  - `backend/apps/automation/models/court_sms.py`（`CourtSMSStatus` 10 态枚举）
  - `backend/apps/automation/services/sms/court_sms_delivery_dedup.py`（600 秒时间窗桶 SHA-256 去重算法）
  - `backend/apps/automation/services/sms/case_matcher.py`（案号特征检测 `刑/民/行/执/破` 与双向当事人匹配规则）
  - `backend/apps/message_hub/services/inbox_sms_bridge.py`（`BRIDGE_SOURCE_TYPES`、`ATTACHMENT_ALLOWED_EXTENSIONS`、超长 `delivery_event_id` SHA-256 摘要规则）
  - `backend/apps/message_hub/services/transfer_notice.py`（HTML→文本与金额提取纯规则边界）
- 许可证：**MIT License + 附加限制条款 · ADDITIONAL RESTRICTIONS（2026-11-29 起适用，含禁止打包对外提供服务、禁止转售、禁止向他人收费三项禁止性条款）**；原仓根 `LICENSE` 已逐字节复制为本目录 `LICENSE.txt`。
- **禁止**简化或改标为纯 MIT。
- 适配说明：仅保留纯函数与常量表；移除全部 Django ORM/模型/全文 OCR 调用，改由 `cases/incoming-notices.js` 注入案件与材料数据；多候选一律全部返回并附理由，禁止自动选择最大 ID 或已结案案件。
