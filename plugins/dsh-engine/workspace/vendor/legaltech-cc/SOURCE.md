# LegalTech CC 文件名适配

- 来源：juscite-LegalTechCC-261206-v1.4.1，随包快照中的 _support/tool/contract_app_server.py 第 104 行 _safe_filename。
- 适配：仅将 basename 与回退转成 JS，补除控制字符，保留扩展名。原 MIT 全文见 LICENSE.txt。
- 同源规则表读取与用户副本行为适配见 workspace/privacy-rules.js、privacy-control.js，来源为 _support/tool/contract_sensitive_detector.py:2542–2608、323–338。
