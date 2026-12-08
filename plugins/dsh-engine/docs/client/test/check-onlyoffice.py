"""Check actual exports produced by onlyoffice-file-probe and onlyoffice-conformance."""
import json
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

output = Path(__file__).parent / 'output'
ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'm': 'http://schemas.openxmlformats.org/officeDocument/2006/math', 'c': 'http://schemas.openxmlformats.org/drawingml/2006/chart'}
results = []
with ZipFile(output / 'onlyoffice-object-edited.docx') as package:
    xml = ET.fromstring(package.read('word/document.xml'))
    text = ''.join(xml.itertext())
    assert '对象前已修改。' in text and 'VML 文本框已经修改' in text
    assert [''.join(item.itertext()) for item in xml.findall('.//m:oMath', ns)] == ['x=2']
    chart = ET.fromstring(package.read('word/charts/chart1.xml'))
    assert [value.text for value in chart.findall('.//c:val//c:pt/c:v', ns)] == ['15', '25']
    results.append({'file': 'onlyoffice-object-edited.docx', 'body': 'pass', 'VML_text_box_edit': 'pass', 'OMML_edit_x_2': 'pass', 'chart_data_15_25': 'pass'})
with ZipFile(output / 'onlyoffice-table-stories.docx') as package:
    xml = ET.fromstring(package.read('word/document.xml'))
    assert len(xml.findall('.//w:tbl', ns)) == 1 and len(xml.findall('.//w:tc', ns)) == 4
    assert '人民币贰仟元' in ''.join(xml.itertext())
    header = ''.join(ET.fromstring(package.read('word/header1.xml')).itertext())
    footer = ''.join(ET.fromstring(package.read('word/footer1.xml')).itertext())
    assert '已编辑页眉：Juscite' in header and '已编辑页脚：非真实案件' in footer
    results.append({'file': 'onlyoffice-table-stories.docx', 'table_cell_edit': 'pass', 'header_edit': 'pass', 'footer_edit': 'pass'})
for decision, expected in [('accept', '付款期限为60日。'), ('reject', '付款期限为30日。')]:
    with ZipFile(output / ('onlyoffice-' + decision + '.docx')) as package:
        xml = ET.fromstring(package.read('word/document.xml'))
        assert expected in ''.join(xml.itertext())
        revisions = xml.findall('.//w:ins', ns) + xml.findall('.//w:del', ns)
        author = '{' + ns['w'] + '}author'
        assert any(element.attrib.get(author) == '既有审阅者' for element in revisions)
        assert not any(element.attrib.get(author) == '合成Agent' for element in revisions)
        results.append({'file': 'onlyoffice-' + decision + '.docx', 'native_' + decision: 'pass', 'existing_revision_preserved': 'pass'})
(output / 'onlyoffice-assertions.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False))
