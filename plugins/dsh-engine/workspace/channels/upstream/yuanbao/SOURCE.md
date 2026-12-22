# P12-W81 / yuanbao (A1049)

- 来源仓库：`hermes-labs-plugins`
- 提交版本：`9ab596a4bf468598147b2545653811f64414abce`（补读源码 `hermes-labs-plugins-9ab596a4/yuanbao`）
- 许可证：**MIT**（原 `LICENSE`、`plugin.yaml`、`pyproject.toml`、`skills/`、`tests/` 原样保留于本目录）。
- 说明：整目录复制原闭包（`adapter.py`、`inbound_capacity.py`、`send_ack.py`、`tools.py`、`yuanbao_proto.py`、`yuanbao_media.py`、`yuanbao_sticker.py`、`ws_proxy.py`、`gateway_env.py`、`waiting.py` 等）；不搬原 AIAgent/gateway 调度。每账号独立进程隔离、多页成员查询、`send_ack` 双重判定、移除静默截断、逐件 `partial`、贴纸空参拒发与零自动私聊在 `../yuanbao.py` 与 `../yuanbao-tools.js` 装配。
- Python 依赖（由宿主 Python 环境提供，不进 npm `dependencies`）：`websockets`、`httpx`、`protobuf`（施工机当前环境均已安装）。
- 未验证边界：真实腾讯元宝「派」账号/在线 WS/COS 上传为 `NOT_RUN`。
