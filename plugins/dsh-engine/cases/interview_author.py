"""Case authoring worker. Only generated questions reach the docassemble interpreter."""
import ast
import base64
import datetime
import io
import json
import re
import sys
import tempfile
from pathlib import Path

from upstream.docassemble.package_export import make_package_zip, read_package

ENCODE = lambda b: base64.b64encode(b).decode()
TOKEN = re.compile(r"\$\{([^{}\n]+)\}")
HOOKS = ("get_chat_log", "device", "current_context", "chat_partners_available")
SIMPLE = "alpha roman item_label ordinal ordinal_number currency currency_symbol yesno noyes nice_number country_name language_name space_to_underscore underscore_to_space single_paragraph".split()
DATATYPES = ('text', 'integer', 'number', 'currency', 'date', 'boolean', 'threestate', 'email')


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def inventory(f):
    tree = ast.parse(Path(f.__file__).read_bytes())

    def state(name):
        if name in HOOKS:
            return 'host_hook'
        if name in ('url_action', 'process_action'):
            return 'session_only'
        if name == 'qr_code':
            try:
                import qrcode, PIL  # noqa: F401
                return 'available'
            except ImportError:
                return 'qr_unavailable'
        if name in SIMPLE:
            return 'available'
        if name in ('user_privileges', 'user_has_privilege', 'get_session_variables', 'get_question_data'):
            return 'owner_session_only'
        return 'not_exposed_to_project'

    items = [
        dict(name=n.name, line=n.lineno, status=state(n.name) if callable(getattr(f, n.name, None)) else 'not_loaded')
        for n in tree.body if isinstance(n, ast.FunctionDef)
    ]
    return dict(functions=items, exports=f.__all__)


def _yaml_value(node, MappingNode, SequenceNode, depth=0):
    require(depth < 8, '缩进层级过深')
    if isinstance(node, MappingNode):
        result = {}
        for key, child in node.value:
            require(isinstance(key.value, str) and key.value not in result, '重复或无效字段')
            result[key.value] = _yaml_value(child, MappingNode, SequenceNode, depth + 1)
        return result
    if isinstance(node, SequenceNode):
        return [_yaml_value(x, MappingNode, SequenceNode, depth + 1) for x in node.value]
    return node.value


def _parse_blocks(yaml, content, entry):
    from yaml.nodes import MappingNode, SequenceNode
    from yaml.tokens import AliasToken, AnchorToken, TagToken
    blocks, keys, final, line = [], {}, {}, 1
    try:
        for token in yaml.scan(content, Loader=yaml.BaseLoader):
            line = token.start_mark.line + 1
            require(not isinstance(token, (TagToken, AnchorToken, AliasToken)), '不支持标签或锚点')
        for node in yaml.compose_all(content, Loader=yaml.BaseLoader):
            line = node.start_mark.line + 1
            block = _yaml_value(node, MappingNode, SequenceNode)
            require(isinstance(block, dict), '必须为题目块')
            if block.get('event') == 'final':
                require(not final and set(block) <= {'event', 'question', 'subquestion', 'template'}, '结束题属性不支持')
                final = block
                continue
            require(not final and set(block) == {'question', 'fields'} and isinstance(block['fields'], list) and block['fields'], '仅支持 question、fields 和 final 结束块，禁止可执行指令')
            fields = []
            for field in block['fields']:
                kind = field.pop('datatype', 'text')
                require(kind in DATATYPES, '不支持的题型')
                require(len(field) == 1, '每个字段须有一个标签、变量名和可选 datatype')
                label, key = next(iter(field.items()))
                require(re.fullmatch('[a-zA-Z][a-zA-Z0-9_]{0,63}', key) and key not in keys and key not in ('constructor', 'prototype'), '变量名重复或无效')
                safe = 'answer_field_' + str(len(keys))
                keys[key] = safe
                fields.append((label, key, kind, safe))
            blocks.append((block['question'], fields))
        require(blocks and len(keys) <= 80, '需要 1 至 80 个字段')
        require(all(isinstance(v, str) for v in final.values()) and all(isinstance(q, str) for q, _ in blocks), '标题与模板必须为文字')
    except Exception as e:
        line = getattr(e.problem_mark, 'line', 0) + 1 if getattr(e, 'problem_mark', None) else line
        raise ValueError(f'{entry}:{line}: {e}') from e
    return blocks, keys, final


def _load_module_constants(files, keys):
    modules = {}
    for name, raw in files.items():
        if not (name.startswith('modules/') and name.endswith('.py')):
            continue
        try:
            for stmt in ast.parse(raw.decode('utf-8-sig'), filename=name).body:
                require(isinstance(stmt, ast.Assign) and len(stmt.targets) == 1 and isinstance(stmt.targets[0], ast.Name)
                        and isinstance(stmt.value, ast.Constant) and type(stmt.value.value) in (int, float, str, bool),
                        '模块只允许文字、数字和布尔常量赋值，禁止导入或执行代码')
                key = stmt.targets[0].id
                require(key not in modules and key not in keys, '常量名重复')
                modules[key] = stmt.value.value
        except Exception as e:
            raise ValueError(f'{name}:{getattr(e, "lineno", 1)}: {e}') from e
    return modules


