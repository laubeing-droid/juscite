# Trusted bundled questions only. No client-supplied YAML, Python, paths or pickle.
import json
import re
import sys
from decimal import Decimal
from pathlib import Path


def offline(event, args):
    if event in ('socket.connect', 'socket.getaddrinfo', 'subprocess.Popen', 'os.system', 'os.startfile'):
        raise PermissionError('此问卷禁止联网和调用外部程序')


sys.addaudithook(offline)
from docassemble.base.parse import Interview, InterviewStatus, get_initial_dict, from_safeid
from docassemble.base.interview_source import InterviewSourceFile
import docassemble.base.util as util
import pluggy
from docassemble.base.plugin_manager import pm
from docassemble.base.thread_context import global_context,empty_globals,user_dict_context
hook=pluggy.HookimplMarker("docassemble")
class Local:
    @hook
    def get_configuration(self): return {'debug': False}
    @hook
    def get_default_language(self): return 'en'
    @hook
    def get_default_country(self): return 'CN'
    @hook
    def get_default_locale(self): return 'C'
    @hook
    def get_default_timezone(self): return 'Asia/Shanghai'
    @hook
    def get_default_dialect(self): return 'us'
    @hook
    def get_main_page_parts(self): return {}
    @hook
    def get_default_table_class(self): return 'table'
pm.register(Local())

from docassemble.base.error import DASourceError


def handle_load_definition(path):
    source = InterviewSourceFile(path=path.name, filepath=str(path))
    if not source.update():
        raise DASourceError(f'{path.name}:1: 问卷读取失败')
    try:
        return Interview(source=source)
    except Exception as exc:
        line = getattr(getattr(exc, 'problem_mark', None), 'line', 0)
        raise DASourceError(f'{path.name}:{line + 1}: {exc}') from exc


def handle_assemble(iv, u, target=None):
    s = InterviewStatus(current_info={
        'user': {'is_authenticated': False, 'session_uid': 'local', 'device_id': 'local',
                 'the_user_id': 0, 'is_anonymous': True},
        'session': 'offline', 'yaml_filename': iv.source.path})
    try:
        iv.assemble(u, s, force_question=target)
    except DASourceError as error:
        trace, variables = error.__traceback__, []
        while trace:
            if trace.tb_frame.f_code.co_name == 'askfor':
                name = trace.tb_frame.f_locals.get('missing_variable')
                if isinstance(name, str):
                    variables.append(name)
            trace = trace.tb_next
        stack = ' → '.join(variables[-20:])
        raise DASourceError(f'{iv.source.path}: {error} {stack}') from error
    return s


def key_of(field, u):
    name = field.get('variable_name', '')
    return name.replace('[i]', f"[{u.get('i', 0)}]")


def serialize_status(s, u, answers, locations):
    dto = s.as_data(u, encode=False)
    s.get_field_info()
    kind = s.question.question_type
    fields = []
    review = []
    for f in dto.get('fields', []):
        n = f['number']
        if kind == 'review':
            action = json.loads(s.extras.get('action', {}).get(n, '{}')).get('action')
            if action == 'parties':
                for index, person in enumerate(u['parties'].elements):
                    review.append({'label': f'当事人 {index + 1}',
                                   'value': f'{person.name.text} · {person.address.country} {person.address.address}',
                                   'remove': index})
                continue
            row = {'label': f.get('label', action), 'value': answers.get(action)}
            if not s.extras.get('ok', {}).get(n, False):
                row['reason'] = '条件不满足，未显示'
            elif action in locations:
                row['edit'] = locations[action]
                if row['value'] is None:
                    row['reason'] = '未填'
            else:
                row['reason'] = '尚未回答'
            review.append(row)
            continue
        if not f.get('active', True):
            continue
        key = key_of(f, u) or '_choice'
        field = {k: f[k] for k in ('label', 'required', 'min', 'max', 'step', 'minlength',
                                   'maxlength', 'choices', 'inputtype', 'sign') if k in f}
        field.update(key=key, datatype=f.get('datatype', 'text'), value=answers.get(key))
        if key.endswith('.there_is_another') and answers.get(key) is True:
            field['value'] = None
        if kind == 'settrue':
            field.update(datatype='settrue', required=True)
        if field['datatype'] == 'checkboxes':
            field['choices'] = [{'value': pair['key'], 'label': str(pair['label'])} for pair in s.selectcompute[n]]
        if 'choices' in field:
            field['choices'] = [{'label': re.sub('<[^>]*>', '', i['label']).strip(),
                                 'value': i.get('value', j)} for j, i in enumerate(field['choices'])]
        fields.append(field)
    return dict(title=dto['questionText'], subtitle=dto.get('subquestionText', ''), kind=kind,
                resume=kind == 'review' and not hasattr(s.question, 'review_saveas'),
                prevent=not s.can_go_back or not s.extras.get('can_go_back', True),
                fields=fields, review=review, complete=not fields and kind != 'review')


