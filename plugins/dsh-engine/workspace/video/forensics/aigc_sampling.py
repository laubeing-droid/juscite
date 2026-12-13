"""Full local decoding, uniform by decoded frame index. No model verdicts."""
import json
import math
from pathlib import Path
import wave

import cv2
import numpy as np


def emit(**data):
    print(json.dumps(data), flush=True)


def check_frame(width, height):
    if width * height > 48_000_000:
        raise ValueError('forensic_pixel_limit')
    if width <= 0 or height <= 0:
        raise ValueError('forensic_invalid_media')


def decode_video_samples(path, requested):
    if requested not in (6, 12, 24):
        raise ValueError('forensic_sample_invalid')
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        if not cap.isOpened():
            raise ValueError('forensic_decode_failed')
        check_frame(cap.get(cv2.CAP_PROP_FRAME_WIDTH), cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        declared = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        if declared >= 90_000:
            raise ValueError('forensic_frame_limit')
        timestamps = []
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            check_frame(*frame.shape[:2])
            if len(timestamps) >= 89999:
                raise ValueError('forensic_frame_limit')
            ts = cap.get(cv2.CAP_PROP_POS_MSEC)
            if not math.isfinite(ts) or ts < 0 or (timestamps and ts <= timestamps[-1]):
                raise ValueError('forensic_timestamp_unavailable')
            if ts >= 1800000:
                raise ValueError('forensic_duration_limit')
            timestamps.append(ts)
            if len(timestamps) % 120 == 0:
                emit(decoded=len(timestamps))
        if not timestamps:
            raise ValueError('forensic_decode_failed')
    finally:
        cap.release()
    n = len(timestamps)
    indices = set(round(i * (n-1) / (requested-1)) for i in range(requested))
    emit(decoded=n)
    # A second sequential pass keeps decoded images out of RAM between samples.
    cap = cv2.VideoCapture(str(path), cv2.CAP_FFMPEG)
    try:
        for index, ts in enumerate(timestamps):
            ok, frame = cap.read()
            if not ok or ts != cap.get(cv2.CAP_PROP_POS_MSEC):
                raise ValueError('forensic_decode_changed')
            if index in indices:
                yield index, ts, frame
    finally:
        cap.release()


def sample(request):
    source = Path(request['path'])
    if request['kind'] == 'audio':
        audio = source.parent / 'decoded.wav'
        with wave.open(str(audio), 'rb') as stream:
            if not stream.getnframes():
                raise ValueError('forensic_decode_failed')
            duration = stream.getnframes() / stream.getframerate()
            if duration > 1800:
                raise ValueError('forensic_duration_limit')
            emit(artifact=dict(file=audio.name, derived=True, timeMs=0, durationMs=duration*1000))
        return
    if request['kind'] == 'image':
        frame = cv2.imdecode(np.fromfile(str(source), dtype=np.uint8), cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError('forensic_decode_failed')
        check_frame(*frame.shape[:2])
        frames = [(0, None, frame)]
    else:
        frames = decode_video_samples(source, request['frames'])
    for index, ts, frame in frames:
        filename = 'frame-' + str(index) + '.jpg'
        scale = min(1, 1920 / max(frame.shape[:2]))
        if scale < 1:
            frame = cv2.resize(frame, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        ok, jpeg = cv2.imencode('.jpg', frame, [cv2.IMWRITE_JPEG_QUALITY, 92])
        if not ok:
            raise ValueError('forensic_encode_failed')
        jpeg.tofile(str(source.parent / filename))
        emit(artifact=dict(file=filename, derived=True, timeMs=ts, frameIndex=index, scale=scale))


def run(request):
    try:
        sample(request)
        return {'done': True}
    except ValueError as error:
        return {'error': str(error)}
    except cv2.error as error:
        return {'error': 'forensic_pixel_limit' if 'MAX_IMAGE_PIXELS' in str(error) else 'forensic_decode_failed'}

