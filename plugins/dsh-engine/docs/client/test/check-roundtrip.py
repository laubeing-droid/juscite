"""Inspect the actual browser/Electron exports, including preserved package stories."""
import json
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET

root = Path(__file__).parent / 'output'
ns = {'w': 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
author_key = '{' + ns['w'] + '}author'
results = []
for name, expected in [('pending', '付款期限为60日'), ('accepted', '付款期限为60日'), ('rejected', '付款期限为30日'), ('manual', '人工编辑成功。'), ('electron-file', '付款期限为90日')]:
    with ZipFile(root / (name + '.docx')) as package:
        xml = ET.fromstring(package.read('word/document.xml'))
        text = ''.join(xml.itertext())
        assert expected in text, (name, expected, text)
        assert len(xml.findall('.//w:tbl', ns)) == 1, name
        assert len(xml.findall('.//w:tc', ns)) == 4, name
        assert any(element.attrib.get(author_key) == '既有审阅者' for element in xml.findall('.//w:ins', ns)), name
        header = ''.join(ET.fromstring(package.read('word/header1.xml')).itertext())
        footer = ''.join(ET.fromstring(package.read('word/footer1.xml')).itertext())
        assert '合成页眉：Juscite' in header and '合成页脚：非真实案件' in footer, name
        agent_changes = [element for tag in ['ins', 'del'] for element in xml.findall('.//w:' + tag, ns) if 'Agent' in element.attrib.get(author_key, '')]
        assert bool(agent_changes) == (name == 'pending'), (name, len(agent_changes))
        results.append({'file': name + '.docx', 'expected_text': expected, 'tables': 1, 'table_cells': 4, 'header': header, 'footer': footer, 'existing_revision_preserved': True, 'agent_revision_wrappers': len(agent_changes)})
(root / 'roundtrip.json').write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps(results, ensure_ascii=False))
