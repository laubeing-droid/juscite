"""本机技术线索。仅使用随包固定版 CPU 模型，不作身份或真实性判断。"""
import hashlib
import json
import math
from statistics import median
from pathlib import Path
import wave

import numpy as np
from PIL import Image

MANIFEST = {
    'aigc': 'bfeab4f2055035fdac394997130c8aed2b7ec771bed9e31f558bc31a6a194eea',
    'audio': '16b9b13aad0c2570109b3f40d407dde22dff2babbdaf24942498b2211cf5d2a7',
}


def checked(data, expected):
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError('model_digest_mismatch')
    return data


def manifest(root):
    path = root / 'manifest.json'
    raw = path.read_bytes()
    entries = json.loads(raw)
    for key, entry in entries.items():
        if key not in ('community','vad') and entry.get('fake_index') != int(key == 'face'):
            raise ValueError('model_label_invalid')
    checked(raw, MANIFEST[root.name])
    return entries


def load(root, row, cache=None):
    import onnxruntime as ort
    binary = b''.join((root / (row['file'] + '.%02d' % i)).read_bytes() for i in range(row['parts']))
    checked(binary, row['sha256'])
    if cache is not None:
        session = cache.get(row['sha256'])
        if session is not None:
            return session
        cache.clear()
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 2
    opts.inter_op_num_threads = 1
    session = ort.InferenceSession(binary, opts, providers=['CPUExecutionProvider'])
    if cache is not None:
        cache[row['sha256']] = session
    return session


def score(raw, index):
    vector = raw.astype(np.float64).reshape(-1)
    if not np.isfinite(vector).all() or vector.size != (1 if index is None else 2):
        raise ValueError('model_output_invalid')
    if index is None:
        vector = np.array([0., vector[0]])
        index = 1
    exp = np.exp(vector - vector.max())
    return round(float(exp[index] / exp.sum()), 6)


def agreement(values):
    if not values:
        return 'insufficient'
    if min(values) >= .8:
        return 'high'
    if max(values) <= .2:
        return 'low'
    return 'uncertain'


