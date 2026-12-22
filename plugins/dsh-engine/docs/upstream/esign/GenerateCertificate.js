/**
 * P14-W10（A0298）：esign GenerateCertificate.js 完成证书 PDF 生成与自再签适配。
 *
 * 来源：esign（**AGPL-3.0**，全文见同目录 LICENSE.txt，不得改标为 MIT）
 * 原路径：apps/esignServer/cloud/parsefunction/pdf/GenerateCertificate.js:18-486
 *
 * 适配四点（对照施工单）：
 * 1. 数据入参改为 W08/W09 不可覆盖的 sign_events 追加数组（不读 AuditTrail filter[0]），
 *    空数组/缺 IP/缺 view/缺 OTP 显式标注 'unknown'，不造假事实。
 * 2. 字体从硬编码 times.ttf 改为本机 CJK 字体（显式 fontPath 缺失抛具名 font_missing）。
 * 3. 移除 fetchBrandImage 远程 Logo 拉取（仅可选读本组织本地 logoPath，缺省不嵌）。
 * 4. 长中文名与 20+ 参与人自动换行并多页分页可见；证书 PDF 可直接用同一 P12 再签。
 */
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { signPdfWithP12, verifySignedPdfBytes } from './pdf-process.js'

const DEFAULT_CJK_FONTS = [
  'C:\\Windows\\Fonts\\simhei.ttf',
  'C:\\Windows\\Fonts\\simsun.ttc',
  'C:\\Windows\\Fonts\\simkai.ttf',
  '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
  '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc',
]

function certError(code, message, status = 500) {
  return Object.assign(new Error(message), { code, docsStatus: status })
}

function resolveFont(explicitPath) {
  if (explicitPath !== undefined && explicitPath !== null) {
    const p = String(explicitPath).trim()
    if (!p || !existsSync(p)) {
      throw certError('font_missing', `指定的证书字体资产不存在：${p || '(空)'}`, 503)
    }
    return p
  }
  for (const cand of DEFAULT_CJK_FONTS) {
    if (existsSync(cand)) return cand
  }
  throw certError('font_missing', '未找到可用的本地 CJK 字体资产，拒绝输出缺字证书', 503)
}

function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

const PY_RENDER_CERT = `
import html, json, os, sys
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from reportlab.lib import colors

payload_path, out_pdf = sys.argv[1], sys.argv[2]
data = json.load(open(payload_path, 'r', encoding='utf-8'))
font_path = data['fontPath']
font_name = 'JusciteCJK'
pdfmetrics.registerFont(TTFont(font_name, font_path))

title_style = ParagraphStyle('title', fontName=font_name, fontSize=16, leading=22, spaceAfter=6)
meta_style = ParagraphStyle('meta', fontName=font_name, fontSize=9.5, leading=14, wordWrap='CJK')
cell_style = ParagraphStyle('cell', fontName=font_name, fontSize=8.5, leading=12, wordWrap='CJK')

doc = SimpleDocTemplate(
    out_pdf,
    pagesize=A4,
    leftMargin=14 * mm,
    rightMargin=14 * mm,
    topMargin=16 * mm,
    bottomMargin=16 * mm,
)

esc = lambda v: html.escape(str(v if v not in (None, '') else 'unknown'))
story = []
story.append(Paragraph('签署完成证书（Certificate of Completion）', title_style))
story.append(Paragraph(f"文书 ID：{esc(data.get('documentId'))}", meta_style))
story.append(Paragraph(f"文书标题：{esc(data.get('title'))}", meta_style))
story.append(Paragraph(f"来源修订：r{esc(data.get('revision'))}", meta_style))
story.append(Paragraph(f"已签正文 SHA-256：{esc(data.get('resultHash'))}", meta_style))
story.append(Paragraph(f"组织：{esc(data.get('organization'))}", meta_style))
story.append(Paragraph(f"创建时间：{esc(data.get('createdAt'))}　完成时间：{esc(data.get('completedAt'))}", meta_style))
story.append(Paragraph(f"发起人 IP：{esc(data.get('originIp'))}", meta_style))
story.append(Spacer(1, 8))

rows = [[
    Paragraph('参与人', cell_style),
    Paragraph('邮箱', cell_style),
    Paragraph('查看时间', cell_style),
    Paragraph('签署时间', cell_style),
    Paragraph('IP 地址', cell_style),
    Paragraph('OTP 级别', cell_style),
]]
for p in data.get('participants') or []:
    rows.append([
        Paragraph(esc(p.get('name')), cell_style),
        Paragraph(esc(p.get('email')), cell_style),
        Paragraph(esc(p.get('viewedAt')), cell_style),
        Paragraph(esc(p.get('signedAt')), cell_style),
        Paragraph(esc(p.get('ip')), cell_style),
        Paragraph(esc(p.get('otpLevel')), cell_style),
    ])

tbl = Table(rows, colWidths=[32*mm, 42*mm, 30*mm, 30*mm, 28*mm, 20*mm], repeatRows=1)
tbl.setStyle(TableStyle([
    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#eef2f7')),
    ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#94a3b8')),
    ('VALIGN', (0, 0), (-1, -1), 'TOP'),
    ('LEFTPADDING', (0, 0), (-1, -1), 4),
    ('RIGHTPADDING', (0, 0), (-1, -1), 4),
    ('TOPPADDING', (0, 0), (-1, -1), 4),
    ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
]))
story.append(tbl)
story.append(Spacer(1, 8))
story.append(Paragraph('注：缺省事件/IP/OTP 均显式标注 unknown，不构成法定可信时间戳或电子签名法律效力保证。', meta_style))
doc.build(story)

import pymupdf
check = pymupdf.open(out_pdf)
page_count = len(check)
full_text = '\\n'.join(pg.get_text('text') for pg in check)
check.close()
print(json.dumps({'ok': True, 'pageCount': page_count, 'textLen': len(full_text)}))
`

