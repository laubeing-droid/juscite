# -*- coding: utf-8 -*-
"""P01-W52 问卷作业 worker（JSON stdin/stdout 单作业进程）。"""
import importlib.util
import json
import os
import shutil
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

UTIL_PATH = os.path.join(HERE, 'upstream', 'docassemble', 'base', 'util.py')
_spec = importlib.util.spec_from_file_location('da_host_util', UTIL_PATH)
util = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(util)
DAError = util.DAError

from lib.interview_worker_debug import (  # noqa: E402, F401
    handle_debug_variables,
    handle_error_source,
    run_debug_bridge,
)
from lib.interview_worker_ops import LocalFileBackend, OPS, init_runtime, pdf_info, preload, probe_pages  # noqa: E402, F401


def _run_ml_mode():
    def offline(event, args):
        if event in ('socket.connect', 'socket.getaddrinfo', 'subprocess.Popen', 'os.system', 'os.startfile'):
            raise PermissionError('本地分类禁止联网和调用外部程序')
    sys.addaudithook(offline)
    from upstream.docassemble.machinelearning import classify
    for line in sys.stdin:
        ident = None
        try:
            req = json.loads(line)
            ident = req['id']
            if req['op'] != 'classify':
                raise ValueError('本入口仅支持分类')
            reply = json.dumps(dict(id=ident, ok=True, result=classify(req['payload'])), ensure_ascii=False, allow_nan=False)
        except Exception as exc:
            reply = json.dumps(dict(id=ident, ok=False, error=f'{type(exc).__name__}: {exc}'[:800]))
        print(reply, flush=True)


def _run_single_job():
    job = json.loads(sys.stdin.read())
    session_dir = str(job['sessionDir'])
    init_runtime(util, str(job.get('session') or ''), session_dir, int(job.get('startNumber', 1)))
    os.makedirs(os.path.join(session_dir, 'jobs'), exist_ok=True)
    job_dir = tempfile.mkdtemp(prefix='interview-job-', dir=os.path.join(session_dir, 'jobs'))
    try:
        util.install_file_backend(LocalFileBackend())
        preload(job)
        op = OPS.get(job.get('op'))
        if op is None:
            raise DAError('未知作业 op: ' + str(job.get('op')))
        sys.stdout.write(json.dumps({'ok': True, **op(job)}, ensure_ascii=False) + '\n')
    except DAError as err:
        code = 'backend_unavailable' if str(err).startswith('backend_unavailable') else 'interview_worker_failed'
        sys.stdout.write(json.dumps({'ok': False, 'code': code, 'message': str(err)}, ensure_ascii=False) + '\n')
    except Exception as err:
        sys.stdout.write(json.dumps({'ok': False, 'code': 'interview_worker_failed', 'message': str(err)[:400]}, ensure_ascii=False) + '\n')
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)


def main():
    args = sys.argv[1:]
    if args == ['--debug-bridge']:
        return run_debug_bridge(HERE, DAError)
    if args == ['--author']:
        from interview_author import process
        return process()
    if args == ['--questionnaire-ml']:
        return _run_ml_mode()
    if args == ['--questionnaire']:
        from questionnaire import process
        return process()
    _run_single_job()


if __name__ == '__main__':
    main()
