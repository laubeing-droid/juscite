# P06-W04 / A1180：ContextGem SaT 段落/句子神经分段（可选本机权重，不自动下载）。
#
# 来源：contextgem 1.7.0（Apache-2.0，20261206_克隆）
#   复制适配自：
#   - contextgem/internal/utils.py 1422–1648（_load_sat_model / _get_sat_model /
#     _keep_sat_model / _release_sat_model / _get_sat_model_key / _split_into_sentences）
#   - contextgem/internal/utils.py 93/101（_SAT_MODELS_IN_USE 弱引用缓存锁与
#     _SAT_MODEL_LOADING_LOCKS 单模型加载锁）、utils.py 405–427/500–512/1714–1743
#     （_is_text_content_empty / _split_text_into_paragraphs /
#     _are_paragraphs_in_text_in_order）
#   - contextgem/internal/base/documents.py 535–711（_segment_document_text /
#     _segment_sents / _split_paragraphs_into_sents / _assign_segmented_sents）
#   - contextgem/internal/base/paras_and_sents.py 90–144（_Paragraph._make_sentence：
#     句子继承段落页码/上下文与 custom_data 深拷贝）
# 转写口径：wtpsplit_lite 按需惰性导入；模型 ID 或本地目录由调用方传入，缺
# tokenizer.json/权重或未安装依赖时抛具名 sat_unavailable（不静默降级、不隐式
# 访问 Hugging Face）；分段结果必须逐字匹配原文且顺序一致，否则具名拒绝。
"""Optional SaT paragraph/sentence segmentation (local weights only, no auto download)."""

from __future__ import annotations

from copy import deepcopy
import os
from pathlib import Path
import re
import threading
import weakref


