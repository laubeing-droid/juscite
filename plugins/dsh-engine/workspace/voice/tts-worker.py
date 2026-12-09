"""本机朗读 worker：以独立 Python 进程驱动上游 tts_tool 照搬段。

输入（stdin，单行 JSON）：
  {"action": "probe"}                       → 探测 piper-tts 可导入性，不加载模型
  {"action": "synthesize", "text": str,
   "output_path": str, "tts_config": {...}} → 长文分块/顺序合成/合并，输出 JSON
输出：stdout 单行 JSON；进度与模型日志走 stderr。
本 worker 只在本机运行；不联网下载模型或依赖，缺 piper-tts 时具名报错。
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "upstream"))


def emit(value):
    print(json.dumps(value, ensure_ascii=False), flush=True)


def probe():
    try:
        import piper  # noqa: F401
        from piper import PiperVoice  # noqa: F401
        emit({"ok": True, "available": True, "engine": "piper-tts"})
    except Exception as error:
        emit({"ok": True, "available": False, "error": f"{type(error).__name__}: {error}",
              "message": "本机 Piper 引擎未就绪；请在其配置的 Python 环境安装 piper-tts。安装与本机模型均不自动联网下载。"})


def synthesize(request):
    from tts_tool import text_to_speech_tool
    result = text_to_speech_tool(request["text"], request["output_path"], request.get("tts_config") or {})
    emit(json.loads(result))


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.read())
        if request.get("action") == "probe":
            probe()
        else:
            synthesize(request)
    except Exception as error:
        emit({"ok": False, "error": f"{type(error).__name__}: {error}"})
        raise SystemExit(1)
