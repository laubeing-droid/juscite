"""Synthetic DOCX for the real browser round-trip probe. No case materials."""
from pathlib import Path
from docx import Document
from docx.oxml import OxmlElement
from docx.oxml.ns import qn

target = Path(__file__).parent / 'synthetic.docx'
doc = Document()
doc.add_heading('合成文书编辑验证', 0)
doc.add_paragraph('付款期限为30日。')
doc.add_paragraph('本段供人手键入验证。')
table = doc.add_table(rows=2, cols=2)
table.cell(0, 0).text = '项目'
table.cell(0, 1).text = '合成金额'
table.cell(1, 0).text = '服务费'
table.cell(1, 1).text = '人民币壹仟元'
doc.sections[0].header.paragraphs[0].text = '合成页眉：Juscite'
doc.sections[0].footer.paragraphs[0].text = '合成页脚：非真实案件'
p = doc.add_paragraph()
ins = OxmlElement('w:ins')
ins.set(qn('w:id'), '71')
ins.set(qn('w:author'), '既有审阅者')
ins.set(qn('w:date'), '2026-12-01T00:00:00Z')
run = OxmlElement('w:r')
text = OxmlElement('w:t')
text.text = '既有修订保留'
run.append(text)
ins.append(run)
p._p.append(ins)
doc.save(target)
print(target)