/**
 * 构建完成证书 PDF（支持无 IP/无 view 显式 unknown、长中文名自动换行、20+ 参与人多页分页）。
 */
export async function GenerateCertificate({
  documentId = 'unknown',
  title = 'unknown',
  revision = 'unknown',
  resultHash = 'unknown',
  organization = 'unknown',
  createdAt = 'unknown',
  completedAt = 'unknown',
  originIp = 'unknown',
  participants = [],
  events = [],
  fontPath,
  logoPath = '',
} = {}) {
  const resolvedFont = resolveFont(fontPath)
  const evList = Array.isArray(events) ? events : []
  const pList = Array.isArray(participants) ? participants : []

  const normParticipants = pList.map((p) => {
    const pid = String(p?.id ?? p?.participant_id ?? '')
    const pEvents = evList.filter((ev) => String(ev?.participant_id ?? ev?.participantId ?? '') === pid)
    const viewEv = pEvents.find((ev) => String(ev?.action || '').toLowerCase() === 'viewed') || null
    const signEv = pEvents.find((ev) => ['signed', 'approved'].includes(String(ev?.action || '').toLowerCase())) || null
    return {
      name: p?.display_name || p?.name || 'unknown',
      email: p?.email_normalized || p?.email || 'unknown',
      viewedAt: viewEv?.created_at || p?.viewedAt || 'unknown',
      signedAt: signEv?.created_at || p?.signedAt || 'unknown',
      ip: signEv?.ip || viewEv?.ip || p?.ip || 'unknown',
      otpLevel: p?.otp_level || p?.otpLevel || (p?.otp_config ? 'otp' : 'unknown'),
    }
  })

  const workDir = join(tmpdir(), `juscite-cert-${randomUUID()}`)
  mkdirSync(workDir, { recursive: true })
  const payloadFile = join(workDir, 'payload.json')
  const outPdf = join(workDir, 'cert.pdf')
  try {
    writeFileSync(payloadFile, JSON.stringify({
      documentId,
      title,
      revision,
      resultHash,
      organization,
      createdAt,
      completedAt,
      originIp: originIp || 'unknown',
      participants: normParticipants,
      fontPath: resolvedFont,
      localLogoPresent: Boolean(logoPath && existsSync(logoPath)),
    }), 'utf8')
    const py = pythonBin()
    const res = spawnSync(py.cmd, [...py.args, '-c', PY_RENDER_CERT, payloadFile, outPdf], { encoding: 'utf8' })
    const lastLine = String(res.stdout || '').trim().split(/\r?\n/).at(-1) || ''
    if (res.status !== 0 || !existsSync(outPdf)) {
      throw certError('certificate_render_failed', String(res.stderr || res.stdout || '证书渲染失败').slice(-400), 500)
    }
    try { JSON.parse(lastLine) } catch {}
    return readFileSync(outPdf)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/** 生成完成证书 PDF 并用同一 P12 自身再签 + 数学验签。 */
export async function generateSignedCertificate({
  pfxBytes,
  passphrase = '',
  reason = 'Juscite Certificate of Completion',
  ...certInput
} = {}) {
  const unsigned = await GenerateCertificate(certInput)
  const signed = await signPdfWithP12({ pdfBytes: unsigned, pfxBytes, passphrase, reason })
  const verify = verifySignedPdfBytes(signed)
  if (!verify?.ok || !verify?.allMathValid || verify?.modifiedAfterSign) {
    throw certError('certificate_verify_failed', '完成证书自再签数学验签未通过', 500)
  }
  return { pdfBytes: signed, verify }
}

export default GenerateCertificate
