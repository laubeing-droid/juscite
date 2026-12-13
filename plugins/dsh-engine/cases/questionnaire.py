# Trusted bundled questions only. No client-supplied YAML, Python, paths or pickle.
import json
import locale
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


from docassemble.base.language import control


def handle_load_definition(path, translations=None):
    source = InterviewSourceFile(path=path.name, filepath=str(path), translating=True)
    if not source.update():
        raise DASourceError(f'{path.name}:1: 问卷读取失败')
    try:
        iv = Interview()
        iv.default_language = 'zh'
        for language, mapping in (translations or {}).items():
            iv.translations.append(language)
            for original, translated in mapping.items():
                iv.translation_dict.setdefault(original, {}).setdefault('zh', {})[language] = translated
        iv.read_from(source)
        iv.cross_reference_dependencies()
        return iv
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


def run(iv, events, language="zh"):
    u = get_initial_dict()
    answers, locations, stack = {}, {}, []
    with global_context(empty_globals()), user_dict_context(u):
        handle_set_language(language)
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
                return dict(screen=screen, answers=answers, canBack=bool(stack), locale=localized(iv, answers),
                            projection={key: u[key] for key in ('annual', 'draft', 'income_changed') if key in u})
            forced = None
            if event['op'] == 'back':
                forced, index = handle_back(stack)
                if index is not None:
                    u['i'] = index
                continue
            stack.append((s.question, u.get('i')))
            if event['op'] == 'table':
                group = u['parties']
                if event['kind'] == 'delete':
                    handle_action(s, u, {'remove':event['index']}, answers, locations)
                else:
                    if event['kind'] == 'edit':
                        person = group.elements[event['index']]
                        person.name.text = event['name']
                        person.address.address = event['address']
                    else:
                        group._reorder(*[(old,new) for new,old in enumerate(event['indices'])])
                    for index, person in enumerate(group.elements):
                        answers[f'parties[{index}].name.text'] = person.name.text
                        answers[f'parties[{index}].address.address'] = person.address.address
                stack.clear()
            elif event['op'] == 'action':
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


LOCALES = {'en': ('en_US', 'US', 'child'), 'es': ('es_ES', 'ES', 'casa'),
           'de': ('de_DE', 'DE', 'Kind'), 'zh': ('zh_CN', 'CN', None)}


def handle_set_language(language):
    if language not in LOCALES:
        raise ValueError('不支持的问卷语言')
    code, country, noun = LOCALES[language]
    control.set_language(language)
    control.set_locale(code)
    control.set_country(country)
    locale.setlocale(locale.LC_ALL, code)
    return noun


def localized(iv, answers):
    language = control.get_language()
    noun = LOCALES[language][2]
    info = dict(language=language, country=control.get_country(), locale=control.get_locale(),
                translated=language == iv.default_language or language in iv.translations)
    if noun is None:
        info['fallback'] = '无中文词形资源，保留原文和原始金额'
    else:
        info['forms'] = dict(noun=noun, plural=util.noun_plural(noun),
                             ordinal=util.ordinal(0), ordinalNumber=util.ordinal_number(1),
                             conjunction=util.comma_and_list(['A', 'B', 'C']))
    info['amounts'] = {key: dict(raw=answers[key], currency='CNY',
                                 display=util.currency(answers[key], symbol='CNY') if noun else answers[key] + ' CNY')
                       for key in ('amount', 'fee') if answers.get(key) is not None}
    return info


def export_table(data):
    import csv
    import base64
    from io import BytesIO, StringIO
    header = ['姓名或单位全称', '详细地址（中国）']
    rows = [[str(row[k]) if row.get(k) not in (None,'') else '未填'
             for k in ('name','address')] for row in data['rows']]
    if data['format'] == 'csv':
        out = StringIO()
        writer = csv.writer(out)
        for row in [header,*rows]:
            writer.writerow(["'" + s if s.lstrip().startswith(('=', '+', '-', '@')) else s for s in row])
        raw = out.getvalue().encode('utf-8-sig')
        mime = 'text/csv;charset=utf-8'
    else:
        from docx import Document
        doc = Document()
        table = doc.add_table(rows=0, cols=2)
        table.style = 'Table Grid'
        for row in [header,*rows]:
            for cell, value in zip(table.add_row().cells, row):
                cell.text = value
        out = BytesIO()
        doc.save(out)
        raw = out.getvalue()
        mime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    return {'base64':base64.b64encode(raw).decode(), 'filename':'当事人.'+data['format'], 'contentType':mime}


def process_request(root, op, data):
    if op == 'table_export':
        return export_table(data)
    name = data['definition']
    if name not in ('facts', 'parties', 'declaration'):
        raise ValueError('非内置问卷')
    path = root / (name + '.yml')
    language = data.get('language', 'zh')
    if language not in LOCALES:
        raise ValueError('不支持的问卷语言')
    translations = data.get('translations', {})
    iv = handle_load_definition(path, translations)
    if op == 'load_definition':
        return {'blocks': len(iv.all_questions)}
    if op in ('answer', 'back', 'action', 'assemble', 'set_language'):
        return run(iv, data['events'], language)
    if op == 'translation_export':
        from translation import translation_file
        return {'base64': translation_file(iv, language, translations.get(language, {})),
                'filename': f'{name}-{language}.xlsx',
                'contentType': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
    if op == 'translation_import':
        from translation import translation_import
        result, errors = translation_import(iv, language, data['base64'])
        if errors:
            return {'errors': errors}
        updated = {**translations, language: result}
        compiled = handle_load_definition(path, updated)
        run(compiled, [], language)
        return {'translations': updated}
    if op == 'author':
        return {'yaml': path.read_text(encoding='utf-8'), 'python': ''}
    raise ValueError('未知操作')


def process():
    sys.setrecursionlimit(max(5000, sys.getrecursionlimit()))
    root = Path(sys.executable).resolve().parent / 'questions'
    for line in sys.stdin:
        request = json.loads(line)
        try:
            previous = locale.setlocale(locale.LC_ALL)
            try:
                with global_context(empty_globals()):
                    result = process_request(root, request['op'], request['payload'])
            finally:
                locale.setlocale(locale.LC_ALL, previous)
            reply = {'ok': True, 'result': result}
        except Exception as exc:
            reply = {'ok': False, 'error': f'{type(exc).__name__}: {exc}'[:1200]}
        print(json.dumps(dict(id=request['id'], **reply), ensure_ascii=False, default=str), flush=True)

