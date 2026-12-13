import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {orderTextItemLines} from '../pdf-text-order.mjs'
import {extractFileDetailed} from '../extract.mjs'

export function buildPdf(pages) {
  const objects = [];
  const pageIds = [];
  const contentIds = [];
  const first = 3;
  pages.forEach((_, i) => { pageIds.push(first + i * 2); contentIds.push(first + i * 2 + 1); });
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  pages.forEach((pageTexts, i) => {
    objects[pageIds[i]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${first + pages.length * 2} 0 R >> >> /Contents ${contentIds[i]} 0 R >>`;
    const stream = pageTexts.map(([x,y,text,size=12]) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`).join('\n');
    objects[contentIds[i]] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  });
  objects[first + pages.length * 2] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i += 1) { offsets[i] = Buffer.byteLength(body); body += `${i} 0 obj\n${objects[i]}\nendobj\n`; }
  const xrefStart = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objects.length; i += 1) body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  return Buffer.from(body, 'binary');
}

const {cases} = JSON.parse(readFileSync(new URL('cases.json',import.meta.url)))
assert.equal(cases.length,11)
for (const test of cases) assert.deepEqual(orderTextItemLines(test.items),test.expectedLines,test.name)
const grid = n => Array.from({length:n}, (_,i)=>[45,630-i*16,'LeftColumn'+i])
  .concat(Array.from({length:n}, (_,i)=>[n === 3 ? 350 : 140,630-i*16,'RightColumn'+i]))
const title = [40,665,'Complete document title covering both columns of this agreement',16]
const result = await extractFileDetailed(buildPdf([grid(3),grid(5),[...grid(5),title],[]]),'order.pdf')
const [table,columns,headed,blank] = result.pages
assert.deepEqual(table.text.match(/\w+Column\d/g),['LeftColumn0','RightColumn0','LeftColumn1','RightColumn1','LeftColumn2','RightColumn2'])
assert.deepEqual(columns.text.match(/\w+Column\d/g),grid(5).map(r=>r[2]))
assert.ok(headed.text.startsWith(title[2]))
assert.deepEqual(headed.text.match(/\w+Column\d/g),grid(5).map(r=>r[2]))
assert.ok(headed.lines.find(r=>r.text.startsWith('Complete')).rect.width>320)
assert.equal(blank.text,'')
assert.equal(result.needs_ocr,true)
console.log('PASS 11 geometric fixtures, real PDF.js table, columns, spanning title, widths and blank page')
