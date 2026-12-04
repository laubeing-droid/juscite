"""P launcher for the existing reviewed worker; originals stay in its local input/output files.

No detection, rules or model client is copied. Diagnostics are fixed codes, not original text.
"""
import importlib.util
import json
from pathlib import Path
import sys

web_root = Path(sys.argv[1]).resolve()
task_dir = Path(sys.argv[2]).resolve()
payload = task_dir / "worker_input.json"
sys.path.insert(0, str(web_root))
spec = importlib.util.spec_from_file_location("juscite_owned_compliance_worker", web_root / "compliance_worker.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

# The owning worker's reports remain unchanged. Operational diagnostics carry no exception strings.
worker.log = lambda message: None
worker.write_worker_error = lambda output_dir, message, detail: (Path(output_dir) / "worker_error.json").write_text(
    json.dumps({"error": "compliance_worker_failed"}), encoding="utf-8"
)
save_state = worker.core.save_task_state


def save_safe_state(task_id):
    state = worker.core.tasks.get(task_id, {})
    if "兜底" in str(state.get("progress", {}).get("message", "")):
        state["execution_mode"] = "local-fallback"
    state.pop("error_detail", None)
    if state.get("error"):
        state["error"] = "compliance_worker_failed"
    if isinstance(state.get("progress"), dict):
        state["progress"]["message"] = "compliance_" + str(state.get("status", "running"))
    save_state(task_id)


set_paths = worker.core.set_worker_paths


def set_owned_paths(**paths):
    paths["upload_folder"] = task_dir / "worker_uploads"
    set_paths(**paths)


worker.core.save_task_state = save_safe_state
worker.core.set_worker_paths = set_owned_paths
sys.argv = [str(web_root / "compliance_worker.py"), "review", "--payload", str(payload), "--output", str(task_dir)]
try:
    raise SystemExit(worker.main())
except Exception as error:
    known = {"ImportError", "ModuleNotFoundError", "UnicodeDecodeError", "JSONDecodeError", "KeyError", "AttributeError", "ValueError", "TypeError", "FileNotFoundError", "PermissionError", "SyntaxError"}
    category = type(error).__name__ if type(error).__name__ in known else "worker_error"
    (task_dir / "worker_error.json").write_text(json.dumps({"error": "compliance_worker_failed", "category": category}), encoding="utf-8")
    raise SystemExit(1)
