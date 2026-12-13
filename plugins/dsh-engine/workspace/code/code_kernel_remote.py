REMOTE_KERNEL_RUNNER_SOURCE = '''\
"""Auto-generated Hermes REMOTE session-kernel runner (file cell protocol)."""
import contextlib
import io
import json
import os
import sys
import time
import traceback

KDIR = os.environ["HERMES_KERNEL_DIR"]
CELLS = os.path.join(KDIR, "cells")
CAPTURE_LIMIT = {capture_limit}
IDLE_EXIT_SECONDS = {idle_exit}

GLOBALS = {{"__name__": "__main__", "__builtins__": __builtins__}}


def _bounded(text):
    if len(text) <= CAPTURE_LIMIT:
        return text, False
    return text[:CAPTURE_LIMIT], True


def main():
    execution_count = 0
    last_activity = time.time()
    while True:
        pending = sorted(
            f for f in os.listdir(CELLS)
            if f.startswith("cell_req_") and f.endswith(".json")
        )
        if not pending:
            if time.time() - last_activity > IDLE_EXIT_SECONDS:
                return  # self-reap: nobody is talking to us anymore
            time.sleep(0.2)
            continue
        for name in pending:
            req_path = os.path.join(CELLS, name)
            try:
                with open(req_path, "r", encoding="utf-8") as f:
                    request = json.load(f)
            except Exception:
                # Partially-written request (ship in progress): retry next tick.
                continue
            os.remove(req_path)
            last_activity = time.time()
            execution_count += 1
            out, err = io.StringIO(), io.StringIO()
            status = "ok"
            trace = ""
            try:
                with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                    exec(compile(request["code"], "<cell>", "exec"), GLOBALS)
            except SystemExit as exc:
                status = "exit"
                trace = "SystemExit: " + repr(exc.code)
            except BaseException:
                status = "error"
                trace = traceback.format_exc()
            stdout_text, stdout_clipped = _bounded(out.getvalue())
            stderr_text, stderr_clipped = _bounded(err.getvalue())
            payload = {{
                "id": request.get("id", ""),
                "status": status,
                "stdout": stdout_text,
                "stderr": stderr_text,
                "stdout_clipped": stdout_clipped,
                "stderr_clipped": stderr_clipped,
                "traceback": trace,
                "execution_count": execution_count,
            }}
            res_name = name.replace("cell_req_", "cell_res_")
            tmp = os.path.join(CELLS, res_name + ".tmp")
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False)
            os.replace(tmp, os.path.join(CELLS, res_name))
            if status == "exit":
                return


if __name__ == "__main__":
    main()
'''
