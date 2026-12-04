/** Independently drafted product explanation, pending owner/legal approval. */
import type { LegalConsent } from './app-settings-types'
export const LEGAL_DOCUMENT_VERSION = 'draft-2026-12-04.1'
export const LEGAL_DOCUMENT_STATUS = 'draft' as const
export const LEGAL_SECTIONS = [
  { title: '产品性质与专业边界', body: 'Juscite 是本机法律工作辅助工具及模型客户端。文书、检索、程序节点、提醒、期限和费用计算均需专业人员独立核对。AI 生成内容可能遗漏或出错，不能直接作为法律意见、鉴定意见或司法结论对外使用。日历、费率和法律来源须核对版本与适用日期。', kind: 'normal' },
  { title: '数据与联网', body: '业务数据使用本机数据目录。使用自行配置的联网模型、MCP、邮件等服务时，明确选择的请求内容可能发送给对应服务方；请先确认保密与处理权限。隐私保护的实际状态及阻断范围以设置和运行时回执为准。本机保存不等于已经加密或已经备份。卸载、清理或硬盘故障可能造成数据丢失，应另行保管可恢复的备份。', kind: 'normal' },
  { title: '服务器部署与对外访问', body: '当前桌面通道使用本机回环连接。将服务开放到局域网或互联网前，应另行评估身份认证、网络安全、个人信息、案件材料保护及相应许可义务。桌面本机验收不证明服务器部署已经安全。', kind: 'deployment' },
  { title: '税费与营收模拟', body: '费用台账中的税费状态、营收估算及未缴税额为辅助统计口径，不代表纳税申报、税务意见或主管机关确认的实际应纳税额。实际税费请依据适用规则及真实凭证向主管机关或专业人员核实。', kind: 'tax' },
  { title: '责任、知识产权与争议处理', body: '产品开源许可证及责任、争议管辖条款待业主和法务定稿。当前草案不新增禁反向工程限制，不作已经获得批准的责任免除或管辖约定。第三方组件继续受其各自许可证约束。', kind: 'normal' },
  { title: '第三方组件与字体', body: '第三方组件声明及必要许可随交付物提供。界面使用 MiSans 与 MiSans L3；字体原件与其许可保留。下方查阅入口展示当前随附材料，不把一个组件的许可扩张为整个产品的许可。', kind: 'normal' }
] as const
export const PRIVACY_DRAFT = '隐私说明草案：请在发出模型、MCP、邮件或其他请求前核对接收方和内容。凭据与业务数据的保存位置、保护和备份范围以当前功能说明为准。业务日志与诊断包应避免凭据及不必要的业务正文。本草案不是已经批准的隐私政策，正式文本仍待业主与法务审核。'

export type LegalPublication = {
  status: 'draft' | 'approved'
  version: string
  sections: readonly { title: string; body: string; kind: 'normal' | 'deployment' | 'tax' }[]
  disclaimerSections: readonly { title: string; body: string; kind: 'normal' | 'deployment' | 'tax' }[]
  privacyText: string
}
export const LEGAL_PUBLICATION: LegalPublication = { status: LEGAL_DOCUMENT_STATUS, version: LEGAL_DOCUMENT_VERSION, sections: LEGAL_SECTIONS, disclaimerSections: LEGAL_SECTIONS.filter(section => ['产品性质与专业边界', '税费与营收模拟', '责任、知识产权与争议处理'].includes(section.title)), privacyText: PRIVACY_DRAFT }
export function hasCurrentLegalConsent(publication: LegalPublication, consent: LegalConsent | null | undefined): boolean {
  return publication.status === 'approved' && consent?.kind === 'accepted' && consent.version === publication.version
}
export function needsLegalConsent(publication: LegalPublication, consent: LegalConsent | null | undefined): boolean {
  return publication.status === 'approved' && !hasCurrentLegalConsent(publication, consent)
}
