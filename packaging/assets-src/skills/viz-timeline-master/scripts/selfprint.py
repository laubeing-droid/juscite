import json
from pathlib import Path
from html import escape
import re
import textwrap

FORMS = {
    'quick-map': ('事件表', {'head':'事件原文摘录'}),
    'timeline': ('时间轴', {'head':'原文摘录','raw':'2025年1月3日','date':'2025/1/3','kind':'due'}),
    'graph': ('关系边表', {'from':'甲方','relation':'通知','to':'乙方'}),
    'outline': ('分层提纲', {'head':'原文摘录','level':1}),
}


def load(name):
    file = Path(name+'.json')
    if not file.is_file():
        raise ValueError('missing_json:'+name)
    try:
        return json.loads(file.read_text('utf-8-sig'))
    except (UnicodeError, json.JSONDecodeError) as error:
        raise ValueError('bad_json:'+name) from error


def save(name, data):
    Path(name+'.json').write_text(json.dumps(data,ensure_ascii=False,indent=2), encoding='utf8')


def shape(p, name):
    title, fields = FORMS[name]
    for filename in p.SHAPES:
        p.print_shape(filename)
    out = dict(template=name, title=title, reference=p.SHAPES,
               stages={'read':'核对所选材料 ID、版本与句号',
                       'offer':'每句一行：句号 Y或N 非空理由。Y 为已发生事项，N 不进入事实，保留争议原话。',
                       'render':'每个事项唯一 eventId，i 为已选句号。逐字摘录，不推定法律效果。',
                       'ack':'逐条回查原文，明确确认后才标已复核。'},
               example=[{'eventId':'E1','i':0,**fields}])
    if name=='timeline':
        out['stages']['render']+=' date 用年/月/日，raw 为原文日期，kind 限 occur 或 due，末日只作期限。'
    if name=='outline':
        out['stages']['render']+=' level 为 1 至 5，从 1 开始，逐级下钻。'
    print(json.dumps(out['example'],ensure_ascii=False))
    return out


def prepare(p, template):
    sources = load('sources')
    if not sources:
        raise ValueError('source_required')
    for file in sources:
        if not re.fullmatch(r'source-\d+\.txt',file) or Path(file).is_symlink():
            raise ValueError('source_name_invalid')
        text = Path(file).read_text('utf8')
        if '\ufffd' in text or re.search(r'[\x00-\x08\ue000-\uf8ff]|[□?？]{3,}',text) or not re.search('[一-鿿A-Za-z0-9]',text):
            raise ValueError('scan_unreadable:'+file)
    st = p.stage_read(list(sources))
    if not st['sentences'] or set(st['origin']) != set(st['files']):
        raise ValueError('source_without_sentence')
    st.update(template=template,next='offer')
    return st


def check(p, template, state, items):
    if not isinstance(items,list) or not 1<=len(items)<=500:
        return [],[dict(field='items',reason='expected_1_to_500')]
    yes={r['i'] for r in state['verdicts'] if r['is_event']}
    seen, used, trace, redo = set(),set(),[],[]
    depth = 0
    for index,row in enumerate(items):
        field = 'items.'+str(index)
        if not isinstance(row,dict):
            redo.append(dict(field=field,reason='object_required'))
            continue
        sid = row.get('i')
        identity = row.get('eventId')
        if type(sid)!=int or sid not in yes:
            redo.append(dict(field=field+'.i',reason='wrong_period'))
            continue
        if not isinstance(identity,str) or not re.fullmatch(r'[\w.-]{1,64}',identity) or identity in seen:
            redo.append(dict(field=field+'.eventId',reason='missing_or_duplicate'))
            continue
        seen.add(identity)
        used.add(sid)
        missing=[k for k in FORMS[template][1] if k not in row or (k!='level' and
                 (not isinstance(row[k],str) or not row[k].strip() or len(row[k])>500))]
        if missing:
            redo.extend(dict(field=field+'.'+k,reason='required') for k in missing)
            continue
        source=state['bindings'][state['origin'][sid]]
        anchor=state['anchors'][sid]
        sentence=state['sentences'][sid]
        raw=sentence
        if anchor:
            block=next(b for b in source['blocks'] if all(b[k]==anchor[k] for k in ('page','block','occurrence')))
            raw=block['raw']
        keys=['from','relation','to'] if template=='graph' else ['head']
        words=[row[k] for k in keys]
        if any(word not in sentence or word not in raw for word in words):
            redo.append(dict(field=field,reason='quote_not_in_source'))
            continue
        if template=='graph':
            if not re.search('.*?'.join(map(re.escape,words)),sentence,re.S):
                redo.append(dict(field=field,reason='edge_order'))
                continue
            label=' → '.join(words)
        else:
            label=row['head']
        if template=='outline':
            if type(row['level'])!=int or not 1<=row['level']<=min(5,depth+1):
                redo.append(dict(field=field+'.level',reason='outline_depth'))
                continue
            depth=row['level']
            label='　'*(depth-1)+label
        if template=='timeline':
            errs,_=p.C.check_dates(state['sentences'],[{**row,'certainty':'exact'}])
            if errs or row['kind'] not in ('occur','due') or row['raw'] not in raw:
                redo.append(dict(field=field+'.date',reason='date_mismatch',detail=errs))
                continue
            label=('期限末日 · ' if row['kind']=='due' else '')+row['date']+'  '+label
        trace.append(dict(eventId=identity,i=sid,sourceId=source['id'],version=source['version'],name=source['name'],
                          locator=source['locator'],anchor=anchor,raw=raw,label=label,
                          unverified=(anchor or source)['medium']!='text'))
    for sid in sorted(yes-used):
        redo.append(dict(field='items',reason='missing_event',i=sid))
    return trace,redo


