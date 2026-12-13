"""Transport adapter only: reuse D:\\文档处理 PaddleOCR and the installed faster-whisper package."""
import contextlib
import json
import os
from pathlib import Path
import sys


def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def ocr_worker(root):
    sys.path.insert(0, root)
    with contextlib.redirect_stdout(sys.stderr):
        import yaml
        import numpy as np
        from PIL import Image
        from pdf2md_core.ocr_engine import OCREngine
        model_root = Path.home() / '.paddleocr' / 'whl'
        model_dirs = ['det/ch/ch_PP-OCRv4_det_infer', 'rec/ch/ch_PP-OCRv4_rec_infer', 'cls/ch_ppocr_mobile_v2.0_cls_infer']
        missing = [str(model_root / name) for name in model_dirs if not all((model_root / name / part).is_file() for part in ['inference.pdmodel', 'inference.pdiparams'])]
        if missing:
            raise RuntimeError('本机 OCR 模型缺失；请预置现有 PaddleOCR 模型后重试，任务期间不自动下载：' + ', '.join(missing))
        config = yaml.safe_load((Path(root) / 'config.yaml').read_text(encoding='utf-8'))['ocr']
        # Upstream video invariant: do not rotate a screen recording based on blank-frame orientation.
        config = {**config, 'use_angle_cls': False, 'table_recognition': {'enabled': False}}
        engine = OCREngine(config)
    for line in sys.stdin:
        request = json.loads(line)
        try:
            with contextlib.redirect_stdout(sys.stderr):
                engine._init_ocr()
                if request['action'] == 'warmup':
                    result = {'ready': True, 'engine': 'pdf2md_core.OCREngine', 'requireGpu': engine.require_gpu}
                else:
                    with Image.open(request['path']) as opened:
                        image = opened.convert('RGB')
                        raw = engine._ocr.ocr(np.array(image), cls=False)
                        lines = []
                        for page in raw or []:
                            for item in page or []:
                                points, (text, score) = item
                                if not text.strip() or float(score) < engine.text_score:
                                    continue
                                xs, ys = zip(*points)
                                lines.append({'text': text.strip(), 'confidence': float(score), 'box': {'x': float(min(xs)), 'y': float(min(ys)), 'width': float(max(xs) - min(xs)), 'height': float(max(ys) - min(ys))}})
                        result = {'ocrStatus': 'completed', 'contentBlocks': [{'content': '\n'.join(row['text'] for row in lines)}], 'positionedLines': lines, 'frameSize': {'width': image.width, 'height': image.height}}
            emit({'id': request['id'], 'ok': True, 'result': result})
        except Exception as error:
            emit({'id': request['id'], 'ok': False, 'message': f'{type(error).__name__}: {error}'})


def asr_worker(model_path, audio_path, start_ms=0):
    os.environ['HF_HUB_OFFLINE'] = '1'
    with contextlib.redirect_stdout(sys.stderr):
        from faster_whisper import WhisperModel
        # CPU int8 is explicit for local ASR; this does not change the OCR GPU-only policy.
        model = WhisperModel(model_path, device='cpu', compute_type='int8', local_files_only=True, cpu_threads=max(1, min(4, (os.cpu_count() or 2) // 2)))
    if len(sys.argv)>5:
        import numpy as np
        import wave
        with wave.open(audio_path,'rb') as wav:
            if (wav.getnchannels(),wav.getsampwidth(),wav.getframerate()) != (2,2,16000):
                raise ValueError('请提供每人独占一个声道的 16 kHz 双声道 PCM16 WAV')
            offsets=json.loads(sys.argv[5])
            for index, label in enumerate(('A（左声道）','B（右声道）')):
                start=offsets[index]
                wav.setpos(min(wav.getnframes(),start*16))
                while True:
                    block=wav.readframes(16000*300)
                    if not block:
                        break
                    audio=np.frombuffer(block,dtype='<i2')[index::2].astype(np.float32)/32768
                    segments,_=model.transcribe(audio,beam_size=5,vad_filter=True,word_timestamps=True)
                    for segment in segments:
                        if segment.text.strip():
                            emit({'segment':{'startMs':start+round(segment.start*1000),'endMs':start+round(segment.end*1000),
                                             'text':segment.text.strip(),'speaker':label}})
                    start+=round(len(audio)/16)
        emit({'done':True})
        return
    with contextlib.redirect_stdout(sys.stderr):
        segments, _ = model.transcribe(audio_path, beam_size=5, vad_filter=True, word_timestamps=True, clip_timestamps=str(start_ms / 1000) if start_ms else '0')
    for segment in segments:
        text = segment.text.strip()
        if text:
            emit({'segment': {'startMs': round(segment.start * 1000), 'endMs': round(segment.end * 1000), 'text': text}})
    emit({'done': True})


if __name__ == '__main__':
    try:
        if sys.argv[1] == 'layout':
            sys.path.insert(0, str(Path(__file__).resolve().parent))
            from layout_reader import layout_worker
            layout_worker(sys.argv[2])
        elif sys.argv[1] == 'watermark':
            sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vendor' / 'watermark'))
            from marked import process
            emit(process(json.load(sys.stdin)))
        elif sys.argv[1] in ('video_comparison','forensics','detect','forensic_export','detect-frame'):
            resources = Path(sys.executable).resolve().parents[2]
            assets = resources / 'office-runtime' / 'forensics'
            font = resources / 'office-fonts' / 'NotoSerifSC-Regular.ttf'
            if resources.name == 'assets-src':
                resources = resources.parent / 'out' / 'app-dir' / 'resources'
            site = resources / 'watermark' / 'py311-site'
            sys.path[:0] = [str(site), str(Path(__file__).resolve().parent / 'forensics')]
            if sys.argv[1] == 'detect-frame':
                sys.path.insert(0, str(assets))
                from detector import detect_frame
                cache = {}
                for line in sys.stdin:
                    payload = json.loads(line)
                    try:
                        result = detect_frame(assets / 'aigc', payload, cache)
                    except FileNotFoundError:
                        result = dict(status='unavailable', reason='AI 检测权重未配置')
                    except (ValueError, KeyError, TypeError, AttributeError):
                        result = dict(status='unavailable', reason='AI 检测权重完整性校验失败')
                    except Exception:
                        result = dict(status='unavailable', reason='本机 AI 检测无法完成')
                    emit(dict(id=payload['id'], ok=True, result=result))
                sys.exit(0)
            if sys.argv[1] in ('detect','forensic_export'):
                sys.path.insert(0,str(assets))
                try:
                    payload = json.load(sys.stdin)
                    if sys.argv[1]=='detect':
                        from detector import analyze
                        emit({'report': analyze(payload, assets)})
                    else:
                        from report import export
                        export(payload, font)
                    emit({'done':True})
                except ValueError as exc:
                    emit({'error':str(exc)})
                except ImportError:
                    emit({'error':'model_runtime_missing'})
                raise SystemExit(0)
            if sys.argv[1] == 'forensics':
                from aigc_sampling import run
            else:
                from video_comparison import run
            emit(run(json.load(sys.stdin)))
        elif sys.argv[1] == 'ocr':
            ocr_worker(sys.argv[2])
        else:
            asr_worker(sys.argv[2], sys.argv[3], int(sys.argv[4]) if len(sys.argv) > 4 else 0)
    except Exception as error:
        emit({'error': f'{type(error).__name__}: {error}'})
        raise SystemExit(1)
