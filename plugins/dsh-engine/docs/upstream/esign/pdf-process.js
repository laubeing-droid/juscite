/**
 * P14-W10（A0297）：esign PDF.js processPdf + P12Signer 服务端盖章引擎适配。
 *
 * 来源：esign（**AGPL-3.0**，全文见同目录 LICENSE.txt，不得改标为 MIT）
 * 原路径：apps/esignServer/cloud/parsefunction/pdf/PDF.js:310-384,497-524
 *
 * 离线适配说明（重要）：
 * - 当前离线环境未安装 @signpdf/*、pdf-lib、fontkit、node-forge；本模块沿 P03-W12
 *   同路线使用本机随包 Python pymupdf + cryptography 50.0.0 实现真实的
 *   form.flatten (bake) + Adobe.PPKLite / adbe.pkcs7.detached (/ByteRange + /Contents)
 *   PKCS#7 分离签名，并直接复用 ../../signing.js 的 verifyPdfSignatureBytes 验签。
 * - 原 Math.random()*5000 临时文件名改为 node:crypto.randomUUID() + os.tmpdir()，
 *   并在 finally 中清理全部临时文件。
 * - 删除所有远端 Logo/Parse/S3 上传分支；所有写盘/签名失败均抛具名 Error（含 code）。
 * - 拒绝伪造 isQES 跳过本地签名（qes_not_supported_locally）；拒绝重写已含数字签名的输入 PDF。
 */
import { createHash, randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { verifyPdfSignatureBytes } from '../../signing.js'

function pdfError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, docsStatus: status })
}

function pythonBin() {
  const shipped = join(dirname(process.execPath), 'resources', 'office-runtime', 'python', 'python.exe')
  if (existsSync(shipped)) return { cmd: shipped, args: [] }
  return process.platform === 'win32' ? { cmd: 'py', args: ['-X', 'utf8'] } : { cmd: 'python3', args: [] }
}

function runPy(script, args = []) {
  const py = pythonBin()
  const res = spawnSync(py.cmd, [...py.args, '-c', script, ...args], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  })
  const lines = String(res.stdout || '').trim().split(/\r?\n/).filter(Boolean)
  let parsed = null
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try {
      parsed = JSON.parse(lines[i])
      break
    } catch {}
  }
  if (!parsed) {
    throw pdfError('python_pdf_error', String(res.stderr || res.stdout || 'Python PDF 签名执行失败').slice(-400), 500)
  }
  if (!parsed.ok) {
    throw pdfError(parsed.code || 'pdf_sign_failed', parsed.error || 'PDF 签署失败', parsed.status || 422)
  }
  return parsed
}

const PY_FLATTEN = `
import json, sys
import pymupdf

src, dst = sys.argv[1], sys.argv[2]
doc = pymupdf.open(src)
if doc.needs_pass:
    doc.close()
    print(json.dumps({'ok': False, 'code': 'pdf_encrypted', 'error': '加密 PDF 不支持压平签署'}))
    raise SystemExit(0)

# Reject input PDFs that already carry a digital signature (/FT /Sig with /V or /ByteRange)
raw_bytes = open(src, 'rb').read()
has_sig = False
for pg in doc:
    for w in (pg.widgets() or []):
        if w.field_type_string == 'Signature' or w.field_type == pymupdf.PDF_WIDGET_TYPE_SIGNATURE:
            # Check if signature widget already has a signed /V dictionary
            obj = doc.xref_object(w.xref)
            if '/V ' in obj:
                has_sig = True
                break
if has_sig or (b'/ByteRange' in raw_bytes and b'/adbe.pkcs7' in raw_bytes):
    doc.close()
    print(json.dumps({'ok': False, 'code': 'input_already_signed', 'error': '输入 PDF 已含数字签名，拒绝重写以防破坏原签'}))
    raise SystemExit(0)

# Flatten all AcroForm widgets into non-editable static content (equivalent to pdf-lib form.flatten())
doc.bake(annots=False, widgets=True)
doc.save(dst, garbage=3, deflate=True)
page_count = len(doc)
doc.close()
print(json.dumps({'ok': True, 'pageCount': page_count, 'flattened': True}))
`

