# openssl 随包目录来源（P01-W53）

- 来源：本机 Git for Windows 发行版自带的 OpenSSL 命令行工具（MSYS2 二进制再分发）。
- 版本：OpenSSL 3.5.9 29 Sep 2026（`openssl version` 实测输出）。
- 复制时间：2026-12-10。
- 仅 `cms` 子命令被 `plugins/dsh-engine/cases/mail-worker.py` 使用（S/MIME SignedData 解包）。

## 文件清单与原路径

| 目标文件 | 原路径（Git 发行版） | SHA-256 |
|---|---|---|
| openssl.exe | `<Git>/usr/bin/openssl.exe` | 6e6a931dbf6029e3033c26f40fbda7e191ed84576d50aa9c3fee0471e94fd62b |
| msys-crypto-3.dll | `<Git>/usr/bin/msys-crypto-3.dll` | aab8ecfcd2cc741057df33f97438bcefc5626e7cde8a20b6db27e996d478f9e4 |
| msys-ssl-3.dll | `<Git>/usr/bin/msys-ssl-3.dll` | 18bb7065eb6d8a1fb33604a9f4164c145853298e3be22ca08a16e5dbf39da8fb |
| msys-2.0.dll | `<Git>/usr/bin/msys-2.0.dll` | 2a89b7c31b323c42e2fb37900af087aeb27417694e630a210bc75b0369410bc7 |
| openssl.cnf | `<Git>/usr/ssl/openssl.cnf` | e4c87d84d4650c39a0163544a4107842b2ca42487cb61ba570b03b011275d6c3 |
| LICENSE.txt | `<Git>/usr/share/licenses/libopenssl/LICENSE.txt` | 7d5450cb2d142651b8afa315b5f238efc805dad827d91ba367d8516bc9d49e7a |

`<Git>` = 本机 Git for Windows 安装目录（构建时从固定源复制并记录来源；产品运行不引用用户 Git 绝对路径）。

- 依赖闭包经 `ldd openssl.exe` 实测：openssl.exe → msys-crypto-3.dll、msys-ssl-3.dll、msys-2.0.dll（msys-crypto-3.dll/msys-ssl-3.dll → msys-2.0.dll），无其他非系统依赖；干净 PATH（仅 System32）下 `openssl.exe version` 实测可用。
- openssl.cnf 随目录保留：`openssl req` 合成证书（探针/构建期样本合成）须以 `OPENSSL_CONF=<本目录>/openssl.cnf` 指定；`cms -verify`（mail-worker 生产路径）在干净环境实测不需要该配置。
- 许可：OpenSSL 3.x 自 3.0 起按 Apache License 2.0 授权；LICENSE.txt 为发行版随附许可文本原样复制，随目录保留。
