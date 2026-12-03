from __future__ import annotations

import json
import os
import time
import uuid
from urllib import error, request
from urllib.parse import urlsplit


def runtime_model_available() -> bool:
    return bool(
        os.environ.get('JUSCITE_RUNTIME_BASE_URL', '').strip()
        and os.environ.get('JUSCITE_RUNTIME_TOKEN', '').strip()
    )


def generate_model_text(
    system_prompt: str,
    user_prompt: str,
    *,
    model: str = '',
    max_tokens: int = 2048,
    response_format: str = 'json_object',
) -> str:
    base_url = os.environ.get('JUSCITE_RUNTIME_BASE_URL', '').strip().rstrip('/')
    token = os.environ.get('JUSCITE_RUNTIME_TOKEN', '').strip()
    if not base_url or not token:
        raise RuntimeError('Juscite Agent runtime is not available.')

    target = urlsplit(base_url)
    if target.scheme != 'http' or target.hostname not in {'127.0.0.1', 'localhost', '::1'} or target.username or target.password:
        raise RuntimeError('Juscite model generation requires the local runtime.')

    class NoRedirect(request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):
            raise RuntimeError('Juscite runtime redirects are refused.')

    opener = request.build_opener(request.ProxyHandler({}), NoRedirect())
    headers = {'Authorization': f'Bearer {token}', 'Content-Type': 'application/json', 'Accept': 'application/json'}
    cookie = os.environ.get('JUSCITE_RUNTIME_COOKIE', '')
    if cookie:
        headers['Cookie'] = cookie

    def call(path, payload=None):
        req = request.Request(base_url + path, data=None if payload is None else json.dumps(payload, ensure_ascii=False).encode('utf-8'), headers=headers, method='GET' if payload is None else 'POST')
        try:
            with opener.open(req, timeout=30) as response:
                return json.loads(response.read().decode('utf-8'))
        except error.HTTPError as exc:
            raise RuntimeError(f'Juscite Pi request refused (HTTP {exc.code}).') from exc
        except (error.URLError, json.JSONDecodeError) as exc:
            raise RuntimeError('Juscite Pi runtime response unavailable.') from exc

    thread = call('/v1/threads', {'title': '合规文本生成', 'mode': 'agent'})
    prefix = '/v1/threads/' + thread['id'] + '/turns'
    # Model selection and token limits remain owned by the configured Pi runtime.
    prompt = system_prompt + '\n\n' + user_prompt
    if response_format == 'json_object':
        prompt += '\n\n只返回一个完整 JSON 对象，不使用 Markdown 代码围栏。'
    turn = call(prefix, {'prompt': prompt, 'displayText': '合规文本生成', 'mode': 'agent', 'toolPolicy': 'none', 'clientRequestId': 'compliance-' + uuid.uuid4().hex})
    path = prefix + '/' + turn['turnId']
    deadline = time.monotonic() + 600
    while time.monotonic() < deadline:
        state = call(path)
        if state.get('status') == 'completed':
            texts = [item.get('text', '') for item in state.get('items', []) if item.get('kind') == 'assistant_text']
            if texts and texts[-1].strip():
                return texts[-1].strip()
            raise RuntimeError('Juscite Pi returned no final text.')
        if state.get('status') in {'failed', 'aborted'}:
            raise RuntimeError('Juscite Pi generation ' + state['status'] + '.')
        time.sleep(0.25)
    call(path + '/interrupt', {'discard': False})
    raise RuntimeError('Juscite Pi generation timed out and was interrupted.')
