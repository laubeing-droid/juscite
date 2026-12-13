"""导出只读取宿主确认的本次快照，派生文件始终单列。"""
import hashlib
import json
from pathlib import Path
import zipfile

from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas


def draw(target, font, record, note):
    pdfmetrics.registerFont(TTFont('Noto', str(font)))
    pdf = Canvas(str(target), pagesize=(595,842))
    pdf.setTitle('材料核验记录')
    y = 800

    def line(text, size=11):
        nonlocal y
        for paragraph in str(text).splitlines():
            while paragraph:
                if y < 50:
                    pdf.showPage()
                    y = 800
                end = min(len(paragraph), int(504/size))
                pdf.setFont('Noto', size)
                pdf.drawString(44, y, paragraph[:end])
                paragraph = paragraph[end:]
                y -= size + 6

    report = record['report']
    line('材料核验记录', 18)
    line('技术线索  /  未校准  /  真实性与法律结论未知', 13)
    line('任务 ' + record['runId'] + '    ' + record['createdAt'])
    line('场景 ' + record['scenario'] + '    案件 ' + record['caseId'])
    line('材料索引（人工提供） ' + '、'.join(record['sourceIds']) + '  版本 ' + record['revision'])
    line('原件 ' + record['source']['name'])
    line('原件 SHA-256  ' + record['source']['sha256'])
    line('人工记录（独立于模型结果）', 13)
    line(note or '暂无采纳意见')
    line('检测范围与局限', 13)
    line(report['limits'])
    line('未在用户内容上验证准确率。仅覆盖本次原件，权属与授权证据待人工复核。')
    if report['kind']!='audio':
        line('含人脸由提交者确认，未作身份识别。' if report['faceApplicable'] else '未核实人脸适用性，省略人脸分值。')
    line('派生 JPEG 和解码音频仅供分析，不是原始证据。未覆盖部分未知。')
    line('模型与权重', 13)
    for name, row in report['models'].items():
        line(name + '  ' + row['source'])
        line('版本 ' + row['revision'])
        line('权重 SHA-256  ' + row['sha256'])
        if 'preprocessor_config.json' in row:
            line('预处理 SHA-256  ' + row['preprocessor_config.json'])
    line('样本与排除记录', 13)
    if report['kind'] == 'audio':
        line(f"有效覆盖 {report['coveredMs']} ms / 总计 {report['durationMs']} ms")
        for s in report['samples']:
            label = ('排除 ' + s['excluded']) if s['excluded'] else '线索值 ' + str(s['score'])
            line(f"{s['startMs']} - {s['endMs']} ms   " + label + ('  短音重复补齐' if s['repeatedPadding'] else ''))
    else:
        line('双通用模型同在 0.8 以上或 0.2 以下才标高或低，其余待核。阈值未校准。')
        for s in report['samples']:
            label = '原图' if report['kind']=='image' else f"派生帧 {s['frameIndex']}  {s['timeMs']} ms"
            line(label + '   ' + s['agreement'])
            line('    '.join(f'{key} {v}' for key, v in s['scores'].items()))
    pdf.save()


def export(request, font):
    folder = Path(request['directory'])
    record = request['record']
    note = request['note']
    target = folder / request['temp']
    if request['format']=='pdf':
        draw(target, font, record, note)
    else:
        with zipfile.ZipFile(target, 'x') as archive:
            for item in [record['source'], *record['artifacts']]:
                entry = ('derived/' if item['derived'] else 'original/') + item['file']
                digest = hashlib.sha256()
                with (folder/item['file']).open('rb') as src, archive.open(entry, 'w') as dst:
                    for part in iter(lambda: src.read(1 << 20), b''):
                        digest.update(part)
                        dst.write(part)
                if digest.hexdigest() != item['sha256']:
                    raise ValueError('forensic_verify_failed')
            archive.writestr('result.json', request['result'])
            archive.writestr('segments.json', json.dumps(record['report']['samples'],ensure_ascii=False))
            archive.writestr('manual.txt', note or '暂无采纳意见')
