"""OCR text layout assembly, CJK cleanup, and PaddleOCR model directory resolution."""

import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional


def _bbox_rect(bbox: Any) -> Optional[tuple[float, float, float, float]]:
    """Normalize OCR bbox variants to x0, y0, x1, y1."""
    if bbox is None:
        return None
    try:
        if hasattr(bbox, "tolist"):
            bbox = bbox.tolist()
        if len(bbox) == 4 and all(isinstance(item, (int, float)) for item in bbox):
            x0, y0, x1, y1 = [float(item) for item in bbox]
            return min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)
        points = []
        for pt in bbox:
            if hasattr(pt, "tolist"):
                pt = pt.tolist()
            if len(pt) >= 2:
                points.append((float(pt[0]), float(pt[1])))
        if points:
            xs, ys = [p[0] for p in points], [p[1] for p in points]
            return min(xs), min(ys), max(xs), max(ys)
    except Exception:
        return None
    return None


def _median(values: List[float], default: float) -> float:
    values = sorted(v for v in values if v > 0)
    if not values:
        return default
    mid = len(values) // 2
    return values[mid] if len(values) % 2 else (values[mid - 1] + values[mid]) / 2


def _is_cjk_or_punctuation(char: str) -> bool:
    return bool(re.match(r"[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef，。；：？！、）】》」』]", char))


def _needs_space(prev: str, current: str, gap: float, median_height: float) -> bool:
    if not prev or not current or _is_cjk_or_punctuation(prev[-1]) or _is_cjk_or_punctuation(current[0]):
        return False
    return gap > max(2.0, median_height * 0.12)


def _normalize_ocr_blocks(blocks: List[Dict[str, Any]]):
    positioned, unpositioned = [], []
    for block in blocks:
        text = str(block.get("text", "")).strip()
        if not text:
            continue
        rect = _bbox_rect(block.get("bbox"))
        if rect is None:
            unpositioned.append(text)
            continue
        x0, y0, x1, y1 = rect
        positioned.append({"text": text, "x0": x0, "y0": y0, "x1": x1, "y1": y1,
                           "cy": (y0 + y1) / 2, "height": max(1.0, y1 - y0)})
    return positioned, unpositioned


def _group_ocr_lines(positioned: List[Dict[str, Any]], line_threshold: float) -> List[List[Dict[str, Any]]]:
    lines: List[List[Dict[str, Any]]] = []
    for item in sorted(positioned, key=lambda part: (part["cy"], part["x0"])):
        target = None
        for line in reversed(lines[-3:]):
            if abs(item["cy"] - sum(p["cy"] for p in line) / len(line)) <= line_threshold:
                target = line
                break
        if target is None:
            lines.append([item])
        else:
            target.append(item)
    return lines


def _assemble_ocr_text(blocks: List[Dict[str, Any]]) -> str:
    """Assemble OCR blocks into readable lines using their coordinates."""
    positioned, unpositioned = _normalize_ocr_blocks(blocks)
    if not positioned:
        return "\n".join(unpositioned).strip()
    median_height = _median([item["height"] for item in positioned], 14.0)
    lines = _group_ocr_lines(positioned, max(4.0, median_height * 0.65))
    assembled, prev_bottom = [], None
    paragraph_gap = max(10.0, median_height * 1.65)
    for line in lines:
        line.sort(key=lambda part: part["x0"])
        if prev_bottom is not None and min(p["y0"] for p in line) - prev_bottom > paragraph_gap:
            assembled.append("")
        pieces, prev_right = [], None
        for part in line:
            if pieces and prev_right is not None and _needs_space(pieces[-1], part["text"], part["x0"] - prev_right, median_height):
                pieces.append(" ")
            pieces.append(part["text"])
            prev_right = part["x1"]
        assembled.append("".join(pieces).strip())
        prev_bottom = max(p["y1"] for p in line)
    assembled.extend(unpositioned)
    return "\n".join(assembled).strip()


def clean_tesseract_text(text: str) -> str:
    """清理 Tesseract OCR 后的冗余空格，保留中英文之间的合理间距。"""
    if not text:
        return text
    text = re.sub(r'([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])[ \t]+([\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])', r'\1\2', text)
    text = re.sub(r'([\u4e00-\u9fff])[ \t]+([，。；：？！、）】》」\'"])', r'\1\2', text)
    text = re.sub(r'([（【「『])[ \t]+([\u4e00-\u9fff])', r'\1\2', text)
    return re.sub(r' {2,}', ' ', text).strip()


def _paddle_model_dirs() -> Dict[str, str]:
    """Resolve bundled PaddleOCR models without triggering downloads."""
    raw_root = os.environ.get("JUSCITE_PADDLEOCR_MODEL_ROOT") or os.environ.get("PADDLEOCR_MODEL_ROOT")
    if not raw_root:
        return {}
    root = Path(raw_root).expanduser()
    v6_map = {
        "doc_orientation_classify_model_dir": "PP-LCNet_x1_0_doc_ori",
        "doc_unwarping_model_dir": "UVDoc",
        "textline_orientation_model_dir": "PP-LCNet_x1_0_textline_ori",
        "text_detection_model_dir": "PP-OCRv6_medium_det",
        "text_recognition_model_dir": "PP-OCRv6_medium_rec",
    }
    v6 = {arg: str(d) for arg, name in v6_map.items() if (d := root / name).is_dir()}
    if "text_detection_model_dir" in v6 and "text_recognition_model_dir" in v6:
        return v6
    v4_map = {"text_detection_model_dir": "PP-OCRv4_mobile_det", "text_recognition_model_dir": "PP-OCRv4_mobile_rec"}
    return {arg: str(d) for arg, name in v4_map.items() if (d := root / name).is_dir()}


def _paddle_model_options(model_dirs: Dict[str, str]) -> Dict[str, Any]:
    options: Dict[str, Any] = dict(model_dirs)
    det_dir = model_dirs.get("text_detection_model_dir")
    rec_dir = model_dirs.get("text_recognition_model_dir")
    if not (det_dir and rec_dir):
        return options
    det_name, rec_name = Path(det_dir).name, Path(rec_dir).name
    if det_name == "PP-OCRv6_medium_det" or (det_name == "PP-OCRv4_mobile_det" and rec_name == "PP-OCRv4_mobile_rec"):
        options.update(
            text_detection_model_name=det_name,
            text_recognition_model_name=rec_name,
            use_doc_orientation_classify=False,
            use_doc_unwarping=False,
            use_textline_orientation=False,
        )
    return options
