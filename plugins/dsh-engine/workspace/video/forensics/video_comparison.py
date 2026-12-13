"""Local visual correspondences. All times and matches are sampled technical leads."""
import hashlib
import math
from pathlib import Path
import cv2
import numpy as np


def digest(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def fingerprint(image):
    grid = cv2.resize(image, (32, 32), interpolation=cv2.INTER_AREA)
    low = cv2.dct(grid.astype(np.float32))[:8, :8].reshape(-1)[1:]
    return int.from_bytes(np.packbits(low > np.median(low)).tobytes(), 'big')


def signatures(gray):
    height, width = gray.shape
    for side, image in [('normal', gray), ('mirror', cv2.flip(gray, 1))]:
        for inset in (0, 5, 10, 15, 20):
            x, y = width*inset//100, height*inset//100
            yield fingerprint(image[y:height-y, x:width-x]), side, inset


def features(gray):
    keys, desc = cv2.ORB_create(nfeatures=600, fastThreshold=12).detectAndCompute(gray, None)
    return np.float32([key.pt for key in keys]), desc


def evidence(left, right):
    a, one = left
    b, two = right
    if one is None or two is None or len(two) < 2:
        return 0
    pairs = cv2.BFMatcher(cv2.NORM_HAMMING).knnMatch(one, two, k=2)
    good = [p for p, q in pairs if p.distance < 0.75*q.distance and p.distance < 62]
    if len(good) < 8:
        return 0
    src = np.float32([a[p.queryIdx] for p in good])
    dst = np.float32([b[p.trainIdx] for p in good])
    matrix, mask = cv2.estimateAffinePartial2D(src, dst, ransacReprojThreshold=4)
    if matrix is None or mask.mean() < 0.45:
        return 0
    return int(mask.sum())


def analyze_ai(frames, enabled):
    # Optional, explicitly installed NCHW binary classifiers. No network fallback.
    status = {'limit': 6, 'sampleTimesMs': [ts for ts, _ in frames], 'models': []}
    if not enabled:
        return dict(status, state='not_requested')
    model_dir = Path(__file__).resolve().parent / 'models'
    for name in ('general', 'community'):
        path = model_dir / (name + '.onnx')
        record = {'model': name, 'state': 'missing', 'scores': []}
        status['models'].append(record)
        if not path.is_file():
            continue
        try:
            from json import loads
            config = loads(path.with_suffix('.json').read_text('utf-8'))
            record['sha256'] = digest(path)
            if record['sha256'] != config['sha256']:
                raise ValueError('weights changed')
            size = config['input_size']
            if not isinstance(size, int) or not 32 <= size <= 1024:
                raise ValueError('model input')
            network = cv2.dnn.readNetFromONNX(str(path))
            for ts, frame in frames:
                tensor = cv2.dnn.blobFromImage(frame, 1/255, (size, size), swapRB=True, crop=True)
                for channel in range(3):
                    tensor[0, channel] = (tensor[0, channel]-config['image_mean'][channel])/config['image_std'][channel]
                network.setInput(tensor)
                logits = network.forward().reshape(-1)
                if config['output_kind'] == 'sigmoid' and logits.size == 1:
                    score = 1/(1+math.exp(-float(logits[0])))
                elif config['output_kind'] == 'softmax' and logits.size == 2:
                    scores = np.exp(logits-np.max(logits))
                    score = float(scores[config['fake_index']]/scores.sum())
                else:
                    raise ValueError('model output')
                if not math.isfinite(score):
                    raise ValueError('invalid score')
                record['scores'].append({'timeMs': ts, 'score': round(score, 6)})
            record['state'] = 'sampled' if record['scores'] else 'no_frames'
        except (cv2.error, ValueError, KeyError, OSError, TypeError, IndexError, OverflowError):
            record['state'] = 'failed'
    return dict(status, state='sampled' if all(m['state']=='sampled' for m in status['models']) else 'unavailable')


def decode(asset, limit, source=False):
    path = asset['path']
    cap = cv2.VideoCapture(path, cv2.CAP_FFMPEG)
    try:
        fps, total = cap.get(cv2.CAP_PROP_FPS), int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if not cap.isOpened() or not 0 < fps <= 1000 or total < 1:
            raise ValueError('video_decode_failed')
        step = max(1, round(fps/2), math.ceil(total/limit))
        indices = list(range(0, total, step))
        sample = set(np.linspace(0, len(indices)-1, min(6, len(indices)), dtype=int))
        frames, excluded, samples = [], [], []
        metadata = {k: v for k, v in asset.items() if k != 'path'}
        metadata.update(sha256=digest(path), durationMs=round(total*1000/fps), fps=fps,
                        frames=total, sampled=len(indices), excluded=excluded, timeBasis='PTS')
        previous = -1
        for i, index in enumerate(indices):
            if index and not cap.set(cv2.CAP_PROP_POS_FRAMES, index):
                raise ValueError('video_seek_failed')
            ok, frame = cap.read()
            if not ok:
                excluded.append({'frame': index, 'reason': 'decode_failed'})
                continue
            ts = round(cap.get(cv2.CAP_PROP_POS_MSEC))
            if ts <= previous:
                ts = round(index*1000/fps)
                metadata['timeBasis'] = 'estimated_fps'
            previous = ts
            if not source and i in sample:
                samples.append((ts, cv2.resize(frame, (384, 384), interpolation=cv2.INTER_AREA)))
            gray = cv2.cvtColor(cv2.resize(frame, (384, 256), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
            if gray.std() < 9 or cv2.Laplacian(gray, cv2.CV_32F).var() < 15:
                excluded.append({'frame': index, 'timeMs': ts, 'reason': 'low_information'})
                continue
            record = {'time': ts, 'index': index, 'orb': features(gray),
                      'hash': hashlib.sha256(gray.tobytes()).hexdigest()}
            if source:
                record['variants'] = list(signatures(gray))
            else:
                record['phash'] = fingerprint(gray)
                record['mirror'] = features(cv2.flip(gray, 1))
            frames.append(record)
        if previous < 0:
            raise ValueError('video_decode_failed')
        metadata['fingerprints'] = [{'timeMs': r['time'], 'frame': r['index'], 'graySha256': r['hash']} for r in frames]
        return metadata, frames, samples
    finally:
        cap.release()


def compare(original, frames):
    candidates, matches = [], []
    for target in frames:
        ranks = []
        for ref in original:
            distance, side, inset = min(((target['phash'] ^ bits).bit_count(), side, inset)
                                        for bits, side, inset in ref['variants'])
            ranks.append((distance, ref['time'], side, inset, ref))
        best = None
        for distance, ts, side, inset, ref in sorted(ranks, key=lambda item: item[:2])[:5]:
            if distance > 24:
                continue
            count = evidence(ref['orb'], target['mirror' if side == 'mirror' else 'orb'])
            row = {'sourceMs': ts, 'suspectMs': target['time'], 'transform': side,
                   'cropInsetPct': inset, 'hamming': distance, 'inliers': count}
            if best is None or count-2*distance > best['inliers']-2*best['hamming']:
                best = row
        if best:
            candidates.append(best)
            if best['inliers'] >= 12 and best['hamming'] <= 21:
                matches.append(best)
    # No inferred duration across gaps, isolated frames, repeats or scene cuts.
    intervals = []
    for first, last in zip(matches, matches[1:]):
        dt = last['suspectMs']-first['suspectMs']
        ds = last['sourceMs']-first['sourceMs']
        if 0 < dt <= 1000 and ds > 0 and abs(dt-ds) <= 120 and first['transform'] == last['transform']:
            intervals.append({'fromMs': first['suspectMs'], 'toMs': last['suspectMs'],
                              'sourceFromMs': first['sourceMs'], 'sourceToMs': last['sourceMs']})
    return {'candidates': candidates, 'matches': matches, 'intervals': intervals,
            'matchedMs': sum(row['toMs']-row['fromMs'] for row in intervals)}


def run(request):
    cv2.setNumThreads(1)
    source, originals, _ = decode(request['source'], request['samples'], True)
    results = []
    for item in request['suspects']:
        asset, frames, samples = decode(item, request['samples'])
        results.append({'asset': asset, **compare(originals, frames),
                        'ai': analyze_ai(samples, request['includeAi'])})
    return {'source': source, 'comparisons': results, 'method': 'DCT-pHash63 + ORB / affine RANSAC',
            'opencv': cv2.__version__, 'sampleLimit': request['samples'], 'legalFactsDetermined': False,
            'limitations': '技术候选，仅核对抽样画面。相邻等速匹配点间估算时长，长间隔不外推。低信息帧已排除，可能漏检短片段、变速或重度裁切。模型最多抽六帧，不能推及整片。'}