class SegmentationError(ValueError):
    """Named segmentation failure (code carries a stable machine-readable name)."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


# Same cache policy as contextgem internal/utils.py: at most one kept model between
# calls; models in use live in the weak-value dictionary; per-model loading locks.
_SAT_MODELS_IN_USE: "weakref.WeakValueDictionary[str, object]" = weakref.WeakValueDictionary()
_KEPT_SAT_MODEL: dict[str, object] = {}
_SAT_MODELS_LOCK = threading.Lock()
_SAT_MODEL_LOADING_LOCKS: dict[str, threading.Lock] = {}
_SAT_BATCH_SIZE = 16

STANDARD_SAT_MODEL_IDS = (
    "sat-3l-sm",
    "sat-3l",
    "sat-12l-sm",
    "sat-12l",
    "sat-9l",
)


def _is_text_content_empty(text: str | None) -> bool:
    if not text:
        return True
    cleaned = re.sub(r"[\x00-\x1f\x7f]", "", text).strip()
    return not cleaned or cleaned.isspace()


def _split_text_into_paragraphs(raw_text: str) -> list[str]:
    paragraphs = re.split(r"[\r\n]+", raw_text or "")
    paragraphs = [item.strip() for item in paragraphs]
    return [item for item in paragraphs if not _is_text_content_empty(item)]


def _are_paragraphs_in_text_in_order(paragraphs: list[str], document_text: str) -> bool:
    position = 0
    for paragraph in paragraphs:
        found_at = document_text.find(paragraph, position)
        if found_at == -1:
            return False
        position = found_at + len(paragraph)
    return True


def _verify_paragraphs_in_text(paragraphs: list[str], document_text: str) -> None:
    if _are_paragraphs_in_text_in_order(paragraphs, document_text):
        return
    remaining = document_text
    for paragraph in paragraphs:
        if paragraph not in remaining:
            raise SegmentationError(
                "segmentation_mismatch",
                "SaT 段落分段结果未在原文逐字匹配：拒绝篡改/漏字/重排的分段",
            )
        remaining = remaining.replace(paragraph, "", 1)


def _get_sat_model_key(model_id: object, model_dir: object = None) -> str:
    if model_dir is not None and str(model_dir).strip() != "":
        return os.path.normcase(os.path.realpath(str(model_dir)))
    raw = str(model_id or "sat-3l-sm")
    if raw in STANDARD_SAT_MODEL_IDS:
        return raw
    return os.path.normcase(os.path.realpath(raw))


def _load_sat_model(model_id: object = None, model_dir: object = None):
    raw = str(model_id or "sat-3l-sm").strip()
    directory = str(model_dir).strip() if model_dir is not None else ""
    if directory == "" and raw not in STANDARD_SAT_MODEL_IDS:
        directory = raw
    if directory != "":
        path = Path(directory)
        if not path.exists() or not path.is_dir():
            raise SegmentationError(
                "sat_unavailable",
                f"sat_unavailable: 本机 SaT 权重目录不存在或不是目录（{path.name or 'empty'}）；不自动下载",
            )
        tokenizer_path = path / "tokenizer.json"
        if not tokenizer_path.is_file():
            raise SegmentationError(
                "sat_unavailable",
                "sat_unavailable: 本机 SaT 权重目录缺少 tokenizer.json；不隐式请求 Hugging Face，请提供完整本机权重目录",
            )
        target = str(path)
        tokenizer_arg = str(tokenizer_path)
    else:
        raise SegmentationError(
            "sat_unavailable",
            "sat_unavailable: 未提供本机 SaT 权重目录（model_dir）；标准模型 ID 需要下载权重，本实现不自动下载",
        )
    try:
        from wtpsplit_lite import SaT  # noqa: PLC0415 - lazy optional dependency
    except Exception as error:  # pragma: no cover - depends on optional extra
        raise SegmentationError(
            "sat_unavailable",
            f"sat_unavailable: wtpsplit-lite 未安装或不可导入（requirements-sat.txt 钉版 0.2.0）: {type(error).__name__}",
        ) from None
    try:
        if tokenizer_arg:
            return SaT(target, tokenizer_name_or_path=tokenizer_arg)
        return SaT(target)
    except Exception as error:
        raise SegmentationError(
            "sat_unavailable",
            f"sat_unavailable: 本机 SaT 模型加载失败，不自动下载或降级: {type(error).__name__}",
        ) from None


def _keep_sat_model(key: str, model: object) -> None:
    if _KEPT_SAT_MODEL.get(key) is not model:
        _KEPT_SAT_MODEL.clear()
        _KEPT_SAT_MODEL[key] = model


def load_sat(model_id: object = None, model_dir: object = None):
    """Load (or reuse) a SaT model. Local weights/model_dir only; never downloads."""
    key = _get_sat_model_key(model_id, model_dir)
    with _SAT_MODELS_LOCK:
        model = _SAT_MODELS_IN_USE.get(key)
        if model is not None:
            _keep_sat_model(key, model)
            return model
        loading_lock = _SAT_MODEL_LOADING_LOCKS.setdefault(key, threading.Lock())
    with loading_lock:
        with _SAT_MODELS_LOCK:
            model = _SAT_MODELS_IN_USE.get(key)
        if model is None:
            model = _load_sat_model(model_id, model_dir)
        with _SAT_MODELS_LOCK:
            _SAT_MODELS_IN_USE[key] = model
            _keep_sat_model(key, model)
    return model


def release_sat() -> None:
    """Release the model kept between calls (in-use models release with their refs)."""
    with _SAT_MODELS_LOCK:
        _KEPT_SAT_MODEL.clear()


def _split_into_sentences(model, texts: list[str]) -> list[list[str]]:
    """Split texts sorted by length in balanced batches (same ordering as source)."""
    if not texts:
        return []
    order = sorted(range(len(texts)), key=lambda position: len(texts[position]))
    sentences_of_texts: list[list[str]] = [[] for _ in texts]
    split_results = model.split(
        [texts[position] for position in order],
        batch_size=_SAT_BATCH_SIZE,
        outer_batch_size=_SAT_BATCH_SIZE,
    )
    split_results = list(split_results)
    if len(split_results) != len(order):
        raise SegmentationError("segmentation_mismatch", "SaT 返回的分段批数与输入不一致")
    for position, sentences in zip(order, split_results):
        if isinstance(sentences, str):
            sentences = [sentences]
        sentences_of_texts[position] = [str(item) for item in sentences]
    return sentences_of_texts


def segment_paragraphs(text: str, model_id: object = None, model_dir: object = None) -> list[str]:
    """Split raw document text into paragraphs with SaT; verify members match source."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError("segment_paragraphs 需要非空文本")
    model = load_sat(model_id, model_dir)
    try:
        raw_paragraphs = model.split(text, do_paragraph_segmentation=True)
    except SegmentationError:
        raise
    except Exception as error:
        raise SegmentationError(
            "segmentation_mismatch",
            f"SaT 段落分段调用失败: {type(error).__name__}",
        ) from None
    paragraphs = []
    for item in raw_paragraphs:
        if isinstance(item, (list, tuple)):
            segments = [str(piece) for piece in item]
        else:
            segments = [str(item)]
        joined = "".join(segments)
        if not _is_text_content_empty(joined):
            paragraphs.append(joined)
    if not paragraphs:
        raise SegmentationError("segmentation_mismatch", "SaT 未返回任何段落")
    _verify_paragraphs_in_text(paragraphs, text)
    return paragraphs


