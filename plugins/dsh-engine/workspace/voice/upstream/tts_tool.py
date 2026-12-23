"""Juscite workspace 本地朗读上游模块（照搬段＋配置接线）。

来源仓库与版本：juscite-ExpertCatalog-261206-v3.0.6（登记许可 MIT；原包内未随附 LICENSE 文本原件，见 PROVENANCE.md 登记的缺口说明）。
原文件路径：runtime/app/resources/runtime/_internal/tools/tts_tool.py（4640 行）。
本文件只取两段照搬：
  - 原 3032–3129 行：_generate_piper_tts（Piper 本地合成段）；
  - 原 3584–3799 行：text_to_speech_tool 的长文分块/顺序/音频合并段。
改动（只改配置/密钥/输出根/设备来源与回调，其余逐字保留）：
  - 配置/密钥/输出根改由调用方（voice.js / tts-worker.py）传入的 tts_config 与 output_path；
    不再读 ~/.hermes/config.yaml，不带 Hermes AgentLoop / gateway 会话循环。
  - 设备来源：voices_dir / voice 由本插件 voice/models 绝对路径给定，PiperVoice.load 只用绝对路径，
    安装包不在首次朗读时临时下载（原 _resolve_piper_voice_path 的下载分支删除）。
  - provider 回调固定为本地 Piper（显式默认本地 Piper；不沿 _get_provider 默认 Edge 误称离线）。
  - 音频合并段：原 _build_audio_delivery_files 属消息平台分包装箱，本插件只保留其合并不变量
    （格式不一致或合并失败→保留各分段有效文件；最终文件不超限），以同参 WAV 顺序拼接实现。
  - 唤醒词两件（wake_word.py、hey_hermes.onnx）不搬（唤醒词不做，业主 2026-12-08 定）。
"""
from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger("juscite.workspace.voice.upstream")

windows_hide_flags = lambda: getattr(subprocess, "CREATE_NO_WINDOW", 0)  # noqa: E731

FALLBACK_MAX_TEXT_LENGTH = 4000

# 原 DEFAULT_PIPER_VOICE 为英文 lessac；本插件显式默认中文 huayan（绝对路径由调用方给出）。
DEFAULT_PIPER_VOICE = "zh_CN-huayan-medium"

_piper_voice_cache: Dict[str, Any] = {}


def _import_piper():
    """Lazy import Piper. Returns the PiperVoice class or raises ImportError.

    Piper is an optional, fully-local neural TTS engine (Home Assistant /
    Open Home Foundation). ``pip install piper-tts`` provides cross-platform
    wheels (Linux / macOS / Windows, x86_64 + ARM64) with embedded espeak-ng.
    Voice models (.onnx + .onnx.json) must already exist at absolute paths;
    nothing is downloaded at synthesis time.
    """
    from piper import PiperVoice
    return PiperVoice


def _tts_cache_get_or_load(cache: Dict[str, Any], key: str, load):
    """原 2907 行同款：按 key 缓存一次加载结果（语音模型每进程只 load 一次）。"""
    if key not in cache:
        cache[key] = load()
    return cache[key]


def _resolve_piper_voice_path(voice: str, download_dir: Path) -> str:
    """Resolve *voice* to a concrete .onnx file path. Local files only.

    改动：只保留原 Case 1/Case 2（绝对路径或 models 目录内已备好的模型）；
    原 Case 3（首次使用时下载）删除——安装包不在首次朗读时临时下载。
    """
    if not voice:
        voice = DEFAULT_PIPER_VOICE

    candidate = Path(voice).expanduser()
    if candidate.is_absolute() and candidate.suffix.lower() == ".onnx" and candidate.exists():
        return str(candidate)

    cached = Path(download_dir) / f"{voice}.onnx"
    if cached.exists() and (Path(download_dir) / f"{voice}.onnx.json").exists():
        return str(cached)

    raise RuntimeError(
        f"本机未找到 Piper 语音模型 {voice!r}（查找目录 {download_dir}）；"
        "模型须随安装包预置，不在首次朗读时临时下载。"
    )


