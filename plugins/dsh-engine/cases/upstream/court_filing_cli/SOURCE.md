# SOURCE — court_filing_cli

- 来源仓库：`case-board`（`case-ref/20261206_克隆/case-board`）
- 原路径：`standalone/court_filing_cli/`
- 许可证：**PolyForm Noncommercial License 1.0.0**（非商业许可；原仓根 `LICENSE` 已逐字节复制为本目录 `LICENSE.txt`）
- 必需声明（Required Notice）：`Copyright © 2026 江苏case-ref(无锡)律师事务所 · case-ref (https://lawtools.top)`
- **禁止**将本目录或衍生文件改标为 MIT 或其他宽许可；商业用途须事先取得版权人书面商业授权。
- 本目录内原 CLI 的三处固定适配（对应 P11-W55 / A0422）：
  1. `cli.py`：新增 `--credentials-stdin`（经 stdin JSON 传入账号与密码，不进 argv / 日志 / JSONL `cli.params` 事件）；新增 `--fixture <json>` 离线合成站点模式，供无网环境完整验证民事/执行多当事人多材料、上传失败/缺槽位/未到 preview 非零退出、两轮验证码握手与旧答案拒收、签章调用计数为 0、preview 保持与人工确认语义。
  2. `captcha_manual.py` & `captcha_recognizer.py`：日志中移除验证码答案明文（禁止 `answer=%s`）；严格校验 `task_id` + `round` 且丢弃跨轮旧答案；`AutoDegradingRecognizer` 捕获 `ddddocr` `ImportError` 并无崩溃降级至纯人工模式。
  3. `sites/court_zxfw_filing/filing_steps.py`：找不到上传槽位或上传重试失败时抛出 `RuntimeError` 停在该步并以非零码退出（禁止仅打日志后继续推进）；移除自动选择首个邮寄送达地址与首个签名卡片并自动引入签章的逻辑，改为仅在显式人工确认标志存在时才执行，默认签章调用计数为 0。