def render(name,trace):
    lines=[]
    for row in trace:
        label=row['eventId']+'  '+row['label']+('（影像待核）' if row['unverified'] else '')
        lines.extend(textwrap.wrap(label,width=44,drop_whitespace=False))
        lines.append('')
    title=FORMS[name][0]+' · 律师复核稿'
    parts=[f'<svg xmlns="http://www.w3.org/2000/svg" width="960" height="{96+28*len(lines)}" font-family="Microsoft YaHei,sans-serif">',
           '<rect width="100%" height="100%" fill="#fbfaf7"/>',f'<text x="32" y="44" font-size="24" fill="#1d5750">{title}</text>']
    for i,line in enumerate(lines):
        parts.append(f'<text x="32" y="{90+i*28}" font-size="18" fill="#213747">{escape(line)}</text>')
    Path('selfprint.svg').write_text(''.join(parts)+'</svg>', encoding='utf8')
    save('selfprint-trace',{'template':name,'rows':trace})


def drive(p,cmd,name):
    if name not in FORMS:
        raise ValueError('unknown_template')
    result={'shape':shape(p,name),'redo':[]}
    try:
        if cmd=='shape':
            return 0
        if cmd=='read':
            st=prepare(p,name)
        else:
            st=load('state')
            if not isinstance(st,dict) or st.get('template')!=name or not all(k in st for k in
                    ('sentences','origin','anchors','files','bindings','next')):
                raise ValueError('state_mismatch')
            if cmd=='offer':
                if Path('verdicts.txt').is_file():
                    verdicts,result['redo']=p.parse_verdict_txt(Path('verdicts.txt').read_text('utf8'),range(len(st['sentences'])))
                else:
                    verdicts=load('verdicts')
                if not result['redo']:
                    if not isinstance(verdicts,list) or not all(isinstance(v,dict) for v in verdicts):
                        raise ValueError('bad_json:verdicts')
                    errs,redo=p.C.check_classify(st['sentences'],verdicts)
                    if errs:
                        result['redo']=[dict(field='verdicts',reason=e) for e in errs]
                    else:
                        st.update(verdicts=verdicts,next='render')
                        st.pop('items',None)
                        save('verdicts',verdicts)
            elif cmd=='render':
                if not st.get('verdicts'):
                    raise ValueError('state_mismatch')
                items=load('items')
                trace,result['redo']=check(p,name,st,items)
                if not result['redo']:
                    render(name,trace)
                    st.update(items=items,next='ack')
            else:
                if st['next'] not in ('offer','render','ack','complete'):
                    raise ValueError('state_mismatch')
                for key in ['verdicts','items'][:{'offer':0,'render':1,'ack':2,'complete':2}[st['next']]]:
                    if load(key)!=st.get(key):
                        raise ValueError('state_mismatch:'+key)
                if cmd=='ack':
                    if st['next']!='ack':
                        raise ValueError('state_mismatch')
                    st['next']='complete'
        if not result['redo']:
            save('state',st)
    except ValueError as exc:
        result['error']=str(exc)
    finally:
        save('selfprint',result)
    return 1 if result['redo'] or result.get('error') else 0

