# P12-W81 / qqbot_agent_sdk (A1048)

- 来源仓库：`https://github.com/tencent-connect/qqbot-agent-sdk`
- 提交版本：`6163b5dc979a2f12379b1916805009075008c3c3`（补读源码 `qqbot-agent-sdk-6163b5dc`）
- 许可证：**MIT**（原 `LICENSE` 与 `SOURCE.json` 原样保留于本目录）。
- 说明：作为 QQ 官方机器人独立协议 SDK 明确替代源整目录复制（含原 `tests/` 与相对导入），未改写原协议实现；运行时宿主装配与幂等/分块/按钮核验在 `../qqbot.py` 完成。
- Python 依赖（由宿主 Python 环境提供，不进 npm `dependencies`）：`aiohttp`、`httpx`、`cryptography`、`pytest`（施工机当前环境均已安装）。
- 未验证边界：真实 QQ 开放平台扫码/机器人账号/在线收发为 `NOT_RUN`。
