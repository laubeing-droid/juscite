# 验证范围与当前限制

本页集中说明Juscite0.4.0的证据适用范围。功能可用、合成测试、法律正确性和生产验收是不同结论，各套分母独立，不合成一个总通过数。

## 本次更新候选

本轮除公开文档外，还固定PDF.js为5.4.296，并将DOMPurify更新为3.5.1，移除本轮已确认的高危告警。此前R6b的60样本和模型测试只属于原已测快照，不能宣称当前依赖与产品字节未变，也不能自动成为新候选实测。

本轮全仓审计状态为 **PARTIAL**。自有项目文档的相对链接已修复，但随包 `legal-memo-generator` 缺8个资源或脚本，`trademark-assistant` 参考文档缺73张图；两者仍可被发现和载入，不能据此认为技能已完整可执行。另有2项第三方许可文本中的交叉引用缺件，保留原始声明待核，不补造或删除原文。通用审计器仅返回前100条文档问题，不能把该明细当全仓问题总数。

| 本次候选项目 | 当前记录 |
|---|---|
| 产品、文档与依赖输入 | [bf785dc2](https://github.com/laubeing-droid/juscite/commit/bf785dc284bc4e504775ee4f9929b920524da3ea)；后续文档、探针与校验锚同步见Git历史，不改变本表产品字节 |
| NSIS | 532571096 B；SHA-256 `65394d83c76ff4c09325a9bcc553c79c297ddb52e4051c1e344d645746bbd1b9` |
| 便携ZIP | 650531253 B；SHA-256 `861e8b535bf4113465c2001e4c20e825c116ddce404d16e881b276cf6a93c56b` |
| ASAR | 78343319 B；SHA-256 `e564c231506865c154083d57683661411b75c14c70cab0b281d47cf09d72b92f` |
| 依赖审计 | 三个npm工作区按high门槛均exit0；runtime/repack为0，shell仍有1中危、3低危，不称全0；不等于全部Python或原生二进制CVE认证 |
| PDF、Mermaid受影响回归 | 正常EXE [preview](../probes/probe-candidate-preview-ui.mjs) 7/7；中文PDF页面、文字层及字体/CMap、真实聊天Mermaid和页面异常检查通过，仅合成正常场景，不是全面XSS证明 |
| Markdown源码回归 | [StreamdownAssistant](../shell-source/src/renderer/src/components/chat/StreamdownAssistant.test.ts)及[StreamdownCode](../shell-source/src/renderer/src/components/chat/StreamdownCode.test.ts)两文件共20/20 |
| 装配与实解 | 本轮前9步＋恢复后8步合成17；实解ZIP exit0、46265文件/1655791641 B，文件名及大小与装配树一致，关键件与7个P README同源 |
| 普通核验与ABI | 更新合法基线后普通核验3/3、7818文件；最终实解EXE的SQLite原生ABI通过；禁止TestRun |
| FULL | 本轮5/5、exit0，显式GATES_FULL=1，无skip |
| 正常EXE设置与隐私 | [native](../probes/probe-candidate-native-ui.mjs)第二轮完整41/41、exit0、自有残留0；首轮25通过/1失败/15未运行保留，见下述条件 |

首次all命令外层在900秒到期，前9步通过；资产第10步后继实际失败（缺155、失配0）。核实已准入正本未变后，恢复后8步在独立候选树完成：repair恢复缺件并全量核验21272件，缺失/失配/硬多余0；安装器、ZIP及后继步骤全部通过。不把分段合成改写成一次17全跑成功。新装配与只读核验的参数区别见[组装手册](construction-playbook.md)。

Native首轮已从正常管理页点击检查，引擎就绪请求约30082毫秒返回503；raw脚本未把等待超时登记为FAIL而输出25通过/0失败/16未运行，按原计划应为25通过/1失败/15未运行，原日志不改。随后一次独立C临时资料根的同包doctor诊断3961毫秒退出0，第二轮保持原D合成资料根布局、41项与30秒预算完整通过；两轮均正常关闭且自有进程残留0。第二轮是在该诊断之后执行，不能证明首轮原因是缓存、盘符或某个具体内部阶段；根因仍UNKNOWN，不称冷态稳定通过。

秘密检查使用内置规则与人工上下文复核：稳定可达888提交基线，当前137与历史266共403条命中全部重定位，未确认真实秘密、未解命中0；本轮新增提交差集在推送前另核。它不证明所有未覆盖秘密类型、二进制或ignored文件安全。

产品版本以 [stack-lock](../tools/stack-lock.json)为准。构建输入、分发件和验证范围变化时在本页更新，README仅作摘要。

## 已完成的R6b基线验证

以下为2026-12-05已测快照。公开源码检查点为 [52601131](https://github.com/laubeing-droid/juscite/commit/526011312af14ca4338373f7ecf85bba1a505599)，产品构建与后续测试/元数据提交分开；该历史基线便携ZIP的SHA-256为 `6a0977e6fc86f0766e565a84baccf15962f6951fe6d08ab359353f721e4f229d`，不是本轮待封装新ZIP的身份。

| 独立范围 | 已测结果 | 说明与公开探针 |
|---|---:|---|
| 正常EXE账户链 | 35/35 | 五表单、恢复码、TOTP、会话撤销及提权；[access](../probes/probe-candidate-access-ui.mjs) |
| 正常EXE业务链 | 94/94 | 原76、S165六场景、新增12场景；[business](../probes/probe-candidate-business-ui.mjs) |
| 正常EXE设置与隐私 | 41/41 | 39基础加MCP/技能2；[native](../probes/probe-candidate-native-ui.mjs) |
| 首页、期限、庭期与来源跟进 | 15/15 | 实际法条/政策回链及导航；[followup](../probes/probe-candidate-followup-ui.mjs) |
| 本机文档OCR | 8/8 | 合成图/扫描PDF、拒绝、取消和人审建档；[OCR](../probes/probe-candidate-intake-ocr-ui.mjs) |
| 真实OS图片粘贴 | 4/4 | trusted粘贴、真实Pi图像请求、人工确认后唯一建案；与OCR8不同 |
| 原生引擎目录选择与复核 | 20/20 | 实际picker、重连、doctor、文字/视觉、未签拒领及取消；[local privacy](../probes/probe-candidate-local-privacy-ui.mjs) |
| 跨版便携迁移与回退 | 36/36 | 32项正常EXE加4项packaged-module损坏副本层 |
| 实际三宽及常驻隐私控件 | 5/5 | 1600/1280/900原生窗口，不用fake viewport |
| 当前源插件工具面 | 29/29 | 13源包77工具369路由，calc5工具15API；[probe113](../probes/probe-113-calc-toolface.mjs) |

正常EXE各套使用自有合成资料根，正常关闭且自有进程残留0。源包13与正常桌面插件目录14不同。R总路由120＝core52＋append68，不称core120。

Native41首次为25通过、1失败、15未运行：状态已明确“尚未检查”，旧探针仍依赖隐式doctor。只增加正常管理页显式检查前置后整轮41通过，原ID、预期和doctor30秒不变。原生选择及迁移也各有首次操作/端口前检失败，后继完整轮通过，旧失败不删除或累加前缀。

基线装配17步按未变输入和实际分段合成，非单一新17全轮；实解和原生ABI通过，FULL两轮各5/5，普通核验各3/3、7818关键文件。资产21272与关键文件7818分母不同，manifest库存不等于实际执行。机制见 [gate](../tools/gate.ps1)、[verify](../tools/verify.ps1)和[探针清单](../probes/manifest.json)。

复核还分别保留默认无NER47/47、本机九格式68/68、scope31、review决定26及control46等专项。新增review26不等于原F5g26义务全等。真人签署、普遍识别质量及所有格式在所有Office版本的呈现不由这些结果认证。

图件另有LibreOffice实际打开5件PPTX和3件VSDX并转为25页PDF的证据，不扩写成所有Word、Visio桌面版本兼容。机械来源核对、确定性和Office打开均不认证法律事实。

## 正式60样本与本机模型条件

R6b正式采样为旧0.2和新0.4各30，共60/60成功，首pair计入60，不另加成62。全部exit0、自有进程残留0、无紧急清理。测试为process-cold，未清OS磁盘缓存，两包对称使用合成Key与KEYCHAIN_OFF条件，不把DPAPI成本计入比较。

| 指标p50/p95 | 旧0.2 | R6b0.4 |
|---|---:|---:|
| 首可交互观察上界（秒） | 2.613 / 3.511 | 1.686 / 1.872 |
| R就绪（秒） | 1.688 / 2.410 | 0.930 / 1.377 |
| 各包插件目录（秒） | 6.266 / 7.492 | 5.725 / 5.966 |
| 合成服务首字（秒） | 3.274 / 3.790 | 0.395 / 0.468 |
| 中断到终态（毫秒） | 7.942 / 12.281 | 27.047 / 32.710 |
| 退出到自有进程全闭（秒） | 3.054 / 3.168 | 3.046 / 3.648 |

各数值每包有效样本30。首可交互是CDP加可用输入框的观察上界；旧忙时30次409，新30次排队完成，两包中断均收敛aborted。取消和退出并非全部更快，不作全指标提速声明。loopback合成服务不代表实际厂商或本机模型延迟。

真实Ollama冷态CPU和GPU首用都未产出首字，分别约155473.4和150453.8毫秒在原150秒静默守护下失败，第二回未运行。持久自有CUDA缓存条件下，普通对话首字33004毫秒、自然完成53628.1毫秒；随后一键M21开启后的对话首字709.2毫秒、完成902毫秒，19300前缀token来自第一回自然推理。

该结果仅说明上述条件两回完成，不当原7项全绿、冷模型性能或p95。缓存与耗时有时间对应，未证明唯一因果。应用正常关闭，Ollama按精确自有身份结束，退出码1不是graceful0。真实物理断网仍未做。

## 五张保留票与解除条件

此前R6b交付的35张受理票已按范围关闭30张。本次文档与依赖审计未新增或关闭工单，当前仍保留以下5张。147、148、149设计/复盘独立计入历史，总口径28期初＋10新增＝33已关＋5保留，不把PR或瞬态重开另算功能票。

| 原票 | 保留范围 | 解除条件 |
|---|---|---|
| [137](https://github.com/laubeing-droid/juscite/issues/137) | 物理断网、商业法源合法授权与真实引用；冷态限制仍在 | 安全离线条件及合法账号/Key，正常连接、启用、对话和来源回验 |
| [141](https://github.com/laubeing-droid/juscite/issues/141) | 明确远期主动巡检和简报 | 后续启动并验主动触发，现有提醒不抵销 |
| [145](https://github.com/laubeing-droid/juscite/issues/145) | 正式协议及免责仍draft | 业主/法务批准文本与版本，再验首次、重启、版本变更确认 |
| [146](https://github.com/laubeing-droid/juscite/issues/146) | 明确远期渠道、资料及反馈载体 | 确定载体和排期后验入口与分发联动 |
| [165](https://github.com/laubeing-droid/juscite/issues/165) | 独立NSIS干净安装及同用户升级 | 在路径、配置、数据、凭据、进程全隔离的VM或测试账户实跑 |

安装器未签名，未在生产账户覆盖安装。已查环境中WindowsSandbox程序/命令不存在，Hyper-V查询拒绝；不等于所有隔离环境不存在。便携、合成跨版回退和性能已验，不能代安装升级，也不受未装机结论反向否定。

正式法律文本、模型再分发许可、真人签署、普遍法律/识别正确性和跨账户密文恢复各保留相应未知或未运行范围。所有验收材料为合成，禁止运行 `verify.ps1 -TestRun`。

下一步：[快速开始](quickstart.md)用于操作，[开发指南](development.md)用于变更与复验，[文档索引](INDEX.md)区分当前合同和历史依据。