def load(files, entry):
    import yaml
    content = files[entry].decode("utf-8-sig")
    require(len(content) <= 120000, '问题文件过长')
    blocks, keys, final = _parse_blocks(yaml, content, entry)
    questions = [{'mandatory': True, 'code': '\n'.join([*keys.values(), 'final'])}]
    labels = {}
    for i, (_, fields) in enumerate(blocks):
        questions.append({'question': f'Page {i + 1}', 'fields': [{safe: safe, 'datatype': kind} for _, _, kind, safe in fields]})
        for label, key, kind, safe in fields:
            labels[safe] = (i, label, key, kind)
    questions.append({'event': 'final', 'question': 'Done'})
    modules = _load_module_constants(files, keys)
    if final.get("template"):
        require(final["template"].startswith("data/templates/") and final["template"] in files, '缺少选定的模板')
    return yaml.safe_dump_all(questions), blocks, keys, labels, final, modules


def qr(text):
    from docassemble.base.functions import qr_code
    from docassemble.base.filter.html import qr_url_string
    from docassemble.base.filter.docx import qr_include_docx
    require(isinstance(text, str) and 0 < len(text.encode()) <= 1800, '二维码内容过长或为空')
    match = re.fullmatch(r'\[QR (.*), (2in), (QR)\]', qr_code(text, '2in', 'QR'), re.S)
    html, image = qr_url_string(match), qr_include_docx(match)
    path = Path(image[len("![QR]("):image.rindex("){width=")])
    try:
        return dict(svg=html, png=ENCODE(path.read_bytes()))
    finally:
        path.unlink(missing_ok=True)


def documents(title, body, photos):
    from docx import Document
    from docx.shared import Inches
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from reportlab.pdfbase import pdfmetrics
    from reportlab.lib.utils import ImageReader
    doc, pdf = Document(), io.BytesIO()
    doc.add_heading(title, 0)
    canvas = Canvas(pdf, pagesize=(595, 842))
    pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
    y = 790
    for i, line in enumerate([title, *body.splitlines()]):
        if i:
            doc.add_paragraph(line)
        for offset in range(0, max(len(line), 1), 38):
            if y < 50:
                canvas.showPage()
                y = 790
            canvas.setFont("STSong-Light", 12)
            canvas.drawString(50, y, line[offset:offset + 38])
            y -= 19
    for photo in photos:
        raw = base64.b64decode(photo['png'])
        doc.add_picture(io.BytesIO(raw), width=Inches(2))
        if y < 210:
            canvas.showPage()
            y = 790
        canvas.drawImage(ImageReader(io.BytesIO(raw)), 50, y - 145, width=145, height=145)
        y -= 160
    canvas.save()
    out = io.BytesIO()
    doc.save(out)
    return dict(docx=ENCODE(out.getvalue()), pdf=ENCODE(pdf.getvalue()))


def _resolve_template(final, files, keys):
    template = final.get('subquestion') or '\n'.join(f'{k}：${{{k}}}' for k in keys)
    if final.get('template'):
        from docx import Document
        from zipfile import ZipFile
        content = files[final['template']]
        with ZipFile(io.BytesIO(content)) as archive:
            require(sum(e.file_size for e in archive.infolist()) <= 12000000, '模板解包超限')
        doc = Document(io.BytesIO(content))
        template = '\n'.join([p.text for p in doc.paragraphs] + [' | '.join(c.text for c in r.cells) for t in doc.tables for r in t.rows])
    require(len(template) < 120000 and template.count('${') <= 100, '模板超限')
    return template


def _make_evaluator(ctx, check_only=False):
    f, q, keys, constants, values, handlers, actions, photos, entry, template = ctx

    def val(node):
        if isinstance(node, ast.Name) and node.id in (*keys, *constants):
            return values.get(node.id)
        if isinstance(node, ast.Constant) and type(node.value) in (int, str, bool, float):
            return node.value
        raise ValueError('仅可引用已声明字段、模块常量或基本字面量')

    def eval_call(expr, check):
        require(isinstance(expr.func, ast.Name) and not expr.keywords and expr.func.id in handlers, '函数未开放')
        name, args = expr.func.id, [val(x) for x in expr.args]
        if name == 'url_action':
            require(len(args) == 1 and args[0] in keys, '回跳须指定本问卷变量名字符串')
        if check:
            return ''
        if name == 'url_action':
            actions.append(dict(field=args[0], code=f.url_action(keys[args[0]])))
            return '回看 ' + args[0]
        if name == 'qr_code':
            require(len(photos) < 5, '每次最多 5 个二维码')
            try:
                photos.append(qr(*args))
            except (ImportError, RuntimeError) as e:
                if not isinstance(e, ImportError) and 'qr_unavailable' not in str(e):
                    raise
                raise ValueError('qr_unavailable') from e
            return '二维码 ' + str(len(photos))
        if name in ('ordinal', 'ordinal_number', 'roman', 'alpha', 'item_label'):
            args = [int(args[0])]
            require(0 <= args[0] < 10000, '序数越界')
        if name == 'currency':
            require(len(args) == 1 and re.fullmatch(r'-?[0-9]{1,22}(?:\.[0-9]{1,12})?', str(args[0])), '金额无效')
            args = [q.Decimal(str(args[0]))]
        return handlers[name](*args)

    def evaluate(match, check=check_only):
        try:
            expr = ast.parse(match.group(1).strip(), mode='eval').body
            res = eval_call(expr, check) if isinstance(expr, ast.Call) else val(expr)
            if isinstance(res, (dict, list)):
                return json.dumps(res, ensure_ascii=False)
            return '未确定' if res is None else '是' if res is True else '否' if res is False else str(res)
        except Exception as e:
            raise ValueError(f'{entry}:{template[:match.start()].count(chr(10)) + 1}: {match.group(1)} · {e}') from e

    return evaluate


