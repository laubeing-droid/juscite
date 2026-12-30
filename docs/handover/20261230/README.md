# Juscite 0.9.0 发布前审计

这份记录服务于内部试装和主线收束。保留旧检查的结论，未发版、未改项目或上游许可证。正式发版和真实敏感案件投入仍有下列阻断项。Windows 构建位置和下载校验值见[安装回执](WINDOWS.md)。本目录仅留可复查的清单、摘要、合成测试记录和复验代码。

## 发生了什么

- 原始 [52535576924](https://github.com/laubeing-droid/juscite/actions/runs/52535576924) 以旧作者机的 10,626 条期望检查独立构建。3,705 条路径缺失，2,586 条同路径字节不同，3,641 条新增。6,921 是旧文件集与实测同路径项数，连同新增共观测 10,562 条。原始[逐路径表](windows/52535576924/original.tsv)和[来源表](windows/52535576924/path-proof.tsv)完整保留。
- 注册域由 14 个合为 9 个，五组入口和模块改归知识、案件、法律与工作区。冻结清单还记录合并前的路径、旧渲染器和暂存产物。功能迁移确实影响文件归属，另有配置继承、长路径、遗漏依赖、桌面下载和界面交互等独立问题。上轮实际修复和失败历史见[交接报告](../20261229/WINDOWS-CANDIDATE-2883C6F5.md)。保留旧用户配置的迁移与禁用测试，并单独验安装目录字节和业务回读。
- laubeing-droid 在 6f7aed19 提交的历史清单 SHA-256 仍为 `16de1967a78fac3290bf14b01369264ae5caa0c57f95ac11f513f33dac3c649f`。对应入口是 tools/verify.ps1 对 packaging/out/app-dir 的六个固定文件和三个目录取样。历史机器确切 OS、当时完整构建命令及 asar-src 未存档，版本号相同不足以证明为同一构建。旧政策脚本与视频提示词的混合换行字节已分别重现，旧 app.asar 原件仍未取得。详见[三件取证及复现命令](historical/README.md)。
- 本轮从 cf1970d1 接手。首轮 [e17a39ce](windows/52672851984.txt) 和第二轮 [bc641016](windows/52675259616.txt) 均未达到内部交付要求。更新 Mammoth 时覆盖了项目使用 @xmldom/xmldom 的适配器，导致 #188 原正常 DOCX 回执变为 unread。上游包的作者字段又触发整包身份检查。这两轮禁止封装安装候选。第二轮加测还发现短路径被误拒。[原失败提取](windows/52680317221.txt)和[定向复跑](windows/52680985047.txt)分别留存。
- a48ffe66 恢复解析器绑定、XML 类型和错误回调。Windows 临时路径存在短名时，逐层比对文件标识，拒绝越界、符号链接和目录联接。相同 Windows runner 上旧判断明确拒绝了有效短名。正常合同的正文与表格、损坏文件拒绝、原 P01-W60、原合规探针和边界测试均通过。3865b45a 将工作器运行清单和开发元数据分开，原作者保存在 UPSTREAM.md，原 LICENSE 随包。原品牌扫描器未改。[两次违规与修复后扫描](local/identity/)可查。
- 14 到 9 迁移与 #144 计算器计数是两件事。#144 原文允许按需增删。旧 13 按钮失败见 [52576078492](https://github.com/laubeing-droid/juscite/actions/runs/52576078492)。现有回归逐项检查注册、到达、输入、结果、依据和 XLSX，保留禁用、扩展与审批路径。原 #126 本轮 [80/82](local/probe-126-calculators.2.txt)，缺 23 例导致原始组及 75 例合并对拍均失败。点击和导出通过不能替代数值对拍或法律判断。

## 安全、隐私与依赖

1. 两份 rules-store 同步拒绝黑白名单冲突，修复表格表头搜索行数输入。负向复现、冲突和无效行检查及原 CLI 16 项汇总在 [local](local/)。先前红灯仍在。拒绝明文存储失败时不降级写出。备份与恢复 12 项包括真实 ZIP、配置再次净化和来源文件。
2. 飞行模式重开后原网络信号未中止，受阻模型任务曾被报成完成。bc641016 在构造时恢复取消状态，并在请求所属信号上检查中止，断网后重连也不能让旧请求恢复。实测本地服务鉴权、Host、穿越等 30 项，秘密值重建 24 项，现行隐私协议 26 项，Electron 和运行时开关 21 项通过。未验证真实模型提供商、人工签批、签名交付或人工脱敏质量。
3. 原 #175 控制及作用域探针和 #164 作业清单探针仍为红灯。前者夹具未声明当前工作区注入的 modelText，另有旧审阅字段和错误返回契约。后者枚举缺 history、schedule、scoped-export 三个已实现路由。保持原断言。[当前作用域补测](local/current-scope.txt)验证非法表达式拒写、双案件隔离、快照、拒绝越权和 DB/WAL 无四个测试明文标识。它只覆盖这些场景。Linux 上 P10 的 Windows Python 和 P13-W05 系统密钥不可用的失败也单列，Windows 结果见新回执。
4. 本次更新 Tiptap 3.30.5、Mammoth 1.12.3、工作器 adm-zip 0.6.1、Hono 与 MemOS semver 等。按现有顶层登记清退已修的三项，未增加豁免。[npm 审计原始 JSON](security/)中，runtime 报告由 23 项变为 7 项，其中高危 6 项。cases 由 14 项变为 0 项。MemOS 由 8 项变为 6 项，其中高危 3 项。这里按每个依赖树的 npm 报告计，含传递影响，不能相加当独立漏洞数。顶层扫描只显示 adm-zip 和 sharp，不能覆盖完整安装面。安装件关联见 [installed.tsv](security/installed.tsv)。模型链中的其他 adm-zip、sharp/libvips 和 protobufjs 等仍有风险。未用宽泛依赖覆盖改变模型原生库。
5. 两份第三方声明已按路径补齐离线 wheel，保留原授权文本。见[再分发检查](licenses/README.md)和[本轮安装复核](licenses/current/summary.json)。FFmpeg 二进制标记为 n9.0.2-57-gd838f9f9ae-20261113，对应上游 d838f9f9aeb0e09b4d068e2af20a46a12640696f。可见 version3 构建标志，未见 enable-gpl 或 enable-nonfree。缺精确构建及依赖对应源码的完整证明。六件虚构演示材料缺对外再分发依据，另有原生组件、工具声明及 B10 风险。禁止将本轮试装件作为公开分发包。

## 外部缺件及复验

- N-1 未跑。本轮生成试装件前查 GitHub Release、标签均为零，104 份 Actions 产物最大约 7 MB，未查到上一版安装器。Git 历史、LFS 及本机未找到可核验原件。取回有来源和校验值的上一正式版 NSIS 后，在干净快照用同一普通账户安装，创建合成工作区、案件、文书、插件启停及用户设置，关机重开并留原件、配置与文件摘要。退出旧版后在原目录用新安装器执行 /S --updated，核对重启时迁移、附件内容、文书历史、配置和凭据读取，再做一次重开与卸载。另保留原快照测回退。同版覆盖与旧插件配置迁移不能证明跨版升级。
- B9 需在受控副本恢复真实 docs/internal/HANDOFF.md、VERIFICATION.md 和相应改进记录、原分发物和锚点，执行 `GATES_FULL=1 node probes/probe-b9-consistency.mjs`。勿将内部原件提交公开仓库。
- Word/WPS 需授权的 Windows 桌面和独立 Word.Application、KWPS.Application。运行 `node probes/probe-b6-g6-rich-copy.mjs`，确认 Word 预检为 standalone_word，核对两种办公软件各自的全文和选段粘贴及真实律所模板。兼容代理、剪贴板结构或脚本自测均不能替代。
- #104 与 #126 中未取到对拍原件。恢复 `docs/absorption/104-calc-domain/对拍基准-v1.json` 后执行 `node probes/probe-126-calculators.mjs`。原 23 项和扩展合并 75 项均需独立预期。不得从产品输出反制答案。
