/**
 * response-schema 模板参数安全回归（P13-W155 / U0356）。
 *
 * 合成向量来源语义：response-schema ExUnit test 树三类边界向量（引号/控制字符姓名、缺签名图、含 read('/etc/passwd') 输入）。
 * 断言：
 *   1. 引号/控制字符只作为纯文本输出，不执行任何模板代码或文件读取。
 *   2. `read('/etc/passwd')` 字符串仅作为字面量保留，未触发 fs 读取。
 *   3. 缺失签名图时不写入绝对路径、不伪造已签状态。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { sanitizeTemplateInputs, renderTemplateTextSafe } from '../template-fields-safe.js'

test('引号与控制字符仅作输出文本', () => {
  const raw = {
    party_name: '张三 "引号" \'\u0000\u0007\n控制字符\'',
    amount: '10000元',
  }
  const safe = sanitizeTemplateInputs(raw)
  assert.equal(safe.values.party_name.includes('\u0000'), false, '控制字符须剥离或转义')
  assert.equal(safe.values.party_name.includes('"引号"'), true, '引号须作为文字保留')
  const rendered = renderTemplateTextSafe('当事人：{{party_name}}；金额：{{amount}}', safe.values)
  assert.ok(rendered.includes('张三 "引号"'))
  assert.ok(rendered.includes('10000元'))
})

test("read('/etc/passwd') 仅作字面量输出，不执行文件读取", () => {
  const payload = "read('/etc/passwd')"
  const safe = sanitizeTemplateInputs({ party_name: payload })
  const rendered = renderTemplateTextSafe('原告：{{party_name}}', safe.values)
  assert.equal(rendered, `原告：${payload}`)
  assert.equal(rendered.includes('root:'), false, '绝不得执行 read(/etc/passwd)')
})

test('缺签名图不写绝对路径也不伪造已签状态', () => {
  const safe = sanitizeTemplateInputs({
    signer_name: '李四',
    signature_image: 'C:\\secret\\sig.png',
    signature_exists: false,
  })
  assert.equal(safe.values.signature_image, '', '缺图不得写入绝对路径')
  assert.equal(safe.signatureStatus, 'unsigned', '缺图不得伪造已签状态')
  assert.equal(safe.missingSignatureImage, true)
})
