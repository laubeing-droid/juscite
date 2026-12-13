"""Local GPU layout reader. One JSON request per document, one reply per page."""
import base64
import contextlib
import json
import os
from pathlib import Path
import sys
from importlib.metadata import version


def load_pipeline(home):
    lock = json.loads(Path(__file__).with_name('layout.lock.json').read_text('utf-8'))
    if sys.version_info[:2] != tuple(map(int, lock['python'].split('.'))):
        raise RuntimeError('layout_python_mismatch')
    for package, expected in lock['packages'].items():
        if version(package) != expected:
            raise RuntimeError(f'layout_version_mismatch: {package}')
    args = {}
    for key, name in lock['models'].items():
        path = home / 'models' / name
        if not all((path / f).is_file() for f in ('inference.json', 'inference.pdiparams', 'inference.yml')):
            raise RuntimeError(f'layout_model_missing: {name}')
        args[key + '_model_dir'] = str(path)
        args[key + '_model_name'] = name
    import paddle
    if not paddle.device.cuda.device_count():
        raise RuntimeError('layout_gpu_unavailable')
    from paddleocr import PPStructureV3
    return PPStructureV3(device='gpu:0', use_doc_orientation_classify=False, use_doc_unwarping=False,
                         use_textline_orientation=False, use_region_detection=False, use_seal_recognition=False,
                         use_table_recognition=True, use_formula_recognition=False, use_chart_recognition=False,
                         text_recognition_batch_size=2, **args)


def project(raw, page):
    ocr = raw['overall_ocr_res']
    words = [dict(text=t, bbox=b, recScore=float(s)) for t, b, s in
             zip(ocr['rec_texts'], ocr['rec_boxes'], ocr['rec_scores'], strict=True) if t.strip()]
    if not words:
        raise ValueError('layout_empty_page')
    blocks = []
    tables = list(raw.get('table_res_list', []))
    for index, item in enumerate(raw['parsing_res_list']):
        x1, y1, x2, y2 = item['block_bbox']
        inside = [word for word in words if x1 <= (word['bbox'][0]+word['bbox'][2])/2 <= x2
                  and y1 <= (word['bbox'][1]+word['bbox'][3])/2 <= y2]
        block = dict(blockId=f"p{page}-b{item['block_id']}", label=item['block_label'], bbox=item['block_bbox'],
                     readingOrder=index+1, engineOrder=item.get('block_order'), text=item['block_content'],
                     recScore=min((word['recScore'] for word in inside), default=None))
        if block['label'] == 'table':
            # Associate by actual cell position. A missing prediction must not shift subsequent tables.
            matches = [t for t in tables if t.get('cell_box_list') and all(
                x1 <= (b[0]+b[2])/2 <= x2 and y1 <= (b[1]+b[3])/2 <= y2 for b in t['cell_box_list'])]
            if len(matches) != 1:
                raise ValueError('layout_table_unresolved')
            table = matches[0]
            tables.remove(table)
            block.update(tableHtml=table['pred_html'], cells=table['cell_box_list'])
        blocks.append(block)
    if not blocks or tables:
        raise ValueError('layout_structure_incomplete')
    return dict(pageIndex=page-1, width=raw['width'], height=raw['height'], blocks=blocks,
                words=words, engine='PPStructureV3', verification='machine_diplomatic')


def layout_worker(home):
    def offline(event, args):
        if event in ('socket.connect', 'socket.getaddrinfo'):
            raise RuntimeError('layout_network_disabled')
    sys.addaudithook(offline)
    data = json.load(sys.stdin)
    out = sys.stdout
    with contextlib.redirect_stdout(sys.stderr), contextlib.ExitStack() as stack:
        pipeline = load_pipeline(Path(home))
        import cv2
        import numpy as np
        pdf = None
        if data['pdf']:
            import pypdfium2
            pdf = pypdfium2.PdfDocument(data['path'])
            stack.callback(pdf.close)
        for n in data['pages']:
            try:
                if pdf is not None:
                    with contextlib.closing(pdf[n-1]) as page:
                        scale = min(2.0, 3200 / max(page.get_size()))
                        with contextlib.closing(page.render(scale=scale)) as bitmap:
                            img = cv2.cvtColor(np.asarray(bitmap.to_pil().convert('RGB')), cv2.COLOR_RGB2BGR)
                else:
                    img = cv2.imdecode(np.fromfile(data['path'], dtype=np.uint8), cv2.IMREAD_COLOR)
                if img is None:
                    raise ValueError('layout_decode_failed')
                result = next(iter(pipeline.predict(img))).json['res']
                layout = project(result, n)
                scale = min(1, 1100 / max(img.shape[:2]))
                preview = cv2.resize(img, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
                ok, jpg = cv2.imencode('.jpg', preview, [cv2.IMWRITE_JPEG_QUALITY, 80])
                if not ok:
                    raise ValueError('layout_preview_failed')
                layout['preview'] = base64.b64encode(jpg).decode('ascii')
                row = dict(page=n, text='\n'.join(w['text'] for w in layout['words']), layout=layout)
            except Exception as exc:
                code = str(exc) if str(exc).startswith('layout_') else 'layout_page_failed:' + type(exc).__name__
                row = dict(page=n, text='', error=code)
            print(json.dumps(row, ensure_ascii=False, allow_nan=False), file=out, flush=True)
