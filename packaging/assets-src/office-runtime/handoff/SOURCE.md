# P13-W181 交接校验依赖
2026-12-14 从已随仓保存的 packaging/pip-wheels 原轮子静态解压至 py311-site。仅在 handoff.py 中按随包 CPython 3.11 的安装根定位。Windows x64，五项均为 MIT，原文与原元数据保留在各自 dist-info/licenses 内。依赖树为 jsonschema 依赖 attrs、jsonschema-specifications、referencing、rpds-py，其中 referencing 另需已安装的 typing_extensions 4.16.0。产品仅加载本地固定 schema，不接受任意 schema、YAML 或远程引用。

- attrs-26.1.0-py3-none-any.whl SHA-256 c647aa4a12dfbad9333ca4e71fe62ddc36f4e63b2d260a37a8b83d2f043ac309
- jsonschema-4.26.0-py3-none-any.whl SHA-256 d489f15263b8d200f8387e64b4c3a75f06629559fb73deb8fdfb525f2dab50ce
- jsonschema_specifications-2025.9.1-py3-none-any.whl SHA-256 98802fee3a11ee76ecaca44429fda8a41bff98b00a0f2838151b113f210cc6fe
- referencing-0.37.0-py3-none-any.whl SHA-256 381329a9f99628c9069361716891d34ad94af76e461dcb0335825aecc7692231
- rpds_py-2026.9.1-cp311-cp311-win_amd64.whl SHA-256 ce4d4f52e2a4324396caddbd45a97d8d7be5f42edd25d2355282a9c34f9b2f7f