def _build_handlers(f, util, dates, hooks, params, entry, keys, values):
    f._host_hooks = {k: (lambda *args, _k=k, **kw: hooks.get(_k, '未配置')) for k in HOOKS}
    for k, fn in f._host_hooks.items():
        setattr(f, k, fn)
    handlers = {name: getattr(f, name) for name in SIMPLE}
    handlers.update(f._host_hooks)
    handlers.update(
        get_session_variables=lambda: dict(values),
        get_question_data=lambda: dict(entry=entry, fields=list(keys)),
        format_date=lambda v: dates.format_date(datetime.date.fromisoformat(str(v)), language='en'),
        qr_code=qr, url_action=f.url_action, currency=util.currency,
        user_privileges=lambda: [params['role']], user_has_privilege=lambda role: role == params['role'],
    )
    return handlers


def interview(data, hooks):
    import questionnaire as q
    from docassemble.base import functions as f, util, dates
    from docassemble.base.error import ForcedNameError
    if data['mode'] == 'inventory':
        return inventory(f)
    files = {x['path']: base64.b64decode(x['base64'], validate=True) for x in data['files']}
    entry = data['entry']
    generated, blocks, keys, labels, final, constants = load(files, entry)
    template = _resolve_template(final, files, keys)
    params, values, actions, photos = hooks.get('current_context', {}), {**constants}, [], []
    handlers = _build_handlers(f, util, dates, hooks, params, entry, keys, values)
    evaluate = _make_evaluator((f, q, keys, constants, values, handlers, actions, photos, entry, template))
    require('${' not in TOKEN.sub(lambda m: evaluate(m, True), template), '模板表达式未闭合')
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'controlled.yml'
        path.write_text(generated, encoding='utf8')
        with q.global_context(q.empty_globals()):
            iv = q.handle_load_definition(path)
        events = [dict(op='answer', values={keys[k]: v for k, v in ev.items()}) for ev in data.get('events', [])]
        result = q.run(iv, events, 'en')
    screen = result['screen']
    for field in screen['fields']:
        index, label, key, kind = labels[field['key']]
        field.update(key=key, label=label, datatype=kind)
        screen['title'] = blocks[index][0]
    values.update({labels[k][2]: v for k, v in result['answers'].items()})
    if not screen['complete']:
        return dict(screen=screen)
    with q.global_context(q.empty_globals()), q.user_dict_context(q.get_initial_dict()):
        q.handle_set_language('en')
        f.this_thread.current_info = dict(yaml_filename=entry, session=params['session'])
        f.url_finder = lambda reference, **kw: kw['action']
        if data.get('action'):
            action = json.loads(f.myb64unquote(data['action']))
            target = action['action']
            require(target in labels and action['arguments'] == {}, '回看动作错误')
            f.this_thread.current_info.update(action=target, arguments={})
            try:
                f.process_action()
            except ForcedNameError as exc:
                require(exc.next_action[0]['action'] == target, '无效动作')
                return {'rewind': labels[target][0]}
            raise ValueError('未能回看')
        title = final.get('question', '问卷结果')
        body = TOKEN.sub(evaluate, template)
        require(len(body) < 250000, '问卷输出过长')
        return dict(screen=dict(title=title, subtitle=body, complete=True, kind='final', fields=[]),
                    actions=actions, images=[p['svg'] for p in photos], documents=documents(title, body, photos))


def process():
    def offline(event, args):
        if event in ('socket.connect', 'socket.getaddrinfo', 'subprocess.Popen', 'os.system', 'os.startfile'):
            raise PermissionError('问卷作者区禁止联网或调用程序')
    sys.addaudithook(offline)
    hooks = None
    for line in sys.stdin:
        req = json.loads(line)
        try:
            op, data = req['op'], req['payload']
            if op == 'init_hooks':
                hooks, result = data, True
            elif op == 'zip':
                result = make_package_zip(data)
            elif op == 'unzip':
                result = read_package(data)
            elif op == 'project' and hooks is not None:
                result = interview(data, hooks)
            else:
                raise ValueError('请先初始化本次问卷')
            reply = dict(ok=True, id=req['id'], result=result)
        except Exception as e:
            reply = dict(ok=False, id=req['id'], error=str(e)[:900])
        print(json.dumps(reply, ensure_ascii=False, default=str), flush=True)
