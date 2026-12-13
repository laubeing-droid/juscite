import os
import sys
import json
import hashlib
import contextlib
import shutil
from pathlib import Path

import read_source as reader
from read_image import check_transcript, count_chars, pdf_pages, render_page

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT/'viz-litigation-visual-redraw'/'scripts'))
from source_check import slides, svg_text, BITMAP


def local_ocr(image):
    resources = Path(sys.executable).resolve().parents[2]
    tess = resources/'office-runtime'/'tesseract'
    if not all((tess/'tessdata'/(lang+'.traineddata')).is_file() for lang in ('eng','chi_sim')):
        raise RuntimeError('ocr_unavailable')
    import pytesseract
    sys.path.insert(0,str(resources))
    from document.ocr.router import OCRRouter
    pytesseract.pytesseract.tesseract_cmd = str(tess/'tesseract.exe')
    tmp=Path.cwd()
    os.environ['TESSDATA_PREFIX']='tessdata'
    try:
        os.chdir(tess)
        with contextlib.redirect_stdout(sys.stderr):
            return OCRRouter().process(image,profile_name='browser_local').text
    finally:
        os.chdir(tmp)


def blocks(path):
    ext=path.suffix.lower()
    if ext=='.pdf':
        return [[(s,s)] for s in pdf_pages(path)]
    if ext=='.pptx':
        return [[(s,s)] for s in slides(path)]
    if ext=='.docx':
        rows=[]
        reader.read_docx(path,rows)
        return [rows]
    if ext=='.svg':
        return [[(s,s) for s in svg_text(path)]]
    if ext in ('.txt','.md','.doc'):
        raw=reader._read_raw(path)
        return [[(s,s) for s in raw.splitlines()]]
    if ext in BITMAP:
        return [[]]
    raise RuntimeError('unsupported_format')


def raster(path,index,out):
    ext=path.suffix.lower()
    if ext=='.pdf':
        import pypdfium2 as pdf
        with pdf.PdfDocument(path) as doc:
            render_page(doc,index,out)
    elif ext in BITMAP:
        from PIL import Image,ImageOps
        with Image.open(path) as img:
            if img.width*img.height>25000000:
                raise RuntimeError('image_too_large')
            ImageOps.exif_transpose(img).convert('RGB').save(out,quality=93)
    else:
        raise RuntimeError('manual_required')


def named(exc):
    message=str(exc)
    if isinstance(exc,ImportError):
        return 'dependency_missing:'+str(exc.name)+'，请修复安装'
    if any(s in message.lower() for s in ('password','encrypt','加密的')):
        return 'encrypted_document'
    if message.startswith(('corrupt_doc','unsupported_doc','pdf_page_limit','unsupported_format','pdf_raster_limit','image_too_large')):
        return message.split('：')[0][:70]
    return 'corrupt_or_unsupported:'+type(exc).__name__


def main(paths):
    config=json.loads(Path('.selection.json').read_text(encoding='utf8'))
    result={'sources':[], 'gaps':[], 'complete':False}
    def checkpoint():
        data=json.dumps(result,ensure_ascii=False)
        if len(data)>4000000:
            raise ValueError('source_text_limit')
        Path('.pages.tmp').write_text(data,encoding='utf8')
        os.replace('.pages.tmp','pages.json')
    mode=config['mode']
    for index,(file,meta) in enumerate(zip(paths,config['sources'],strict=True)):
        path=Path(file)
        sid=meta['sourceId']
        with path.open('rb') as stream:
            version=hashlib.file_digest(stream,'sha256').hexdigest()
        if meta.get('version') and version!=meta['version']:
            raise ValueError('source_revision_changed')
        source={'sourceId':sid,'version':version,'name':path.name,'pages':[],'gaps':[]}
        result['sources'].append(source)
        try:
            parts=blocks(path)
            if not parts:
                raise ValueError('empty_document')
        except Exception as exc:
            source['error']=named(exc)
            source['gaps'].append('无法读取原件 · '+source['error'])
            checkpoint()
            continue
        source['pageCount']=len(parts)
        source['unit']='页' if path.suffix.lower() in ('.pdf','.pptx') else '逻辑文档'
        seen={}
        for page,rows in enumerate(parts,1):
            is_text=any(count_chars(raw) for raw,_ in rows)
            row={'page':page,'kind':'text' if is_text else 'scan','blocks':[],
                 'medium':'text' if is_text else 'image','status':'text' if is_text else 'unread'}
            source['pages'].append(row)
            png=f's{index+1}-p{page:04d}.jpg'
            typed=config['manual'].get(sid,{}).get(str(page),'')
            if mode!='probe' and (not is_text or path.suffix.lower()=='.pdf'):
                try:
                    raster(path,page-1,png)
                    row['preview']=png
                    if path.suffix.lower()=='.pdf':
                        row['dpi']=150
                except Exception as exc:
                    row['previewError']=named(exc)
            if not is_text:
                rows=[]
                if typed.strip():
                    rows=[(typed,typed)]
                    row['status']='manual'
                elif mode=='ocr' and row.get('preview'):
                    try:
                        value=local_ocr(Path(png).resolve())
                        if count_chars(value):
                            rows=[(value,value)]
                            row['status']='ocr'
                        else:
                            row['error']='ocr_empty'
                    except Exception as exc:
                        row['error']='ocr_unavailable:'+type(exc).__name__
                if not rows:
                    source['gaps'].append(f"第{page}页未读 · "+row.get('error','请确认读图或手工校正'))
            for number,(raw,derived) in enumerate(rows,1):
                if not count_chars(raw):
                    continue
                normalized,_=reader.normalise(derived)
                seen[raw]=seen.get(raw,0)+1
                row['blocks'].append({'sourceId':sid,'version':version,'page':page,'block':number,
                    'occurrence':seen[raw],'medium':row['medium'],'raw':raw,'derived':normalized,
                    'status':row['status'],'unverified':not is_text})
            checkpoint()
            print(f"材料 {index+1}/{len(paths)} · {page}/{len(parts)} · {row['status']}",flush=True)
        checks=config['numbering'].get(sid,{})
        if checks:
            source['gaps'].extend(check_transcript(checks.get('pages_declared',[]),checks.get('series_totals',{}),len(parts)))
        source['markdown']=f'archive-{index+1}.md'
        source['sentences']=f'derived-{index+1}.txt'
        with open(source['markdown'],'w',encoding='utf8') as archive,open(source['sentences'],'w',encoding='utf8') as draft:
            print(f"# {path.name} · {sid} · {version}",file=archive)
            for row in source['pages']:
                print(f"\n## {row['page']} · {row['status']}",file=archive)
                if row['medium']=='image':
                    print('读图转写，未经原件逐字核验',file=archive)
                for block in row['blocks']:
                    print(block['raw'],file=archive)
                    print(block['derived'],file=draft)
            print('\n'.join(source['gaps']),file=archive)
    result['gaps']=[f"{s['name']} · {gap}" for s in result['sources'] for gap in s['gaps']]
    result['complete']=True
    checkpoint()
    readable=any(p['blocks'] for s in result['sources'] for p in s['pages'])
    return 3 if not readable or (mode=='probe' and result['gaps']) else 0


if __name__=='__main__':
    sys.exit(main(sys.argv[1:]))
