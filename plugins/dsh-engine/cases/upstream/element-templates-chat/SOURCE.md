# 案件群聊

P14-W56 / A0479。element-templatesHybridSystem v27.30.9（2026-11-28）325f757f1ceab8acab1f8831ccfae5e10ab30080，MIT 许可原文见 LICENSE.txt。取 backend/apps/cases/services/chat/{naming,provider_facade,notification_usecase,recreate_policy,repo}.py 的命名、目标与编排行为，以及 backend/apps/automation/services/chat 下钉钉、飞书、企微、Telegram 提供方及文件上传实现的请求字段。

provider.js 和 notifications.js 转写为注入 HTTP 的 Node 模块与案件库记录。只保存系统密钥链引用，按账号、案件、目标及版本隔离。TG 新建返回话题 ID，既有话题投递带 message_thread_id。普通 400/403 不能重建。个人微信 Windows 仅导出手发包，无第三方客户端。

来源范围限于以上版本。git show -s --format="%as %s" 记录 2026-11-28 规模数字重新校准（v27.30.9），该版 LICENSE 原件 blob 为 d0b55b1464609f034d8050bea41f6920984b7d59。已逐件核对所列原件 blob。2026-11-29 变更的附加限制条款第四项注明不溯及既往。未取后续新增个人微信本机程序、服务包装和新增分支。

版本随附 changelog/v27/v27.30/v27.30.9.md 第 1、4 行注明 v27.30.9，README.md 同版本注明 2026-11-28 复核。以下列出旧版文件和 Git blob，供发布前独立核对。

| 旧版文件 | Git blob | 目标 |
| --- | --- | --- |
| backend/apps/cases/services/chat/naming.py | fd10f445dd02c8ccc343f408c8934301c0939419 | upstream/element-templates-chat/provider.js |
| backend/apps/cases/services/chat/notification_usecase.py | f1ad254d495f593cb966c887c3e887a88727ed93 | notifications.js |
| backend/apps/cases/services/chat/provider_facade.py | 6045cfabeba6be69f8c2e207ee26f19057047220 | upstream/element-templates-chat/provider.js |
| backend/apps/cases/services/chat/recreate_policy.py | 95912dff9e0d2e6dddaf5cd2dd73c994e8cfce42 | notifications.js |
| backend/apps/cases/services/chat/repo.py | 4c0d4a967dbe0258b744c212a984ed46d28f7f28 | notifications.js |
| backend/apps/automation/services/chat/_common.py | 2613e25a338b5215ec14dc97b823a2202a861c6d | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_dingtalk_file_mixin.py | 2dc333a1bffa2341831d6527c095ccca05d4e4fc | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_dingtalk_token_mixin.py | feccc24a5b051a944c12219a57f3ceccd50a530c | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_feishu_file_mixin.py | 6fe126312bbec23f5022c760c3e11ebac709ccda | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_feishu_owner_mixin.py | 1fa9d1e23a5227b1719b93980751fb2c9ca0200f | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_feishu_token_mixin.py | 79da7f24f2fd7e1e431806780b35c061487bb264 | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_telegram_file_mixin.py | f874aad53178d3f5b8e41982d7442e7952ac3e1e | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_telegram_token_mixin.py | 9b71618716854d7ce3b903c0d8168a71a5463e3a | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_wechat_work_file_mixin.py | cc9b984b18f6543f01501feb68cabea2dc3114ca | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/_wechat_work_token_mixin.py | 4cb020d95ac5ed81ed1759666bd60a9ba9c0691b | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/dingtalk_provider.py | aa0eaaa5093d62c37100d6cc314053e18ed79503 | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/feishu_provider.py | 5a69f9d1a23f0678a283c64d0fd2cd672ab7ce32 | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/telegram_provider.py | 1635d44f69cc7a84796280fef3d47c018a191de9 | upstream/element-templates-chat/provider.js |
| backend/apps/automation/services/chat/wechat_work_provider.py | 810447d404c481c682f0d5bd08c8d6bc69360a1c | upstream/element-templates-chat/provider.js |
