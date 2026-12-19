#!/usr/bin/env python3
"""Extract one representative keyframe from a video using OpenCV."""

import argparse
import json
import os
import sys
from pathlib import Path

try:
    import cv2
    import numpy as np
except ImportError:
    cv2 = None
    np = None


def _load_manifest(path):
    if os.path.isfile(path):
        try:
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            data.setdefault("videos", {})
            return data
        except (OSError, json.JSONDecodeError):
            pass
    return {"version": 1, "videos": {}}


def _record_manifest(path, manifest, video_path, result):
    manifest["videos"][video_path] = result
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)
    return result


def calculate_frame_diff(frame1, frame2):
    """计算两帧之间的差异（灰度直方图差异）"""
    if frame1 is None or frame2 is None:
        return 0.0
    
    # 转换为灰度图
    gray1 = cv2.cvtColor(frame1, cv2.COLOR_BGR2GRAY)
    gray2 = cv2.cvtColor(frame2, cv2.COLOR_BGR2GRAY)
    
    # 计算直方图
    hist1 = cv2.calcHist([gray1], [0], None, [256], [0, 256])
    hist2 = cv2.calcHist([gray2], [0], None, [256], [0, 256])
    
    # 归一化
    cv2.normalize(hist1, hist1, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
    cv2.normalize(hist2, hist2, alpha=0, beta=1, norm_type=cv2.NORM_MINMAX)
    
    # 计算相关性（越小表示差异越大）
    correlation = cv2.compareHist(hist1, hist2, cv2.HISTCMP_CORREL)
    
    # 返回差异度（1 - 相关性）
    return 1.0 - correlation


def find_scene_change_frame(video_path, threshold=0.35, sample_rate=30):
    """
    查找场景变化最明显的帧
    
    Args:
        video_path: 视频文件路径
        threshold: 场景变化阈值（0-1），越大越严格
        sample_rate: 采样率，每N帧检测一次
    
    Returns:
        (frame, timestamp_seconds, frame_index) 或 (None, None, None)
    """
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return None, None, None
    
    fps = cap.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        fps = 25.0  # 默认帧率
    
    prev_frame = None
    max_diff = 0.0
    best_frame = None
    best_timestamp = None
    best_index = None
    
    frame_count = 0
    
    while True:
        ret, frame = cap.read()
        if not ret:
            break
        
        # 按采样率跳帧
        if frame_count % sample_rate == 0:
            if prev_frame is not None:
                diff = calculate_frame_diff(prev_frame, frame)
                
                # 如果差异超过阈值且大于当前最大差异，更新最佳帧
                if diff > threshold and diff > max_diff:
                    max_diff = diff
                    best_frame = frame.copy()
                    best_timestamp = frame_count / fps
                    best_index = frame_count
            
            prev_frame = frame.copy()
        
        frame_count += 1
    
    cap.release()
    
    return best_frame, best_timestamp, best_index


def extract_middle_frame(video_path):
    """提取视频中点帧"""
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return None, None, None
    
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS)
    if fps <= 0:
        fps = 25.0
    
    middle_frame_index = total_frames // 2
    
    # 定位到中点帧
    cap.set(cv2.CAP_PROP_POS_FRAMES, middle_frame_index)
    ret, frame = cap.read()
    cap.release()
    
    if not ret:
        return None, None, None
    
    timestamp = middle_frame_index / fps
    return frame, timestamp, middle_frame_index


def extract(video_path, output_dir, resume=False, threshold=0.35, sample_rate=30):
    """
    提取视频关键帧
    
    Args:
        video_path: 视频文件路径
        output_dir: 输出目录
        resume: 是否跳过已处理的视频
        threshold: 场景变化阈值
        sample_rate: 采样率
    """
    if cv2 is None or np is None:
        return {
            "success": False,
            "video_path": video_path,
            "image": None,
            "timestamp_seconds": None,
            "selection": None,
            "error": "opencv-python is required; install it with: pip install opencv-python"
        }
    
    video_path = str(Path(video_path).resolve())
    output_dir = str(Path(output_dir).resolve())
    stem = Path(video_path).stem
    output_path = os.path.join(output_dir, f"{stem}_keyframe.png")
    os.makedirs(output_dir, exist_ok=True)
    
    manifest_path = os.path.join(output_dir, "manifest.json")
    manifest = _load_manifest(manifest_path)
    
    def finish(result):
        return _record_manifest(manifest_path, manifest, video_path, result)
    
    if not os.path.isfile(video_path):
        return finish({
            "success": False,
            "video_path": video_path,
            "image": output_path,
            "timestamp_seconds": None,
            "selection": None,
            "error": f"Video file not found: {video_path}"
        })
    
    # 检查是否已处理
    previous = manifest["videos"].get(video_path)
    if resume and previous and previous.get("success"):
        if os.path.isfile(output_path) and os.path.getsize(output_path) > 0:
            return previous
    
    try:
        # 尝试查找场景变化帧
        frame, timestamp, frame_index = find_scene_change_frame(
            video_path, threshold=threshold, sample_rate=sample_rate
        )
        
        selection = "scene-change"
        
        # 如果没有找到场景变化帧，使用中点帧
        if frame is None:
            frame, timestamp, frame_index = extract_middle_frame(video_path)
            selection = "midpoint"
        
        if frame is None:
            return finish({
                "success": False,
                "video_path": video_path,
                "image": output_path,
                "timestamp_seconds": None,
                "selection": None,
                "error": "Failed to read video frames; the file may be corrupted or in an unsupported format"
            })
        
        # 保存帧为PNG
        success = cv2.imwrite(output_path, frame)
        
        if not success or not os.path.isfile(output_path) or os.path.getsize(output_path) == 0:
            return finish({
                "success": False,
                "video_path": video_path,
                "image": output_path,
                "timestamp_seconds": timestamp,
                "selection": selection,
                "error": "Failed to save frame as PNG"
            })
        
        return finish({
            "success": True,
            "video_path": video_path,
            "image": os.path.abspath(output_path),
            "timestamp_seconds": round(timestamp, 1) if timestamp else None,
            "frame_index": frame_index,
            "selection": selection,
            "error": None
        })
    
    except Exception as exc:
        return finish({
            "success": False,
            "video_path": video_path,
            "image": output_path,
            "timestamp_seconds": None,
            "selection": None,
            "error": f"Exception during processing: {str(exc)}"
        })