const PY_SIGN_P12 = `
import hashlib, json, re, sys
from datetime import datetime, timezone
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.serialization import pkcs7, pkcs12

src_pdf, dst_pdf, pfx_path, passphrase, reason, sig_len_str = sys.argv[1:7]
sig_len = int(sig_len_str)

# 1) Load P12/PFX strictly (wrong passphrase or corrupted PFX fails closed)
try:
    pfx_bytes = open(pfx_path, 'rb').read()
    pw_bytes = passphrase.encode('utf-8') if passphrase else None
    private_key, cert, addl_certs = pkcs12.load_key_and_certificates(pfx_bytes, pw_bytes)
    if private_key is None or cert is None:
        raise ValueError('missing key or certificate')
except Exception as exc:
    print(json.dumps({'ok': False, 'code': 'invalid_pfx_or_passphrase', 'error': f'PFX 证书无效或口令错误：{exc}'}))
    raise SystemExit(0)

# 2) Append minimal standard PDF /Sig dictionary + /ByteRange placeholder via incremental update
pdf_data = bytearray(open(src_pdf, 'rb').read())
# Find trailer /Root & /Size cleanly using pymupdf
import pymupdf
doc = pymupdf.open(stream=bytes(pdf_data), filetype='pdf')
root_xref = doc.pdf_catalog()
first_page_xref = doc[0].xref
orig_size = doc.xref_length()
doc.close()

# Locate last startxref offset
m_sx = list(re.finditer(rb'startxref\\s+(\\d+)\\s+%%EOF', pdf_data))
if not m_sx:
    print(json.dumps({'ok': False, 'code': 'pdf_invalid_xref', 'error': '源 PDF 缺少 startxref'}))
    raise SystemExit(0)
prev_xref = int(m_sx[-1].group(1))

sig_xref = orig_size
now_pdf = datetime.now(timezone.utc).strftime("D:%Y%m%d%H%M%SZ")
# Fixed-width ByteRange placeholder string (easy in-place replacement without shifting offsets)
br_placeholder = b'[0000000000 0000000000 0000000000 0000000000]'
contents_placeholder = b'<' + (b'0' * (sig_len * 2)) + b'>'
safe_reason = reason.replace('\\\\', '\\\\\\\\').replace('(', '\\\\(').replace(')', '\\\\)').encode('latin-1', errors='replace')

obj_header = f"\\n{sig_xref} 0 obj\\n".encode('ascii')
obj_body = (
    b"<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached "
    b"/ByteRange " + br_placeholder + b" "
    b"/Contents " + contents_placeholder + b" "
    b"/M (" + now_pdf.encode('ascii') + b") "
    b"/Reason (" + safe_reason + b") >>\\nendobj\\n"
)

# Check placeholder offset inside the assembled PDF
contents_marker = b'/Contents ' + contents_placeholder
br_marker = b'/ByteRange ' + br_placeholder

xref_offset = len(pdf_data) + len(obj_header) + len(obj_body)
# Minimal xref table for sig_xref
xref_table = (
    f"xref\\n{sig_xref} 1\\n{len(pdf_data) + 1:010d} 00000 n \\n"
    f"trailer\\n<< /Size {sig_xref + 1} /Root {root_xref} 0 R /Prev {prev_xref} >>\\n"
    f"startxref\\n{xref_offset}\\n%%EOF\\n"
).encode('ascii')

combined = bytearray(pdf_data) + obj_header + obj_body + xref_table

# Compute exact byte positions of <...> in /Contents
c_pos = combined.index(contents_marker) + len(b'/Contents ')
c_start = c_pos          # index of '<'
c_end = c_pos + len(contents_placeholder)  # index right after '>'

br_pos = combined.index(br_marker) + len(b'/ByteRange ')
# Format exact 4-element fixed-width ByteRange: [0, c_start, c_end, len(combined)-c_end]
r0, r1, r2, r3 = 0, c_start, c_end, len(combined) - c_end
br_real = f"[{r0:010d} {r1:010d} {r2:010d} {r3:010d}]".encode('ascii')
assert len(br_real) == len(br_placeholder)
combined[br_pos:br_pos + len(br_placeholder)] = br_real

# Hash & sign exact covered ranges (everything except <...>)
signed_bytes = bytes(combined[r0:r0 + r1]) + bytes(combined[r2:r2 + r3])
options = [pkcs7.PKCS7Options.DetachedSignature, pkcs7.PKCS7Options.Binary]
builder = pkcs7.PKCS7SignatureBuilder().set_data(signed_bytes).add_signer(cert, private_key, hashes.SHA256())
for extra_c in (addl_certs or []):
    builder = builder.add_certificate(extra_c)
der_sig = builder.sign(serialization.Encoding.DER, options)

if len(der_sig) > sig_len:
    print(json.dumps({'ok': False, 'code': 'placeholder_too_small', 'error': f'签名占位不足：需要 {len(der_sig)} 字节，当前 {sig_len} 字节'}))
    raise SystemExit(0)

hex_sig = der_sig.hex().upper().encode('ascii')
padded_hex = hex_sig + (b'0' * (sig_len * 2 - len(hex_sig)))
combined[c_start + 1:c_end - 1] = padded_hex

try:
    with open(dst_pdf, 'wb') as out_f:
        out_f.write(combined)
except OSError as exc:
    print(json.dumps({'ok': False, 'code': 'pdf_write_failed', 'error': f'签名 PDF 写盘失败：{exc}'}))
    raise SystemExit(0)

digest = hashlib.sha256(combined).hexdigest()
print(json.dumps({
    'ok': True,
    'bytes': len(combined),
    'sha256': digest,
    'sigBytes': len(der_sig),
    'byteRange': [r0, r1, r2, r3],
}))
`

