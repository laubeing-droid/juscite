/** Product legal texts approved for publication on 2026-12-06. */
import type { LegalConsent } from './app-settings-types'
export const LEGAL_DOCUMENT_VERSION = "2026-12-06.1"
export const LEGAL_DOCUMENT_STATUS = 'approved' as const
export const LEGAL_SECTIONS = [
  {
    "title": "适用范围与文本版本",
    "kind": "normal",
    "body": "本说明适用于 Juscite 0.4 系列 Windows 桌面软件。项目维护入口为 https://github.com/laubeing-droid/juscite 。请在使用前阅读当前版本的用户协议、免责声明和隐私说明。正式文本变更时，软件按新版本重新请求确认；草案阅读记录与旧版同意不等于接受新版条款。"
  },
  {
    "title": "产品性质与专业边界",
    "kind": "normal",
    "body": "Juscite 提供本机法律材料整理、文书辅助、案件管理、计算及模型客户端功能。软件及其输出不构成律师服务、法律意见、鉴定意见或司法结论。AI 回答、文书、法条引用、类案、期限、费用和程序节点可能存在错误、遗漏或过时内容；对外使用及作出决定前，应由有相应能力和权限的人员独立核对原件、官方来源、适用日期和具体事实。"
  },
  {
    "title": "材料权限与合法使用",
    "kind": "normal",
    "body": "请仅处理你有权持有、使用和提交的材料，并核实客户授权、保密义务、个人信息处理依据及所在机构要求。第三人的身份、健康、财务、未成年人信息以及其他敏感材料应按实际义务采取必要保护。软件中的操作按钮或模型建议不会自动替代委托、授权、专业判断或对外提交前的确认。"
  },
  {
    "title": "本机数据与联网处理",
    "kind": "normal",
    "body": "业务数据使用本机数据目录。调用联网模型、MCP、邮件、浏览器或第三方插件时，请求可能把当前指令、相关对话历史、经授权附件、检索结果及工具返回发送给对应接收方。请选择可以接受的服务与配置，并核对请求范围和处理权限。隐私与出站控制的实际状态以软件设置和运行回执为准；应用内开关不等同于操作系统防火墙或物理断网。脱敏也需要人工复核，不能保证识别全部敏感内容。"
  },
  {
    "title": "凭据、访问保护与终端安全",
    "kind": "normal",
    "body": "模型和外部服务凭据依当前版本的本机保护机制保存。访问保护、恢复码及提权控制不能替代操作系统账户安全、磁盘保护或终端防护；本机保存不等于全部数据已经加密。请妥善保管口令、恢复码、密钥及备份，不向不可信插件或公开反馈渠道提供。跨账户密文恢复应先验证可恢复条件。"
  },
  {
    "title": "备份、恢复、清理与卸载",
    "kind": "normal",
    "body": "请定期导出备份并验证能否恢复。备份范围以当次清单和回执为准，不要把备份成功理解为包含全部凭据、缓存、外部数据或模型。恢复、替换、清空、卸载及磁盘故障可能造成数据丢失；执行这些操作前应另行保存重要原件和可用备份。软件未作成功回执或给出部分失败时，请核实实际落盘状态后再继续，避免重复提交或覆盖。"
  },
  {
    "title": "服务器部署与对外访问",
    "kind": "deployment",
    "body": "当前桌面通道使用本机回环连接。将服务开放到局域网、互联网或多人环境前，应另行评估身份认证、访问权限、网络安全、个人信息、案件保密及相关许可义务。桌面本机验证不证明服务器部署已经安全，也不授权公开他人的材料。"
  },
  {
    "title": "税费与营收模拟",
    "kind": "tax",
    "body": "费用台账、税费状态、营收估算和未缴税额属于辅助统计与模拟口径，不构成纳税申报、税务意见或主管机关确认。实际税费和费用结果应结合适用规则、有效凭证、官方口径及专业复核确认。不得只依据软件模拟结果对外申报、收费或作出确定承诺。"
  },
  {
    "title": "第三方服务与费用",
    "kind": "normal",
    "body": "模型、MCP、邮件及其他外部服务由你自行选择和配置，可能另行收费或有额度、服务地区和使用限制。其授权、数据处理、可用性和收费适用对应服务的规则。安装或启用插件前应核实来源、权限和许可；不将某个连接测试成功视为所有场景可用或已获得数据使用授权。"
  },
  {
    "title": "知识产权与第三方许可",
    "kind": "normal",
    "body": "软件源码、文档、字体、模型、数据与第三方组件分别适用对应的授权声明。请查阅随附第三方许可和各文件的许可，不从某个子包的 MIT 或其他许可推定整个产品、字体、模型或资料均采用相同许可。未标明授权的部分应向权利人核实。本说明不新增禁止合法拆解分析工程的限制，也不变更第三方许可或授予维护者无权授予的权利。"
  },
  {
    "title": "责任范围与法定保障",
    "kind": "normal",
    "body": "请结合软件的已知限制决定用途，并保留人工核对和恢复措施。软件不保证模型、外部数据、网络、第三方组件及所有格式在所有环境下准确、连续或无错误。任何责任限制均仅在适用法律允许的范围内解释；本说明不免除依法不得免除的责任，不排除因故意或重大过失造成损失等依法应承担的责任，也不限制用户依法享有的强制性权利。"
  },
  {
    "title": "反馈与争议处理",
    "kind": "normal",
    "body": "软件问题及文本查询可通过项目仓库的 Issues 联系维护者。公开反馈前请删除密钥、身份信息、案件正文和其他不应公开的内容，优先提供合成复现材料。具体事项有另行书面约定的，依法按有效约定处理；发生争议可先协商，不能协商解决的，依法向有管辖权的人民法院寻求救济。"
  }
] as const
export const PRIVACY_TEXT = "隐私说明适用范围：本说明介绍 Juscite 桌面软件在本机保存与使用数据的主要路径，不代替你与自行选择的外部服务、律所、客户或其他相关方的约定。\n\n本机处理：对话、案件、联系人、文书、附件、期限、费用、配置和必要操作记录依实际功能保存在本机或你选择的工作区。软件会为所请求的功能读取相应材料和设置。你应核实材料权限、合法处理依据、保存期限和必要范围。\n\n外部请求：使用联网模型、MCP、邮件、浏览器及第三方插件时，当前指令、相关对话历史、经授权附件、检索结果及工具输出可能发送给对应服务。接收方、保存地点、保留期限及其进一步使用规则需要你在启用前向该服务核实。请依实际义务处理敏感信息、跨境提供及所需告知或单独同意。\n\n凭据与保护：凭据、本机访问保护和恢复材料依当前版本机制保存和使用。应用内隐私控制与脱敏不保证消除所有识别遗漏或网络风险。请同时保护操作系统账户、设备、密钥和备份，并在发送或导出前核对实际结果。\n\n日志与反馈：必要操作、错误及诊断可能形成本机记录。导出诊断或主动向维护者、第三方发送反馈前，请自行审阅并移除凭据和不必要的业务正文。项目 Issues 是公开渠道，不应提交真实案卷、第三人个人信息或未公开秘密。\n\n导出、删除与恢复：你可以通过相应本机功能查阅、导出、备份、恢复和清理可管理的数据。删除本机副本不会自动删除外部服务已经收到的内容；外部数据权利请求应按对应接收方的流程处理。清理、卸载或替换前请验证必要备份，不能将导出回执扩大为全部凭据或所有数据均可跨账户恢复。\n\n插件与版本：安装和启用插件可能增加数据读取、写入或外部连接能力，应先核实其来源、权限和独立隐私规则。正式文本变更时以新的版本号重新确认，草案阅读记录不会自动转为正式同意。\n\n联系与权利：有关本机软件说明、文本查询和反馈，可通过 https://github.com/laubeing-droid/juscite/issues 联系维护者；请只提供处理问题必要的合成或已适当脱敏内容。对其他处理者的数据查阅、更正、删除或撤回同意请求，请直接联系相应处理者。依法应承担的告知、保护及其他义务不因本说明转由无关主体承担。"

export type LegalPublication = {
  status: 'draft' | 'approved'
  version: string
  sections: readonly { title: string; body: string; kind: 'normal' | 'deployment' | 'tax' }[]
  disclaimerSections: readonly { title: string; body: string; kind: 'normal' | 'deployment' | 'tax' }[]
  privacyText: string
}
export const LEGAL_PUBLICATION: LegalPublication = { status: LEGAL_DOCUMENT_STATUS, version: LEGAL_DOCUMENT_VERSION, sections: LEGAL_SECTIONS, disclaimerSections: LEGAL_SECTIONS.filter(section => ["产品性质与专业边界","本机数据与联网处理","税费与营收模拟","责任范围与法定保障"].includes(section.title)), privacyText: PRIVACY_TEXT }
export function hasCurrentLegalConsent(publication: LegalPublication, consent: LegalConsent | null | undefined): boolean {
  return publication.status === 'approved' && consent?.kind === 'accepted' && consent.version === publication.version
}
export function needsLegalConsent(publication: LegalPublication, consent: LegalConsent | null | undefined): boolean {
  return publication.status === 'approved' && !hasCurrentLegalConsent(publication, consent)
}