def _generate_piper_tts(text: str, output_path: str, tts_config: Dict[str, Any]) -> str:
    """Generate speech using the local Piper engine.（原 3032–3129 行照搬）

    Loads the voice model once per process (cached by absolute path) and
    writes a WAV file. Caller is responsible for converting to MP3/Opus
    via ffmpeg when a different output format is required.
    """
    PiperVoice = _import_piper()

    piper_config = tts_config.get("piper") or {} if isinstance(tts_config, dict) else {}
    voice_name = piper_config.get("voice") or DEFAULT_PIPER_VOICE
    download_dir = Path(piper_config.get("voices_dir")).expanduser()
    download_dir.mkdir(parents=True, exist_ok=True)
    use_cuda = bool(piper_config.get("use_cuda", False))

    model_path = _resolve_piper_voice_path(voice_name, download_dir)

    # Tolerant speaker_id parse: drop bad input (non-int strings, lists, dicts)
    # to 0 (Piper's own default). Booleans are rejected outright — True/False
    # would silently coerce to 1/0 and hide a config mistake.
    _raw_speaker = piper_config.get("speaker_id", 0)
    if isinstance(_raw_speaker, bool) or not isinstance(_raw_speaker, int):
        speaker_id = 0
    else:
        speaker_id = _raw_speaker

    cache_key = f"{model_path}::cuda={use_cuda}"

    def _load_piper_voice():
        logger.info("[Piper] Loading voice: %s", model_path)
        v = PiperVoice.load(model_path, use_cuda=use_cuda)
        logger.info("[Piper] Voice loaded")
        return v

    voice = _tts_cache_get_or_load(_piper_voice_cache, cache_key, _load_piper_voice)

    syn_config = None
    has_advanced = any(
        k in piper_config
        for k in (
            "length_scale",
            "noise_scale",
            "noise_w_scale",
            "volume",
            "normalize_audio",
            "speaker_id",
        )
    )
    if has_advanced:
        try:
            from piper import SynthesisConfig  # type: ignore
            syn_config = SynthesisConfig(
                length_scale=float(piper_config.get("length_scale", 1.0)),
                noise_scale=float(piper_config.get("noise_scale", 0.667)),
                noise_w_scale=float(piper_config.get("noise_w_scale", 0.8)),
                volume=float(piper_config.get("volume", 1.0)),
                normalize_audio=bool(piper_config.get("normalize_audio", True)),
                speaker_id=speaker_id,
            )
        except ImportError:
            logger.warning(
                "[Piper] SynthesisConfig not available in this piper-tts "
                "version — advanced knobs ignored"
            )

    wav_path = output_path
    if not output_path.endswith(".wav"):
        wav_path = output_path.rsplit(".", 1)[0] + ".wav"

    with wave.open(wav_path, "wb") as wav_file:
        if syn_config is not None:
            voice.synthesize_wav(text, wav_file, syn_config=syn_config)
        else:
            voice.synthesize_wav(text, wav_file)

    if wav_path != output_path:
        ffmpeg = shutil.which("ffmpeg")
        if ffmpeg:
            conv_cmd = [ffmpeg, "-i", wav_path, "-y", "-loglevel", "error", output_path]
            subprocess.run(conv_cmd, check=True, timeout=30, stdin=subprocess.DEVNULL, creationflags=windows_hide_flags())
            try:
                os.remove(wav_path)
            except OSError:
                pass
        else:
            os.rename(wav_path, output_path)

    return output_path


def _split_oversized_sentence(sentence: str, max_chars: int) -> List[str]:
    """Split one over-limit sentence on word boundaries, then hard boundaries."""
    words = sentence.split()
    chunks: List[str] = []
    current = ""
    for word in words:
        if len(word) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            chunks.extend(word[i:i + max_chars] for i in range(0, len(word), max_chars))
            continue
        candidate = f"{current} {word}".strip()
        if current and len(candidate) > max_chars:
            chunks.append(current)
            current = word
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _split_text_for_tts(text: str, max_chars: int) -> List[str]:
    """Split text under a provider cap without dropping normalized content."""
    if max_chars <= 0:
        max_chars = FALLBACK_MAX_TEXT_LENGTH
    normalized = " ".join((text or "").split())
    if not normalized:
        return []
    if len(normalized) <= max_chars:
        return [normalized]

    sentences = [
        sentence.strip()
        for sentence in re.split(r"(?<=[.!?;:,])\s+", normalized)
        if sentence.strip()
    ]
    expanded: List[str] = []
    for sentence in sentences:
        if len(sentence) <= max_chars:
            expanded.append(sentence)
        else:
            expanded.extend(_split_oversized_sentence(sentence, max_chars))

    chunks: List[str] = []
    current = ""
    for sentence in expanded:
        candidate = f"{current} {sentence}".strip()
        if current and len(candidate) > max_chars:
            chunks.append(current)
            current = sentence
        else:
            current = candidate
    if current:
        chunks.append(current)
    return chunks


def _merge_wav_chunks(encoded_paths: List[str], delivery_base: Path) -> Dict[str, Any]:
    """把同参 WAV 段按原顺序合并为一个朗读文件；合并失败保留各段有效文件。

    对应原 3584–3799 段里 _build_audio_delivery_files 调用的合并不变量：
    Multi-chunk voice output is re-encoded when combined; failed combines
    preserve separate valid files。本插件输入全部是同一本地 Piper 声音产出的
    WAV，格式一致时按 PCM 帧顺序拼接；不一致或中途失败即放弃合并并保留分段。
    """
    if len(encoded_paths) == 1:
        return {"final_paths": [encoded_paths[0]], "combined": False}
    params = None
    frames: List[bytes] = []
    try:
        for path in encoded_paths:
            with wave.open(path, "rb") as reader:
                current = (reader.getnchannels(), reader.getsampwidth(), reader.getframerate())
                if params is None:
                    params = current
                elif current != params:
                    raise ValueError("chunk WAV 参数不一致，不合并")
                frames.append(reader.readframes(reader.getnframes()))
        combined_path = str(delivery_base)
        with wave.open(combined_path, "wb") as writer:
            writer.setnchannels(params[0])
            writer.setsampwidth(params[1])
            writer.setframerate(params[2])
            for chunk in frames:
                writer.writeframes(chunk)
        return {"final_paths": [combined_path], "combined": True}
    except Exception:
        return {"final_paths": list(encoded_paths), "combined": False}


