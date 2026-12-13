"""Offline docassemble translations for the bundled, trusted Chinese questions."""
import base64
import hashlib
import re
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

COLUMNS = ('interview', 'question_id', 'index_num', 'hash', 'orig_lang', 'tr_lang', 'orig_text', 'tr_text')


def rows(interview, target):
    seen = set()
    for question in interview.all_questions:
        language = question.language
        if language == '*':
            language = question.from_source.get_language()
        if language == '*':
            language = interview.default_language
        if language == target:
            continue
        index = 0
        for text in getattr(question, 'translations', ()):
            if (language, text) in seen or re.fullmatch(r'[-+0-9.,\s]+', text):
                continue
            seen.add((language, text))
            yield (Path(question.from_source.path).name, getattr(question, 'id', question.name),
                   index, hashlib.md5(text.encode('utf-8')).hexdigest(), language, target, text)
            index += 1


def translation_file(interview, target, cache):
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Protection
    book = Workbook()
    sheet = book.active
    sheet.title = 'Translation'
    sheet.freeze_panes = 'H2'
    sheet.append(COLUMNS)
    for row in rows(interview, target):
        sheet.append((*row, cache.get(row[6], '')))
        for cell in sheet[sheet.max_row]:
            if cell.column != 3:
                cell.data_type = 's'
            if cell.column >= 7:
                cell.alignment = Alignment(wrap_text=True, vertical='top')
            if cell.column == 8:
                cell.protection = Protection(locked=False)
    if sheet.max_row == 1:
        raise ValueError('目标语言与原文相同或没有可译内容')
    for name, width in zip('ABCDEFGH', (22, 25, 12, 36, 12, 12, 56, 56)):
        sheet.column_dimensions[name].width = width
    sheet.protection.sheet = True
    buf = BytesIO()
    book.save(buf)
    return base64.b64encode(buf.getvalue()).decode('ascii')


def protected(text):
    return [part for part, kind in mako_parts(text) if kind]


def validate_text(source, text):
    # Never let a translation introduce a new expression, line directive or tag.
    if protected(source) != protected(text):
        return False
    tokens = re.compile(r'\$\{[^{}]*\}|^[ \t]*%[^\n]*|<%|</%|%>|^\s*##.*', re.M)
    return (tokens.findall(source) == tokens.findall(text)
            and not re.search(r'\$\{|<%|</%|%>|\\(?:\r?\n|$)', tokens.sub('', text)))


def translation_import(interview, target, encoded):
    from openpyxl import load_workbook
    buf = BytesIO(base64.b64decode(encoded, validate=True))
    with ZipFile(buf) as z:
        if len(z.filelist) > 100 or sum(item.file_size for item in z.filelist) > 8_000_000:
            raise ValueError('工作簿超限')
    book = load_workbook(buf, read_only=True, keep_links=False)
    expected = {r[:3]: r for r in rows(interview, target)}
    translated, errors, seen = {}, [], set()
    try:
        if len(book.sheetnames) != 1 or not expected:
            raise ValueError('仅支持单表，目标语言不能与原文相同')
        sheet = book.worksheets[0]
        sheet.reset_dimensions()
        for i, cells in enumerate(sheet.rows, 1):
            if i > len(expected) + 100 or len(cells) > 32:
                raise ValueError('工作簿行列超限')
            values = tuple(c.value for c in cells)
            error = None
            if i == 1:
                if values != COLUMNS:
                    errors.append({'row': 1, 'reason': 'A:H 列名或顺序错误'})
                continue
            key = values[:3]
            if len(values) != 8 or any(c.data_type in ('f', 'e') for c in cells):
                error = '列数错误、公式或错误值'
            elif key not in expected or type(values[2]) is not int:
                error = '源、题号或索引不匹配'
            elif key in seen:
                error = '重复行'
            else:
                seen.add(key)
                original, text = values[6:]
                if values[:7] != expected[key]:
                    error = '原文过期或标识与语言有改动'
                elif not isinstance(text, str) or not text.strip():
                    error = '缺少译文'
                elif len(text) > 12000 or not validate_text(original, text):
                    error = '译文过长或占位符、控制段被改动'
                else:
                    translated[original] = text
            if error:
                errors.append({'row': i, 'reason': error})
        for i, key in enumerate(expected, 2):
            if key not in seen:
                errors.append({'row': i, 'reason': f'缺少原行 {key}'})
    finally:
        book.close()
    return translated, errors


emoji_match = re.compile(r':([A-Za-z][A-Za-z0-9\_\-]+):')
html_match = re.compile(r'(</?[A-Za-z\!][^>]*>|https*://[A-Za-z0-9\-\_:\%\/\@\.\#\&\=\~\?]+|mailto*://[A-Za-z0-9\-\_:\%\/\@\.\#\&\=\~]+\?)')


