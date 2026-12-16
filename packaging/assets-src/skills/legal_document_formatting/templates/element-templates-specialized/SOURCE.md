# element-templates-specialized 来源登记（P02-W05 / A0653）

来源：element-templatesHybridSystem（MIT，20261206_克隆）`backend/apps/documents/docx_templates/`
下的六份真实专用材料模板，字节复制、未改动，原文件不加来源文件头（集中令）：

| 本目录文件 | 原路径 | 用途 |
|---|---|---|
| 授权委托书.docx | `2-案件材料/4-通用材料/1-授权委托材料/授权委托书.docx` | 授权/保全类委托手续（单份/联合） |
| 所函.docx | `2-案件材料/4-通用材料/1-授权委托材料/所函.docx` | 所函 |
| 法定代表人身份证明书.docx | `2-案件材料/4-通用材料/1-授权委托材料/法定代表人身份证明书.docx` | 我方法人当事人 |
| 财产保全申请书.docx | `2-案件材料/1-起诉材料/2-财产保全材料/财产保全申请书.docx` | 财产保全申请 |
| 暂缓送达申请书.docx | `2-案件材料/1-起诉材料/2-财产保全材料/暂缓送达申请书.docx` | 暂缓送达申请 |
| 补充协议.docx | `1-合同模板/补充协议.docx` | 补充协议（独立参与方） |

字段映射见同目录 `field-mappings.json`（模板内 Jinja `{{变量}}` 与现 docxtpl
worker 同语法；调用同 `docx_worker --engine docxtpl`）。原目录无 LICENSE 文件，
本登记随包保留 element-templatesHybridSystem 仓库的 MIT 许可边界（全仓 LICENSE 见
plugins/dsh-engine/docs/upstream/element-templates/LICENSE.txt 同源仓库）。授权/保全事实
与签发仍由律师决定；授权权限空白阻止外发；不自动决定冻结额或送达；不代签章、
不代立案。