def handle_answer(s, u, screen, values, answers, locations):
    q = s.question
    old = q.get_old_values(u)
    for field in screen['fields']:
        key = field['key']
        value = values[key]
        if key == '_choice':
            idx = [x['value'] for x in field['choices']].index(value)
            u['_internal']['answers'][q.extended_question_name(u)] = idx
            return
        if value is not None and field['datatype'] in ('currency', 'number', 'range'):
            value = Decimal(value)
        if field['datatype'] == 'checkboxes':
            selected = set(value or [])
            value = util.DADict(key, elements={item['value']: item['value'] in selected for item in field['choices']}, gathered=True)
        # Only trusted question objects can supply a Python field name or validator.
        orig = next((f for f in q.fields if getattr(f, 'saveas', None)
                     and key_of({'variable_name': from_safeid(f.saveas)}, u) == key), None)
        if orig is not None and hasattr(orig, 'validate') and value is not None:
            if not eval(orig.validate['compute'], u)(value):
                raise ValueError('问卷字段校验失败')
        if key in answers and orig is not None:
            raw = from_safeid(orig.saveas)
            if raw in q.fields_for_onchange:
                old[raw] = eval(raw, u)
        u['_reply'] = value
        exec(key + ' = _reply', u)
        del u['_reply']
        answers[key] = values[key]
        locations[key] = (q, u.get('i'))
    if q.validation_code:
        exec(q.validation_code, u)
    q.invalidate_dependencies(u, old)
    for raw in u['_internal']['dirty']:
        key = key_of({'variable_name': raw}, u)
        if key not in values:
            answers.pop(key, None)
            locations.pop(key, None)
    q.mark_as_answered(u)


def handle_action(s, u, row, answers, locations):
    if 'edit' in row:
        target, index = row['edit']
        if index is not None:
            u['i'] = index
        return target
    if 'remove' in row:
        group = u['parties']
        del group[row['remove']]
        group.reset_gathered()
        for key in list(answers):
            if key.startswith('parties'):
                del answers[key]
                locations.pop(key, None)
        for index, person in enumerate(group.elements):
            answers[f'parties[{index}].name.text'] = person.name.text
            answers[f'parties[{index}].address.address'] = person.address.address
        return None
    raise ValueError('不可执行此回看动作')


def handle_back(stack):
    if not stack:
        raise ValueError('当前题不可返回')
    return stack.pop()


def run(iv, events):
    u = get_initial_dict()
    answers, locations, stack = {}, {}, []
    with global_context(empty_globals()), user_dict_context(u):
        forced = None
        for event in [*events, None]:
            if forced is None and u.get('acknowledged') and not u.get('_resumed'):
                forced = iv.questions_by_id['declaration_review']
            s = handle_assemble(iv, u, forced)
            screen = serialize_status(s, u, answers, locations)
            if screen.pop('prevent'):
                stack.clear()
            if event is None:
                for row in screen['review']:
                    if 'edit' in row:
                        row['edit'] = True
                return dict(screen=screen, answers=answers, canBack=bool(stack),
                            projection={key: u[key] for key in ('annual', 'draft', 'income_changed') if key in u})
            forced = None
            if event['op'] == 'back':
                forced, index = handle_back(stack)
                if index is not None:
                    u['i'] = index
                continue
            stack.append((s.question, u.get('i')))
            if event['op'] == 'action':
                row = screen['review'][event['row']]
                forced = handle_action(s, u, row, answers, locations)
                if 'remove' in row:
                    stack.clear()
            elif s.question.question_type == 'review':
                if hasattr(s.question, 'review_saveas'):
                    u[s.question.review_saveas] = True
                else:
                    u['_resumed'] = True
                s.question.mark_as_answered(u)
            else:
                handle_answer(s, u, screen, event['values'], answers, locations)


def process():
    sys.setrecursionlimit(max(5000, sys.getrecursionlimit()))
    root = Path(sys.executable).resolve().parent / 'questions'
    for line in sys.stdin:
        request = json.loads(line)
        try:
            data = request['payload']
            name = data['definition']
            if name not in ('facts', 'parties', 'declaration'):
                raise ValueError('非内置问卷')
            with global_context(empty_globals()):
                iv = handle_load_definition(root / (name + '.yml'))
                if request['op'] == 'load_definition':
                    result = {'blocks': len(iv.all_questions)}
                elif request['op'] in ('answer', 'back', 'action', 'assemble'):
                    result = run(iv, data['events'])
                else:
                    raise ValueError('未知操作')
            reply = {'ok': True, 'result': result}
        except Exception as exc:
            reply = {'ok': False, 'error': f'{type(exc).__name__}: {exc}'[:1200]}
        print(json.dumps(dict(id=request['id'], **reply), ensure_ascii=False, default=str), flush=True)