def mako_parts(expression):
    in_percent = False
    in_var = False
    in_square = False
    var_depth = 0
    in_colon = 0
    in_html = 0
    in_pre_bracket = False
    in_post_bracket = False
    output = []
    current = ''
    i = 0
    expression = emoji_match.sub(r'^^\1^^', expression)
    expression = html_match.sub(r'!@\1!@', expression)
    n = len(expression)
    while i < n:
        if in_html:
            if i + 1 < n and expression[i:i+2] == '!@':
                in_html = False
                if current != '':
                    output.append([current, 2])
                current = ''
                i += 2
            else:
                current += expression[i]
                i += 1
            continue
        if in_percent:
            if expression[i] in ["\n", "\r"]:
                in_percent = False
                current += expression[i]
                output.append([current, 1])
                current = ''
                i += 1
                continue
        elif in_var:
            if expression[i] == '{' and expression[i-1] != "\\":
                var_depth += 1
            elif expression[i] == '}' and expression[i-1] != "\\":
                var_depth -= 1
                if var_depth == 0:
                    current += expression[i]
                    if current != '':
                        output.append([current, 2])
                    current = ''
                    in_var = False
                    i += 1
                    continue
        elif in_pre_bracket:
            if i + 2 < n:
                if expression[i:i+3] == '</%':
                    in_pre_bracket = False
                    in_post_bracket = True
                    current += expression[i:i+3]
                    i += 3
                    continue
            if i + 1 < n and expression[i:i+2] == '%>':
                in_pre_bracket = False
                current += expression[i:i+2]
                if current != '':
                    output.append([current, 1])
                current = ''
                i += 2
                continue
        elif in_post_bracket:
            if expression[i] == '>' and expression[i-1] != "\\":
                current += expression[i]
                if current != '':
                    output.append([current, 1])
                current = ''
                in_post_bracket = False
                i += 1
                continue
        elif in_square:
            if expression[i] == ']' and (i == 0 or expression[i-1] != "\\"):
                mode = 0
                current += expression[i]
                for pattern in ['[FILE', '[TARGET ', '[EMOJI ', '[QR ', '[YOUTUBE', '[VIMEO]', '[PAGENUM]', '[BEGIN_TWOCOL]', '[BREAK]', '[END_TWOCOL', '[BEGIN_CAPTION]', '[VERTICAL_LINE]', '[END_CAPTION]', '[TIGHTSPACING]', '[SINGLESPACING]', '[DOUBLESPACING]', '[ONEANDAHALFSPACING]', '[TRIPLESPACING]', '[START_INDENTATION]', '[STOP_INDENTATION]', '[NBSP]', '[REDACTION', '[ENDASH]', '[EMDASH]', '[HYPHEN]', '[CHECKBOX]', '[BLANK]', '[BLANKFILL]', '[PAGEBREAK]', '[PAGENUM]', '[SECTIONNUM]', '[SKIPLINE]', '[NEWLINE]', '[NEWPAR]', '[BR]', '[TAB]', '[END]', '[BORDER]', '[NOINDENT]', '[FLUSHLEFT]', '[FLUSHRIGHT]', '[CENTER]', '[BOLDCENTER]', '[NO_EMOJIS]', '[INDENTBY', '[${']:
                    if current.startswith(pattern):
                        mode = 2
                        break
                if current != '':
                    output.append([current, mode])
                current = ''
                in_square = False
                i += 1
                continue
            if i + 1 < n and expression[i:i+2] == '^^':
                if in_colon:
                    in_colon = False
                    current += ':'
                    output.append([current, 2])
                    current = ''
                else:
                    in_colon = True
                    if current.startswith('[${'):
                        output.append([current, 2])
                    else:
                        output.append([current, 0])
                    current = ':'
                i += 2
                continue
            if i + 1 < n and expression[i:i+2] == '!@':
                in_html = True
                if current != '':
                    if current.startswith('[${'):
                        output.append([current, 2])
                    else:
                        output.append([current, 0])
                current = ''
                i += 2
                continue
        elif in_colon:
            if i + 1 < n and expression[i:i+2] == '^^':
                current += ':'
                if current != '':
                    output.append([current, 2])
                current = ''
                in_colon = False
                i += 2
                continue
        elif i + 1 < n:
            if expression[i:i+2] == '${':
                in_var = True
                var_depth += 1
                if current != '':
                    output.append([current, 0])
                current = expression[i:i+2]
                i += 2
                continue
            if expression[i:i+2] == '^^':
                in_colon = True
                if current != '':
                    output.append([current, 0])
                current = ':'
                i += 2
                continue
            if expression[i:i+2] == '!@':
                in_html = True
                if current != '':
                    output.append([current, 0])
                current = ''
                i += 2
                continue
            if expression[i:i+2] == '<%':
                in_pre_bracket = True
                if current != '':
                    output.append([current, 0])
                current = expression[i:i+2]
                i += 2
                continue
            if expression[i:i+2] == '% ' and start_of_line(expression, i):
                in_percent = True
                if current != '':
                    output.append([current, 0])
                current = expression[i:i+2]
                i += 2
                continue
            if expression[i] == '[' and (i == 0 or expression[i-1] != "\\"):
                in_square = True
                if current != '':
                    output.append([current, 0])
                current = expression[i]
                i += 1
                continue
        current += expression[i]
        i += 1
    if current != '':
        if in_pre_bracket or in_post_bracket or in_percent:
            output.append([current, 1])
        elif in_var:
            output.append([current, 2])
        else:
            output.append([current, 0])
    return output


def start_of_line(expression, i):
    if i == 0:
        return True
    i -= 1
    while i >= 0:
        if expression[i] in ("\n", "\r"):
            return True
        if expression[i] in (" ", "\t"):
            i -= 1
            continue
        return False
    return True