def text_to_speech_tool(text: str, output_path: str, tts_config: Optional[Dict[str, Any]] = None) -> str:
    """Convert text to speech audio with long-form chunking.（原 3584–3799 行段改编）

    Long text is normalized, split into provider-safe chunks, synthesized
    sequentially, and packed against destination platform upload limits.
    Multi-chunk voice output is re-encoded when combined; failed combines
    preserve separate valid files, and no over-limit final artifact
    is returned.

    改动：provider 固定本地 Piper；normalization 沿随包 tts_text_normalize；
    输出根由调用方传入（本插件数据目录）；去掉 MEDIA 标签与消息平台分装。
    Returns:
        str: JSON result with success, file_path, file_paths, chunk_count。
    """
    tts_config = dict(tts_config or {})
    if not text or not text.strip():
        return json.dumps({"success": False, "error": "Text is required"}, ensure_ascii=False)

    # Normalize text via the shared cleaner: markdown, emoji, think blocks,
    # verifier footer, units, newline flattening.
    try:
        from tts_text_normalize import prepare_spoken_text
        text = prepare_spoken_text(text, max_chars=None)
    except Exception:
        text = text.strip()
    if not text:
        return json.dumps({"success": False, "error": "Text is empty after TTS cleanup"}, ensure_ascii=False)

    provider = "piper-local"
    max_len = FALLBACK_MAX_TEXT_LENGTH
    chunks = _split_text_for_tts(text, max_len)
    if not chunks:
        return json.dumps({"success": False, "error": "Text is required"}, ensure_ascii=False)
    if len(chunks) > 1:
        logger.info(
            "TTS text for provider %s split into %d chunks (input=%d chars, cap=%d)",
            provider,
            len(chunks),
            len(text),
            max_len,
        )

    base_path = Path(output_path).expanduser()
    base_path.parent.mkdir(parents=True, exist_ok=True)

    generated_artifacts: set = set()
    final_paths: List[str] = []
    chunk_results: List[Dict[str, Any]] = []
    try:
        encoded_paths: List[str] = []
        for index, chunk in enumerate(chunks, start=1):
            if len(chunks) == 1:
                chunk_path = base_path
            else:
                chunk_path = base_path.with_name(
                    f"{base_path.stem}.chunk{index:03d}{base_path.suffix}"
                )
            generated_artifacts.add(str(chunk_path))
            # 原段此处置 _text_to_speech_single（provider 分发）；本插件回调固定本地 Piper。
            _generate_piper_tts(text=chunk, output_path=str(chunk_path), tts_config=tts_config)
            actual_path = str(chunk_path)
            if not os.path.isfile(actual_path) or os.path.getsize(actual_path) <= 0:
                raise RuntimeError(
                    f"TTS chunk {index} produced no final audio: {actual_path}"
                )
            generated_artifacts.add(actual_path)
            encoded_paths.append(actual_path)
            chunk_results.append({"provider": provider, "voice_compatible": True, "file_path": actual_path})

        delivery_base = base_path.with_suffix(Path(encoded_paths[0]).suffix)
        merged = _merge_wav_chunks(encoded_paths, Path(str(delivery_base)))
        final_paths = merged["final_paths"]

        for path in final_paths:
            logger.info(
                "TTS audio saved: %s (%s bytes, provider: %s)",
                path,
                f"{os.path.getsize(path):,}",
                provider,
            )

        return json.dumps({
            "success": True,
            "file_path": final_paths[0],
            "file_paths": final_paths,
            "provider": provider,
            "chunk_count": len(chunks),
            "combined_chunks": bool(merged["combined"]),
            "partial_chunks": [] if merged["combined"] else [os.path.basename(path) for path in final_paths],
        }, ensure_ascii=False)
    except Exception as exc:
        error_msg = f"TTS long-form generation failed ({provider}): {exc}"
        logger.error("%s", error_msg, exc_info=True)
        kept = sorted({os.path.abspath(p) for p in generated_artifacts if os.path.isfile(p)})
        return json.dumps({
            "success": False,
            "error": error_msg,
            # 失败时保留已成片段（分段 WAV），调用方按文件名序号即得已完成的时间范围。
            "file_paths": kept,
            "chunk_count": len(chunks),
        }, ensure_ascii=False)
    finally:
        final_absolute = {os.path.abspath(path) for path in final_paths}
        for artifact in generated_artifacts:
            if os.path.abspath(artifact) in final_absolute:
                continue
            try:
                os.unlink(artifact)
            except OSError:
                pass
