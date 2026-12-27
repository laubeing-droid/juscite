# -*- coding: utf-8 -*-
"""Debug variables bridge and error-source serializer for interview-worker.py."""
import datetime
import decimal
import json
import math
import os
from pathlib import Path
import re
import sys
import tempfile

_DEBUG_PATH_RE = re.compile(r'^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*|\[\d+\])*$')
_DEBUG_SECRET_RE = re.compile(r'password|secret|token|credential', re.IGNORECASE)
_DEBUG_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*|\[[^\]]+\])*$")
_DEBUG_BUILTINS = ('facts', 'parties', 'declaration', 'financial')


def handle_error_source(exc, da_error_cls):
    result = {'message': str(exc)[:1200]}
    if isinstance(exc, da_error_cls):
        source = {}
        for name in ('file', 'line', 'attr'):
            value = getattr(exc, name, None)
            if name == 'line':
                if isinstance(value, int) and value > 0:
                    source['line'] = value
            elif isinstance(value, str) and value:
                source[name] = value
        if source:
            result['source'] = source
    return result


def _debug_serialize(value, depth=0):
    if value is None or isinstance(value, (bool, int, str)):
        return value
    if isinstance(value, float):
        return str(value) if (math.isnan(value) or math.isinf(value)) else value
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, (bytes, bytearray)) or depth >= 6:
        return {'objectType': type(value).__name__, 'id': None}
    if isinstance(value, dict):
        return {str(k)[:120]: _debug_serialize(v, depth + 1) for idx, (k, v) in enumerate(value.items()) if idx < 200}
    if isinstance(value, (list, tuple, set)):
        return [_debug_serialize(item, depth + 1) for item in list(value)[:200]]
    ident = None
    for attr in ('instanceName', 'id', 'name'):
        try:
            raw = getattr(value, attr)
        except Exception:
            raw = None
        if isinstance(raw, str) and raw:
            ident = raw
            break
    return {'objectType': type(value).__name__, 'id': ident}


def _debug_excluded(name, slot=None):
    if not isinstance(name, str) or not name or name.startswith('_'):
        return True
    if _DEBUG_SECRET_RE.search(name):
        return True
    return bool(slot and slot.get('datatype') == 'password')


def _debug_resolve_path(mapping, expr):
    if expr in mapping:
        return True, mapping[expr]
    tokens = re.findall(r'[A-Za-z_][A-Za-z0-9_]*|\[\d+\]', expr)
    if not tokens or not isinstance(mapping, dict) or tokens[0] not in mapping:
        return False, None
    current = mapping[tokens[0]]
    for token in tokens[1:]:
        if token.startswith('['):
            idx = int(token[1:-1])
            if isinstance(current, list) and 0 <= idx < len(current):
                current = current[idx]
            else:
                return False, None
        elif isinstance(current, dict) and token in current:
            current = current[token]
        else:
            return False, None
    return True, current


def _load_definition_path(definition):
    if isinstance(definition.get('yaml'), str):
        fd, temp_path = tempfile.mkstemp(prefix='debug-snapshot-', suffix='.yml')
        with os.fdopen(fd, 'w', encoding='utf-8') as handle:
            handle.write(definition['yaml'])
        return Path(temp_path), str(definition.get('file') or 'questionnaire-snapshot.yml'), temp_path
    if isinstance(definition.get('name'), str):
        name = definition['name']
        if name not in _DEBUG_BUILTINS:
            raise ValueError('非内置问卷')
        return Path(sys.executable).resolve().parent / 'questions' / (name + '.yml'), name + '.yml', None
    raise ValueError('缺少定义快照')


def _collect_question_meta(questions, file_label, from_safeid):
    defs, mentions, qmeta = {}, {}, {}
    for index, question in enumerate(questions):
        qid = str(getattr(question, 'id', None) or f'q{index + 1}')
        raw_line = getattr(question, 'line_number', None)
        line = int(raw_line) if isinstance(raw_line, int) else None
        qmeta[qid] = {'line': line, 'file': file_label}
        for field in (getattr(question, 'fields', None) or []):
            saveas = getattr(field, 'saveas', None)
            if not saveas:
                continue
            try:
                var_name = from_safeid(saveas)
            except Exception:
                continue
            slot = defs.setdefault(var_name, {})
            if 'definedBy' not in slot:
                slot['definedBy'] = qid
                slot['datatype'] = getattr(field, 'datatype', None)
                if line is not None:
                    slot['source'] = {'file': file_label, 'line': line}
        refs = {item for attr in ('fields_used', 'other_fields_used', 'names_used', 'mako_names')
                for item in (getattr(question, attr, None) or set()) if isinstance(item, str)}
        for var_name in refs:
            bucket = mentions.setdefault(var_name, [])
            if qid not in bucket:
                bucket.append(qid)
    return defs, mentions, qmeta