def _image_complete(path):
    return os.path.isfile(path) and os.path.getsize(path) > 0


def _ensure_video_dependency_paths():
    import sys as _sys
    candidates = []
    for key in ("JUSCITE_PY311_SITE", "JUSCITE_FITZ_SITE"):
        value = os.environ.get(key, "").strip()
        if value:
            candidates.append(Path(value))
    for parent in Path(_sys.executable).resolve().parents[:3]:
        candidates.append(parent / "watermark" / "py311-site")
    build_repo = os.environ.get("JUSCITE_BUILD_REPO", "").strip()
    if build_repo:
        root = Path(build_repo)
        candidates.append(root / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
    for parent in Path(__file__).resolve().parents[:7]:
        candidates.append(parent / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
        candidates.append(parent / "packaging" / "assets-src" / "watermark" / "py311-site")
    for candidate in candidates:
        try:
            text = str(candidate)
            if candidate.is_dir() and text not in _sys.path:
                _sys.path.append(text)
        except OSError:
            continue


def extract_keyframes(video_path, output_dir, count=5, resume=False):
    """Extract deterministic, evenly distributed representative frames."""
    global cv2, np
    if cv2 is None or np is None:
        try:
            _ensure_video_dependency_paths()
            import cv2 as _cv2
            import numpy as _np
            cv2, np = _cv2, _np
        except Exception:
            pass
    if cv2 is None or np is None:
        return {
            "success": False,
            "video_path": str(video_path),
            "images": [],
            "error": "opencv-python is required; install it with: pip install opencv-python",
        }

    video_path = str(Path(video_path).resolve())
    output_dir = str(Path(output_dir).resolve())
    os.makedirs(output_dir, exist_ok=True)
    stem = Path(video_path).stem
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return {"success": False, "video_path": video_path, "images": [], "error": "Cannot open video"}
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    if total <= 0:
        cap.release()
        return {"success": False, "video_path": video_path, "images": [], "error": "Video has no readable frames"}

    indices = sorted(set(round(i * (total - 1) / max(count - 1, 1)) for i in range(count)))
    images, timestamps = [], []
    try:
        for number, frame_index in enumerate(indices, 1):
            output_path = os.path.join(output_dir, f"{stem}_frame_{number:03d}.png")
            if resume and _image_complete(output_path):
                images.append(os.path.abspath(output_path))
                timestamps.append(round(frame_index / fps, 1))
                continue
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_index)
            ret, frame = cap.read()
            if not ret or not cv2.imwrite(output_path, frame):
                continue
            images.append(os.path.abspath(output_path))
            timestamps.append(round(frame_index / fps, 1))
    finally:
        cap.release()
    return {
        "success": bool(images),
        "video_path": video_path,
        "images": images,
        "timestamps_seconds": timestamps,
        "selection": "evenly-spaced",
        "error": None if images else "Failed to extract video frames",
    }


def main():
    parser = argparse.ArgumentParser(
        description="Extract one representative video frame as PNG using OpenCV"
    )
    parser.add_argument("video_path", help="Path to video file")
    parser.add_argument("--output_dir", required=True, help="Output directory for keyframe")
    parser.add_argument("--resume", action="store_true", help="Skip already processed videos")
    parser.add_argument("--count", type=int, default=1, help="Number of representative frames (default: 1)")
    parser.add_argument(
        "--threshold", type=float, default=0.35,
        help="Scene change detection threshold (0-1, default: 0.35)"
    )
    parser.add_argument(
        "--sample_rate", type=int, default=30,
        help="Sample every N frames for scene detection (default: 30)"
    )
    
    args = parser.parse_args()
    
    if args.count > 1:
        result = extract_keyframes(args.video_path, args.output_dir, args.count, args.resume)
    else:
        result = extract(
            args.video_path,
            args.output_dir,
            args.resume,
            args.threshold,
            args.sample_rate
        )
    
    print(json.dumps(result, ensure_ascii=False, indent=2))
    
    if not result["success"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
