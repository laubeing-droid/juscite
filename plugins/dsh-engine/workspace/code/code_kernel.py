_RUNNER_CAPTURE_BYTES = 1_000_000

KERNEL_RUNNER_SOURCE = '''\
"""Auto-generated Hermes session-kernel runner. One exec cell per request."""
import contextlib
import io
import json
import os
import sys
import traceback

_SENTINEL = os.environ["HERMES_KERNEL_SENTINEL"]
_CAPTURE_LIMIT = {capture_limit}
_SPILL_DIR = os.environ.get("HERMES_KERNEL_SPILL_DIR", "")
_SPILL_CAP = {spill_cap}

# The persistent cell namespace. `__name__` is `__main__` so scripts behave
# like the per-call path; builtins resolve normally through exec.
GLOBALS = {{"__name__": "__main__", "__builtins__": __builtins__}}

_real_stdout = sys.stdout


def _bounded(text, spill_name=None):
    """Clip to the inline cap; spill the FULL text to disk when clipping.

    Returns (clipped_text, clipped?, spill_path_or_empty). Spill is
    best-effort — a failed write degrades to plain clipping.
    """
    if len(text) <= _CAPTURE_LIMIT:
        return text, False, ""
    spill_path = ""
    if _SPILL_DIR and spill_name:
        try:
            spill_path = os.path.join(_SPILL_DIR, spill_name)
            with open(spill_path, "w", encoding="utf-8", errors="replace") as f:
                f.write(text[:_SPILL_CAP])
                if len(text) > _SPILL_CAP:
                    f.write("\\n\\n[... spill capped ...]")
        except Exception:
            spill_path = ""
    return text[: _CAPTURE_LIMIT], True, spill_path


def _reply(payload):
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    _real_stdout.buffer.write(
        ("\\n" + _SENTINEL + " " + str(len(body)) + "\\n").encode("utf-8")
    )
    _real_stdout.buffer.write(body)
    _real_stdout.buffer.flush()


def main():
    execution_count = 0
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except ValueError:
            continue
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
        stdout_text, stdout_clipped, stdout_spill = _bounded(
            out.getvalue(), "cell_%06d_stdout.txt" % execution_count
        )
        stderr_text, stderr_clipped, _ = _bounded(err.getvalue())
        _reply(
            {{
                "id": request.get("id", ""),
                "status": status,
                "stdout": stdout_text,
                "stderr": stderr_text,
                "stdout_clipped": stdout_clipped,
                "stderr_clipped": stderr_clipped,
                "stdout_spill_path": stdout_spill,
                "traceback": trace,
                "execution_count": execution_count,
            }}
        )
        if status == "exit":
            break


if __name__ == "__main__":
    main()
'''.format(capture_limit=_RUNNER_CAPTURE_BYTES,
           spill_cap=5_000_000)

# No tool RPC or inherited authority. Attach to a non-inheritable, kill-on-close
# job before reading a single cell. Failure to acquire a job is terminal.
def own_job():
    import ctypes as c
    from ctypes import wintypes as wt
    import os
    import threading

    class Basic(c.Structure):
        _fields_ = [('user', c.c_int64), ('job', c.c_int64), ('flags', wt.DWORD),
                    ('minimum', c.c_size_t), ('maximum', c.c_size_t), ('active', wt.DWORD),
                    ('affinity', c.c_size_t), ('priority', wt.DWORD), ('scheduling', wt.DWORD)]

    class Extended(c.Structure):
        _fields_ = [('basic', Basic), ('io', c.c_uint64 * 6), ('memory', c.c_size_t * 4)]

    kernel = c.WinDLL('kernel32', use_last_error=True)
    kernel.CreateJobObjectW.restype = kernel.OpenProcess.restype = wt.HANDLE
    job = wt.HANDLE(kernel.CreateJobObjectW(None, None))
    parent = wt.HANDLE(kernel.OpenProcess(0x100000, False, os.getppid()))
    limits = Extended()
    limits.basic.flags = 0x2000
    if not (job and parent and
            kernel.SetInformationJobObject(job, 9, c.byref(limits), c.sizeof(limits)) and
            kernel.AssignProcessToJobObject(job, wt.HANDLE(-1))):
        raise c.WinError(c.get_last_error())

    def parent_exit():
        kernel.WaitForSingleObject(parent, -1)
        os._exit(125)

    threading.Thread(target=parent_exit, daemon=True).start()


if __name__ == '__main__':
    import sys
    if sys.platform == 'win32':
        own_job()
    exec(compile(KERNEL_RUNNER_SOURCE, '<local-computation>', 'exec'), {'__name__': '__main__'})