def _project_variables(defs, mentions, qmeta, answers):
    variables, excluded = {}, {'_internal'}
    for var_name in sorted(set(defs) | set(answers.keys()) | set(mentions)):
        if not isinstance(var_name, str) or len(var_name) > 200 or not _DEBUG_NAME_RE.match(var_name):
            continue
        slot = defs.get(var_name, {})
        if _debug_excluded(var_name, slot):
            excluded.add(var_name)
            continue
        entry = {'defined': var_name in answers}
        if var_name in answers:
            entry['value'] = _debug_serialize(answers[var_name])
        if slot.get('definedBy'):
            entry['definedBy'] = slot['definedBy']
        if mentions.get(var_name):
            entry['mentionedIn'] = list(mentions[var_name])
        source = slot.get('source') or next(
            ({'file': qmeta[q]['file'], 'line': qmeta[q]['line']} for q in mentions.get(var_name, []) if qmeta.get(q, {}).get('line') is not None),
            None,
        )
        if source:
            entry['source'] = source
        variables[var_name] = entry
    return variables, excluded


def handle_debug_variables(payload, here):
    if not isinstance(payload, dict):
        raise ValueError('payload 须为对象')
    session = str(payload.get('session') or '')
    if not session:
        raise ValueError('需要 session')
    include_internal = payload.get('include_internal') is True or str(payload.get('include_internal')).lower() == 'true'
    path_expr = payload.get('path')
    if path_expr not in (None, ''):
        if not isinstance(path_expr, str) or len(path_expr) > 200 or not _DEBUG_PATH_RE.match(path_expr):
            raise ValueError('不支持的路径表达式')
        if any(_debug_excluded(ident) for ident in re.findall(r'[A-Za-z_][A-Za-z0-9_]*', path_expr)):
            raise ValueError('该变量不导出')
    answers = payload.get('answers') or {}
    if not isinstance(answers, dict):
        raise ValueError('answers 须为对象')
    definition = payload.get('definition')
    if not isinstance(definition, dict):
        raise ValueError('缺少定义快照')
    temp_path = None
    try:
        if here not in sys.path:
            sys.path.insert(0, here)
        import questionnaire as q
        from docassemble.base.parse import from_safeid
        from docassemble.base.thread_context import global_context, empty_globals
        path, file_label, temp_path = _load_definition_path(definition)
        with global_context(empty_globals()):
            interview = q.handle_load_definition(path)
            defs, mentions, qmeta = _collect_question_meta(list(interview.questions_list), file_label, from_safeid)
        variables, excluded = _project_variables(defs, mentions, qmeta, answers)
        result = {'session': session, 'variables': variables, 'internalExcluded': len(excluded), 'serializableOnly': True, 'includeInternal': False}
        if include_internal:
            result['warn'] = '内部量不导出：include_internal 已强制为 false'
        if path_expr not in (None, ''):
            found, value = _debug_resolve_path(answers, path_expr)
            expr = {'path': path_expr, 'defined': bool(found)}
            if found:
                expr['value'] = _debug_serialize(value)
            result['expression'] = expr
        return result
    finally:
        if temp_path:
            try:
                os.unlink(temp_path)
            except OSError:
                pass


def run_debug_bridge(here, da_error_cls):
    if here not in sys.path:
        sys.path.insert(0, here)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        ident = None
        try:
            req = json.loads(line)
            ident = req.get('id')
            if req.get('op') != 'debug_variables':
                raise ValueError('未知操作')
            reply = {'id': ident, 'ok': True, 'result': handle_debug_variables(req.get('payload') or {}, here)}
        except Exception as exc:
            reply = {'id': ident, 'ok': False, 'error': handle_error_source(exc, da_error_cls)}
        print(json.dumps(reply, ensure_ascii=False, default=str), flush=True)