const PY_GEN_SELF_SIGNED_P12 = `
import json, sys
from datetime import datetime, timedelta, timezone
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID

out_pfx, cn, org, passphrase = sys.argv[1:5]
key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
subject = issuer = x509.Name([
    x509.NameAttribute(NameOID.COUNTRY_NAME, 'CN'),
    x509.NameAttribute(NameOID.ORGANIZATION_NAME, org),
    x509.NameAttribute(NameOID.COMMON_NAME, cn),
])
now = datetime.now(timezone.utc)
cert = (
    x509.CertificateBuilder()
    .subject_name(subject)
    .issuer_name(issuer)
    .public_key(key.public_key())
    .serial_number(x509.random_serial_number())
    .not_valid_before(now - timedelta(days=1))
    .not_valid_after(now + timedelta(days=365))
    .sign(key, hashes.SHA256())
)
enc = serialization.BestAvailableEncryption(passphrase.encode('utf-8')) if passphrase else serialization.NoEncryption()
pfx_bytes = pkcs12.serialize_key_and_certificates(b'juscite-synth', key, cert, None, enc)
open(out_pfx, 'wb').write(pfx_bytes)
print(json.dumps({'ok': True, 'bytes': len(pfx_bytes)}))
`

/** 压平 PDF 表单域（不可再编辑），并拒绝已含数字签名的输入。 */
export async function processPdf(_resDoc, pdfBytes, _reason = '') {
  const workDir = join(tmpdir(), `juscite-pdf-proc-${randomUUID()}`)
  mkdirSync(workDir, { recursive: true })
  const src = join(workDir, 'in.pdf')
  const dst = join(workDir, 'flattened.pdf')
  try {
    writeFileSync(src, Buffer.from(pdfBytes))
    runPy(PY_FLATTEN, [src, dst])
    return readFileSync(dst)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/** 施加真实 P12 PKCS#7 detached 数字签名并返回签名后 PDF Buffer。 */
export async function signPdfWithP12({
  pdfBytes,
  pfxBytes,
  passphrase = '',
  reason = 'Juscite Digital Signature',
  signatureLength = 8192,
  isQES = false,
} = {}) {
  if (isQES === true) {
    throw pdfError('qes_not_supported_locally', '本机不接受客户端伪造 QES 标志跳过本地签名', 400)
  }
  if (!pdfBytes || !pdfBytes.length) throw pdfError('pdf_bytes_required', '缺少待签 PDF 字节', 400)
  if (!pfxBytes || !pfxBytes.length) throw pdfError('pfx_bytes_required', '缺少 P12/PFX 证书字节', 400)

  const workDir = join(tmpdir(), `juscite-pdf-sign-${randomUUID()}`)
  mkdirSync(workDir, { recursive: true })
  const src = join(workDir, 'in.pdf')
  const dst = join(workDir, 'signed.pdf')
  const pfx = join(workDir, 'cert.pfx')
  try {
    writeFileSync(src, Buffer.from(pdfBytes))
    writeFileSync(pfx, Buffer.from(pfxBytes))
    runPy(PY_SIGN_P12, [src, dst, pfx, String(passphrase ?? ''), String(reason || ''), String(signatureLength)])
    return readFileSync(dst)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/** 复用 P03-W12 signing.js 的 cryptography 50.0.0 真实 PKCS#7 数学验签器。 */
export function verifySignedPdfBytes(pdfBytes, expectedHash = '') {
  const workDir = join(tmpdir(), `juscite-pdf-verify-${randomUUID()}`)
  mkdirSync(workDir, { recursive: true })
  const target = join(workDir, 'check.pdf')
  try {
    writeFileSync(target, Buffer.from(pdfBytes))
    return verifyPdfSignatureBytes({ pdfPath: target, expectedHash })
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

/** 仅供离线合成测试生成自签 P12（不含任何真实证书/私钥）。 */
export function generateSyntheticP12({ cn = '合成签署中心', org = '合成律所', passphrase = '' } = {}) {
  const workDir = join(tmpdir(), `juscite-p12-gen-${randomUUID()}`)
  mkdirSync(workDir, { recursive: true })
  const out = join(workDir, 'synth.pfx')
  try {
    runPy(PY_GEN_SELF_SIGNED_P12, [out, cn, org, String(passphrase ?? '')])
    return readFileSync(out)
  } finally {
    rmSync(workDir, { recursive: true, force: true })
  }
}

export function sha256Hex(buf) {
  return createHash('sha256').update(Buffer.from(buf)).digest('hex')
}
