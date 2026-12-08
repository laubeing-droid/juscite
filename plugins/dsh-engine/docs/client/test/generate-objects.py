"""Synthetic native Word chart, VML text box and equation for fidelity boundaries."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
from xml.etree import ElementTree as ET
from docx import Document
from docx.oxml import parse_xml
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches

here = Path(__file__).parent
chart_data = CategoryChartData()
chart_data.categories = ['合成甲', '合成乙']
chart_data.add_series('合成数值', (10, 20))
presentation = Presentation()
slide = presentation.slides.add_slide(presentation.slide_layouts[6])
slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1), Inches(4), Inches(2), chart_data)
pptx = BytesIO()
presentation.save(pptx)
doc = Document()
doc.add_heading('合成 Word 对象验证', 0)
doc.add_paragraph('对象前的可编辑中文。')
doc.add_paragraph()._p.append(parse_xml('''<w:r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:drawing><wp:inline><wp:extent cx="3657600" cy="1828800"/><wp:docPr id="1" name="合成柱状图"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart r:id="rIdSyntheticChart"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>'''))
doc.add_paragraph()._p.append(parse_xml('''<w:r xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:v="urn:schemas-microsoft-com:vml"><w:pict><v:shape id="SyntheticTextBox" type="#_x0000_t202" style="width:180pt;height:36pt" stroked="f"><v:textbox><w:txbxContent><w:p><w:r><w:t>VML 合成文本框内容</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></w:r>'''))
doc.add_paragraph()._p.append(parse_xml('''<m:oMath xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:r><m:t>x=1</m:t></m:r></m:oMath>'''))
doc.add_paragraph('对象后的可编辑中文。')
raw = BytesIO()
doc.save(raw)
with ZipFile(raw) as source, ZipFile(pptx) as chart_source:
    parts = {name: source.read(name) for name in source.namelist()}
    for name in chart_source.namelist():
        if name.startswith('ppt/charts/') or name.startswith('ppt/embeddings/'):
            parts['word/' + name[4:]] = chart_source.read(name)
    rel_ns = 'http://schemas.openxmlformats.org/package/2006/relationships'
    rels = ET.fromstring(parts['word/_rels/document.xml.rels'])
    ET.SubElement(rels, '{' + rel_ns + '}Relationship', Id='rIdSyntheticChart', Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart', Target='charts/chart1.xml')
    parts['word/_rels/document.xml.rels'] = ET.tostring(rels, encoding='utf-8', xml_declaration=True)
    type_ns = 'http://schemas.openxmlformats.org/package/2006/content-types'
    types = ET.fromstring(parts['[Content_Types].xml'])
    ET.SubElement(types, '{' + type_ns + '}Override', PartName='/word/charts/chart1.xml', ContentType='application/vnd.openxmlformats-officedocument.drawingml.chart+xml')
    ET.SubElement(types, '{' + type_ns + '}Default', Extension='xlsx', ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    parts['[Content_Types].xml'] = ET.tostring(types, encoding='utf-8', xml_declaration=True)
with ZipFile(here / 'objects.docx', 'w', ZIP_DEFLATED) as result:
    for name, data in parts.items():
        result.writestr(name, data)
print(here / 'objects.docx')