def _make_sentence(raw_text: str, paragraph: dict) -> dict:
    """Sentence inherits paragraph page numbers/additional_context + deep-copied custom_data."""
    page_numbers = sorted({int(number) for number in (paragraph.get("page_numbers") or []) if isinstance(number, (int, float)) and int(number) > 0})
    return {
        "text": raw_text,
        "additional_context": paragraph.get("additional_context") or "",
        "page_numbers": page_numbers,
        "custom_data": deepcopy(paragraph.get("custom_data") or {}),
    }


def segment_sentences(paragraphs: list, model_id: object = None, model_dir: object = None) -> list[dict]:
    """Split paragraphs into sentences with SaT; sentences inherit page/context/custom_data."""
    if not isinstance(paragraphs, list) or not paragraphs:
        raise ValueError("segment_sentences 需要非空段落列表")
    normalized = []
    for item in paragraphs:
        if isinstance(item, str):
            normalized.append({"text": item})
            continue
        if not isinstance(item, dict):
            raise ValueError("段落必须是字符串或对象")
        raw = item.get("text")
        if raw is None:
            raw = item.get("raw_text", "")
        normalized.append({**item, "text": str(raw or "")})
    pending_positions = []
    pending_texts = []
    for position, paragraph in enumerate(normalized):
        if paragraph.get("sentences"):
            continue
        if _is_text_content_empty(paragraph["text"]):
            continue
        pending_positions.append(position)
        pending_texts.append(paragraph["text"])
    split_by_position: dict[int, list[str]] = {}
    if pending_texts:
        model = load_sat(model_id, model_dir)
        try:
            split_groups = _split_into_sentences(model, pending_texts)
        except SegmentationError:
            raise
        except Exception as error:
            raise SegmentationError(
                "segmentation_mismatch",
                f"SaT 句子分段调用失败: {type(error).__name__}",
            ) from None
        for position, group in zip(pending_positions, split_groups):
            split_by_position[position] = group
    results = []
    for position, paragraph in enumerate(normalized):
        existing = paragraph.get("sentences")
        if isinstance(existing, list) and existing:
            sentences = []
            for row in existing:
                if isinstance(row, str):
                    sentences.append(_make_sentence(row, paragraph))
                elif isinstance(row, dict):
                    sentence = _make_sentence(str(row.get("text") or row.get("raw_text") or ""), paragraph)
                    sentences.append(sentence)
            results.append({**paragraph, "sentences": sentences})
            continue
        if position not in split_by_position:
            results.append({**paragraph, "sentences": []})
            continue
        cleaned = [item.strip() for item in split_by_position[position]]
        cleaned = [item for item in cleaned if not _is_text_content_empty(item)]
        if not cleaned:
            raise SegmentationError("segmentation_mismatch", "SaT 未返回任何句子")
        position_cursor = 0
        for sentence_text in cleaned:
            found_at = paragraph["text"].find(sentence_text, position_cursor)
            if found_at == -1:
                raise SegmentationError(
                    "segmentation_mismatch",
                    "SaT 句子分段结果未在段落原文逐字匹配（篡改/漏字/重排）",
                )
            position_cursor = found_at + len(sentence_text)
        sentences = [_make_sentence(sentence_text, paragraph) for sentence_text in cleaned]
        results.append({**paragraph, "sentences": sentences})
    return results


__all__ = [
    "SegmentationError",
    "load_sat",
    "release_sat",
    "segment_paragraphs",
    "segment_sentences",
]
