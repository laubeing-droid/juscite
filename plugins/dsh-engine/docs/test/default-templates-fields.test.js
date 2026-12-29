import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_TEMPLATES, extractPlaceholders } from '../core/schemas.js'
import { builtInTemplates, withInferredTemplateFields } from '../../../../shell-source/src/shared/builtin-templates.ts'

const CANONICAL_CIVIL_COMPLAINT_FIELDS = [
  '原告信息',
  '被告信息',
  '法定代表人（如有）',
  '诉讼请求',
  '事实与理由',
  '证据清单',
  '管辖法院',
  '起诉日期',
]

test('#208 docs 内置民事起诉状占位符与壳内置 8 字段对齐（8 占位字段 + 1 标题=8+1）', () => {
  const complaint = DEFAULT_TEMPLATES.find((t) => t.name === '民事起诉状')
  assert.ok(complaint, 'DEFAULT_TEMPLATES 必须包含 民事起诉状')
  const placeholders = extractPlaceholders(complaint.body)
  assert.deepEqual(placeholders, CANONICAL_CIVIL_COMPLAINT_FIELDS)

  const inferred = withInferredTemplateFields({
    id: 'docs-civil-complaint',
    name: complaint.name,
    category: 'litigation',
    description: '',
    icon: '',
    content: complaint.body,
    fields: [],
  })
  assert.equal(inferred.fields.length, 8)
  assert.deepEqual(inferred.fields.map((f) => f.id), CANONICAL_CIVIL_COMPLAINT_FIELDS)
  // 8 推断字段 + 1 独立文书标题/主题栏位 = 8+1（与 builtin-templates.ts civil-complaint 对齐）
  const builtinComplaint = builtInTemplates.find((t) => t.id === 'civil-complaint')
  assert.ok(builtinComplaint)
  assert.equal(inferred.fields.length, builtinComplaint.fields.length)
  assert.equal(inferred.fields.length + 1, 9)
})