def pixels(path, spec):
    with Image.open(path) as original:
        image = original.convert('RGB')
    size = spec['size']
    if 'shortest_edge' in size:
        ratio = size['shortest_edge'] / min(image.size)
        target = tuple(int(v * ratio) for v in image.size)
    else:
        target = (size['width'], size['height'])
    if math.prod(target) > 48000000:
        raise ValueError('forensic_pixel_limit')
    image = image.resize(target, Image.Resampling(spec['resample']))
    if spec.get('do_center_crop'):
        length = spec['crop_size']
        x, y = ((v-length)//2 for v in target)
        image = image.crop((x, y, x+length, y+length))
    data = np.asarray(image, dtype='float32') / 255
    data -= np.asarray(spec['image_mean'], dtype='float32')
    data /= np.asarray(spec['image_std'], dtype='float32')
    return np.ascontiguousarray(data.transpose(2, 0, 1)[None])


def preprocessing(root, key, model):
    folder = (root / model['file']).parent
    config = json.loads(checked((folder/'config.json').read_bytes(), model['config.json']))
    prep = json.loads(checked((folder/'preprocessor_config.json').read_bytes(), model['preprocessor_config.json']))
    index = model.get('fake_index')
    if key != 'community' and config['id2label'].get(str(index)) != ('ai' if key == 'general' else 'Deepfake'):
        raise ValueError('model_label_invalid')
    return prep, index


def detect_frame(root, request, cache):
    key = request['engine']
    model = manifest(root)[key]
    prep, index = preprocessing(root, key, model)
    from io import BytesIO
    from base64 import b64decode
    arr = pixels(BytesIO(b64decode(request['image_base64'], validate=True)), prep)
    session = load(root, model, cache)
    value = score(session.run(None, {'pixel_values': arr})[0], index)
    return dict(status='completed', engine=key, synthetic_score=value, band=agreement([value]),
                score_calibrated=False, interpretation='uncalibrated_model_score_not_authenticity_probability',
                model=model['source'], version=model['revision'], sha256=model['sha256'])


def visual(root, request):
    models = manifest(root)
    samples = request['samples']
    rows = [dict(timeMs=s.get('timeMs'), frameIndex=s.get('frameIndex'), scores={}) for s in samples]
    versions = {}
    for key, model in models.items():
        prep, index = preprocessing(root, key, model)
        session = load(root, model)
        for row, item in zip(rows, samples):
            image = request['path'] if request['kind'] == 'image' else item['path']
            arr = pixels(image, prep)
            output = session.run(None, {'pixel_values': arr})[0]
            row['scores'][key] = score(output, index)
        versions[key] = model
        del session
    for row in rows:
        row['agreement'] = agreement([row['scores'][k] for k in ('general','community')])
    bands = {r['agreement'] for r in rows}
    summary = {}
    for key in models:
        scores = [r['scores'][key] for r in rows]
        summary[key] = dict(median=median(scores), low=sum(v<=.2 for v in scores), high=sum(v>=.8 for v in scores))
    opposed = sum(min(r['scores']['general'],r['scores']['community'])<=.2 and
                  max(r['scores']['general'],r['scores']['community'])>=.8 for r in rows)
    face_applicable = bool(request.get('faceApplicable'))
    if not face_applicable:
        del summary['face']
        for row in rows:
            del row['scores']['face']
    return dict(models=versions, faceApplicable=face_applicable, samples=rows, agreement=next(iter(bands)) if len(bands)==1 else 'uncertain',
                summary=summary, opposed=opposed, rule='two-model-agreement-v1-low0.2-high0.8',
                limits='双模型分别列值，不平均。人脸模型仅适用含人脸图像，不识别身份。视频只测所列派生帧，未采样时段未知。')


def voice(root, request):
    models = manifest(root)
    with wave.open(request['samples'][0]['path'], 'rb') as stream:
        if (stream.getframerate(),stream.getsampwidth(),stream.getnchannels()) != (16000,2,1):
            raise ValueError('forensic_decode_failed')
        n = stream.getnframes()
        if n > 300 * 16000:
            raise ValueError('forensic_audio_too_long')
        if n == 0:
            raise ValueError('forensic_decode_failed')
        audio = np.frombuffer(stream.readframes(n),dtype='<i2').astype('float32') / 32768
    vad = load(root, models['vad'])
    classifier = load(root, models['aasist'])
    state = np.zeros((2,1,128),dtype='float32')
    prefix = np.zeros((1,64),dtype='float32')
    rate = np.array(16000,dtype=np.int64)
    activity = []
    for start in range(0,n,512):
        block = audio[start:start+512]
        buf = np.concatenate((prefix,np.pad(block,(0,512-block.size))[None]),axis=1)
        probability, state = vad.run(None,{'input':buf,'state':state,'sr':rate})
        if not np.isfinite(probability).all():
            raise ValueError('model_output_invalid')
        activity.append(float(probability[0,0]) >= .5)
        prefix = buf[:,-64:]
    width = 64600
    last = max(0,n-width)
    starts = [*range(0,last,width//2),last]
    windows = []
    coverage = np.zeros(n,dtype=bool)
    for start in starts:
        stop = min(n,start+width)
        data = audio[start:stop]
        fraction = float(np.mean(activity[start//512:math.ceil(stop/512)]))
        reason = None
        rms = math.sqrt(float(np.mean(data.astype('float64')**2)))
        clipping = float(np.mean(np.abs(data)>=.999))
        if rms < .001:
            reason = '静音或信号过弱'
        elif clipping > .05:
            reason = '削波过多'
        elif fraction < .2:
            reason = '语音不足'
        value = None
        if not reason:
            samples = np.resize(data,(1,width))
            value = score(classifier.run(None,{'waveform':samples})[0],0)
            coverage[start:stop] = True
        windows.append(dict(startMs=start/16,endMs=stop/16,voiceFraction=round(fraction,4),
          rmsDbfs=round(20*math.log10(max(rms,1e-12)),2),clippingFraction=round(clipping,6),
          pcmSha256=hashlib.sha256(data.tobytes()).hexdigest(),band='excluded' if reason else agreement([value]),
          repeatedPadding=data.size<width,excluded=reason,score=value))
    return dict(models=models,samples=windows,durationMs=n/16,coveredMs=int(coverage.sum())/16,
      method=dict(sampleRate=16000,windowSamples=width,strideSamples=width//2,padding='repeat',normalization='none',
                  minSpeechFraction=.2,minRms=.001,maxClipping=.05),
      agreement='review' if coverage.any() else 'insufficient',
      limits='16 kHz 单声道，固定幅值换算，不增益归一化。短音重复补齐。中文、电话编解码和新型生成器未独立验证，不判断说话人身份。')


def analyze(request, assets):
    try:
        report = voice(assets/'audio',request) if request['kind']=='audio' else visual(assets/'aigc',request)
        return dict(report,kind=request['kind'],calibrated=False,status='completed',legal='UNKNOWN')
    except FileNotFoundError as exc:
        raise ValueError('model_missing') from exc
