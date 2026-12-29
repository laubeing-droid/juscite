import { crc32 } from 'node:zlib'
const escape = (text) => String(text ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Stored ZIP: fixed metadata; standard-library CRC, no new dependency. */
function zip(parts) {
  const local = [], central = []
  let offset = 0
  for (const [name, content] of Object.entries(parts)) {
    const filename = Buffer.from(name), data = Buffer.from(content), crc = crc32(data)
    const header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6); header.writeUInt16LE(0x21, 12)
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(filename.length, 26)
    local.push(header, filename, data)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(0x800, 8); entry.writeUInt16LE(0x21, 14)
    entry.writeUInt32LE(crc, 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(data.length, 24); entry.writeUInt16LE(filename.length, 28); entry.writeUInt32LE(offset, 42)
    central.push(entry, filename); offset += header.length + filename.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(Object.keys(parts).length, 8); end.writeUInt16LE(Object.keys(parts).length, 10)
  end.writeUInt32LE(central.reduce((sum, part) => sum + part.length, 0), 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...local, ...central, end])
}

export function calculationWorkbook(record,word=false) {
  const { result } = record
  const references = result.law_references ?? []
  const basis = result.basis ?? result.ref?.source
  const primary = result.total_yuan ?? result.cap_total_yuan ?? result.interest_yuan ??
    result.due_date ?? result.due ?? result.result?.due ?? result.words ?? result.reading ??
    result.entitlement_days ?? result.days ?? (result.toolId ? JSON.stringify(result.result) : '')
  const unit = result.currency ? '币种 ' + result.currency + '，未换汇'
    : result.due_date || result.due ? '日期'
    : result.words || result.reading || result.toolId ? '详见完整结果'
    : result.total_yuan == null && result.interest_yuan == null && (result.entitlement_days != null || result.days != null) ? '天'
    : '金额单位元'
  const origin = typeof basis === 'string' ? basis : basis?.name || result.scale?.source ||
    result.toolId || references[0]?.title || result.lawRef || ''
  const rows = [['计算底稿', '值', '说明'], ['计算器', record.method, '结果仅为所选规则试算'], ['记录时间', record.created_at, '本机保存'],
    ['主要结果', primary, unit],
    ['依据', origin, basis?.url || result.scale?.reference || references[0]?.url || ''],
    ['输入', JSON.stringify(record.params), '原始输入，便于复核'], ['完整结果', JSON.stringify(record.result), '包含计算步骤、来源及限制']]
  if (result.principal_plus_interest_yuan != null) rows.push(['本息合计', result.principal_plus_interest_yuan, '元'])
  if (result.before_uplift_yuan != null) rows.push(['上浮前费用', result.before_uplift_yuan, '元'])
  if (record.method === 'work_injury.death' && result.pension_uncapped_monthly_yuan != null) {
    rows.push(['抚恤金月合计', result.pension_uncapped_monthly_yuan, '限额前，元/月'],
      ['抚恤金月上限', result.pension_maximum_monthly_yuan, result.pension_allocation_required ? '超过上限，须依法分配' : '元/月'])
    for (const [index, person] of (result.dependents ?? []).entries()) {
      const relation = person.relation === 'spouse' ? '配偶' : '其他供养亲属'
      rows.push([relation + ' ' + (index + 1), person.monthly_yuan, person.percent + '%，限额前，元/月'])
    }
  }
  for (const ref of references) {
    rows.push(['条文定位', ref.title, ref.articles], ['原文', ref.url || '', ref.local_path || ref.local_missing || ''])
  }
  for (const [index, step] of (record.result.breakdown ?? []).entries()) rows.push([`计算步骤 ${index + 1}`, JSON.stringify(step), ''])
  for (const note of record.result.notes ?? []) rows.push(['说明', note, ''])
  if (word) {
    const paragraphs = rows.map(row=>'<w:p><w:r><w:t xml:space="preserve">'+escape(row.join('  '))+'</w:t></w:r></w:p>').join('')
    return zip({
      '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      '_rels/.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paragraphs+'<w:sectPr/></w:body></w:document>'
    })
  }
  // Excel limits a cell to 32767 UTF-16 units. Keep full source/result text in
  // continuation rows rather than silently truncate a long amortization table.
  const expanded = rows.flatMap((row) => {
    const cells = row.map((text) => String(text ?? '').match(/[\s\S]{1,15000}/gu) ?? [''])
    return Array.from({ length: Math.max(...cells.map((cell) => cell.length)) }, (_, index) => cells.map((cell) => cell[index] ?? ''))
  })
  const sheet = expanded.map((row, index) => `<row r="${index + 1}">${row.map((text, column) => `<c r="${String.fromCharCode(65 + column)}${index + 1}" t="inlineStr"><is><t xml:space="preserve">${escape(text)}</t></is></c>`).join('')}</row>`).join('')
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  return zip({
    '[Content_Types].xml': head + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': head + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="计算底稿" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': head + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': head + `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="24" customWidth="1"/><col min="2" max="2" width="80" customWidth="1"/><col min="3" max="3" width="60" customWidth="1"/></cols><sheetData>${sheet}</sheetData></worksheet>`,
  })
}
