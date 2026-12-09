"""OCR pipeline worker: 最薄 JSON stdin/stdout 桥（P01-W10）。

不复制识别算法：sys.path 指向随包 assets-src（开发树 packaging/assets-src /
分发树 resources/，由宿主 --assets 传入），import 已打包的 ocr_agent 与 document 包。
argv: --mode <scan|batch|pipeline|auto|engines> --input <path> --out <jobDir>
      [--assets <assetsRoot>] [--profile <ocrProfile>]
stdout 只输出最终结果 JSON；库/引擎进度一律重定向到 stderr。
作业期间 TEMP/TMP 指向本作业目录（intake-document-worker 同款隔离）；
无引擎/空输入具名失败（engine_unavailable/empty_input）退出码 2。
"""
import argparse
import contextlib
import json
import os
import sys
from pathlib import Path

NAMED_FAILURE_EXIT = 2

_real_stdout = sys.stdout


def _summary(entries):
    """逐件状态数组以 all/any 汇总：全失败不报 success:true，部分失败标 partial。"""
    ok = sum(1 for item in entries if item.get("success"))
    return {
        "success": bool(entries) and all(item.get("success") for item in entries),
        "any_success": any(item.get("success") for item in entries),
        "count": len(entries),
        "ok_count": ok,
        "failed_count": len(entries) - ok,
        "partial": 0 < ok < len(entries),
        "results": entries,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True,
                        choices=["scan", "batch", "pipeline", "auto", "engines"])
    parser.add_argument("--input", default="")
    parser.add_argument("--out", required=True)
    parser.add_argument("--assets", default="")
    parser.add_argument("--profile", default="fast_local_ocr")
    args = parser.parse_args()

    job_dir = Path(args.out).resolve()
    tmp_dir = job_dir / "tmp"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    os.environ["TEMP"] = str(tmp_dir)
    os.environ["TMP"] = str(tmp_dir)

    # 库噪声/进度走 stderr；stdout 只留最终 JSON（写回前恢复）
    with contextlib.redirect_stdout(sys.stderr):
        assets = Path(args.assets).resolve() if args.assets else \
            Path(__file__).resolve().parents[3] / "packaging" / "assets-src"
        if not (assets / "ocr_agent.py").is_file():
            return {
                "ok": False,
                "code": "engine_unavailable",
                "message": f"随包 OCR 资产缺失: {assets}，请修复安装后重试",
                "exit_code": NAMED_FAILURE_EXIT,
            }
        sys.path.insert(0, str(assets))
        from ocr_agent import auto_ocr, list_engines, scan_file

        if args.mode == "engines":
            return list_engines()

        source = Path(args.input).resolve() if args.input else None
        if source is None or not source.exists():
            return {
                "ok": False,
                "success": False,
                "code": "empty_input",
                "message": "输入文件/目录不存在或为空",
                "exit_code": NAMED_FAILURE_EXIT,
            }

        if args.mode in ("scan", "auto"):
            entry = scan_file(str(source), args.profile) if args.mode == "scan" \
                else auto_ocr(str(source))
            entry.setdefault("ok", bool(entry.get("success")))
            return entry

        # pipeline / batch：逐件完整 DocumentPipeline，产物落各自子目录
        from document.pipeline import DocumentPipeline
        runner = DocumentPipeline()

        if args.mode == "pipeline":
            result = runner.process(str(source), matter_id="job", matter_dir=job_dir)
            result.setdefault("ok", bool(result.get("success")))
            return result

        # batch：input.json 清单（{"files":[...]}）或目录；同名文件落各自 slot 子目录
        if source.suffix.lower() == ".json":
            manifest = json.loads(source.read_text(encoding="utf-8"))
            files = [Path(p) for p in manifest.get("files", []) if Path(p).exists()]
        else:
            files = sorted(f for f in source.iterdir() if f.is_file())
        if not files:
            return {
                "ok": False,
                "success": False,
                "code": "empty_input",
                "message": "目录/清单中没有可处理文件",
                "exit_code": NAMED_FAILURE_EXIT,
            }
        entries = []
        for index, item in enumerate(files):
            slot = job_dir / f"{index:02d}_{item.stem}"
            slot.mkdir(parents=True, exist_ok=True)
            # 重试仅重跑失败件：已成功的 slot（report 存在且状态非 failed）跳过
            prior = slot / "working" / f"{item.stem}_ocr_report.json"
            if prior.is_file():
                try:
                    prior_status = json.loads(prior.read_text(encoding="utf-8")).get("status")
                except (OSError, ValueError):
                    prior_status = None
                if prior_status in (None, "ok", "needs_review"):
                    entries.append({"file": item.name, "slot": slot.name,
                                    "success": True, "skipped": True})
                    continue
            try:
                entry = runner.process(str(item), matter_id=f"job{index:02d}", matter_dir=slot)
                entries.append({"file": item.name, "slot": slot.name,
                                "success": bool(entry.get("success")),
                                "status": entry.get("status", ""),
                                "failure": entry.get("failure", ""),
                                "outputs": entry.get("outputs", {})})
            except Exception as error:  # 单件失败不断批，逐件具名
                entries.append({"file": item.name, "slot": slot.name,
                                "success": False, "failure": f"pipeline_error: {error}"})
        summary = _summary(entries)
        summary.setdefault("ok", summary["success"])
        return summary


try:
    result = main()
except Exception as error:
    result = {"ok": False, "code": "worker_failed",
              "message": f"OCR 管线执行失败: {error}", "exit_code": 1}
exit_code = result.pop("exit_code", 0) if isinstance(result, dict) else 1
# stdout 只输出一行紧凑 JSON（宿主按行解析；进度走 stderr）
_real_stdout.write(
    json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
raise SystemExit(exit_code if isinstance(result, dict) and result.get("ok") is not False
                 else (exit_code or 1))
