import React, { useEffect, useRef, useState } from 'react';

function ImaJobOutput({ job, now, onCancel }) {
  if (!job) return null;
  return <>
    {job.state === 'running' && <>
      <p>剩余 {Math.max(0, Math.ceil((job.deadlineAt - now) / 1000))} 秒</p>
      <button onClick={onCancel}>本地取消</button>
    </>}
    {job.state === 'cancelled' && <p>本地已取消，远端未确认</p>}
    {job.state === 'completed' && <>
      <h4>云端回答</h4><pre>{job.answer}</pre>
      <h4>原返回出处 · {job.verification}</h4>
      {job.references.map((r, i) => <p key={i}>{r.title} · {r.libraryId} · {r.location}</p>)}
    </>}
    {job.error && <p>云查询未完成 · {job.error}</p>}
    {job.local && <><h4>本地知识库结果</h4>{job.local.map((row) => <div key={row.wiki_id}>
      {row.name} · {row.state}{row.hits.map((hit, i) => <pre key={i}>{hit.title} {hit.path} {hit.snippet}</pre>)}
    </div>)}</>}
  </>;
}

function ImaQueryForm({ busy, running, sources, ids, question, review, onLoad, onToggle, onEdit, onPreview, onStart }) {
  return <fieldset disabled={busy || running}>
    <button onClick={onLoad}>选择 IMA 并读取授权目录</button>
    {sources.map((row) => <label key={row.id}>
      <input type="checkbox" checked={ids.includes(row.id)} onChange={(e) => onToggle(row.id, e.target.checked)} />
      {row.name} · {row.description}
    </label>)}
    {sources.length > 0 && <>
      <label>本次纯文本问题<textarea value={question} onChange={(e) => onEdit(e.target.value)} /></label>
      <button disabled={!question.trim() || !ids.length} onClick={onPreview}>预览本次发送内容</button>
    </>}
    {review && <>
      <p>{review.ready ? '请再次核对脱敏内容' : '自动脱敏未就绪，请逐字检查后再确认'}</p>
      <pre>{review.question}</pre>
      <p>{sources.filter((s) => review.selected.includes(s.id)).map((s) => s.name).join('，') || '目录无匹配，将仅查本地'}</p>
      <button onClick={onStart}>{review.selected.length ? '确认仅发送本问题一次（最多 210 秒）' : '仅查本地'}</button>
    </>}
  </fieldset>;
}

export default function ImaPanel({ api, threadId }) {
  const [available, ready] = useState(false);
  const [sources, show] = useState([]);
  const [ids, select] = useState([]);
  const [question, edit] = useState('');
  const [review, setReview] = useState(null);
  const [job, update] = useState(null);
  const [busy, wait] = useState(false);
  const [error, notice] = useState('');
  const [now, tick] = useState(Date.now());
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    if (threadId) api('/ima/sources', { threadId }).then((r) => { if (live.current) ready(r.available === true); }, () => ready(false));
    return () => { live.current = false; };
  }, [threadId]);
  useEffect(() => {
    if (job?.state !== 'running') return;
    let active = true;
    const poll = setTimeout(async () => {
      try { const v = await api('/ima/research', { threadId, requestId: job.requestId, op: 'status' }); if (active) { tick(Date.now()); update(v); } }
      catch (e) { if (active) { notice(e.message); update(null); show([]); select([]); } }
    }, 700);
    return () => { active = false; clearTimeout(poll); };
  }, [job]);
  if (!available) return null;
  const run = async (fn) => {
    wait(true); notice('');
    try { const apply = await fn(); if (live.current) apply(); }
    catch (e) { if (live.current) { show([]); select([]); setReview(null); update(null); notice(e.message); } }
    finally { if (live.current) wait(false); }
  };
  const action = (op, body) => api('/ima/research', { threadId, op, selected: true, ...body });
  const clear = () => { setReview(null); update(null); };
  return <details className="kb-study" data-ima-source="">
    <summary>可选资料源 · IMA</summary>
    <p>默认仅检索本地。读取云端授权目录后，选库并核对本次纯文本。不会附带文档或对话。</p>
    <ImaQueryForm
      busy={busy} running={job?.state === 'running'} sources={sources} ids={ids} question={question} review={review}
      onLoad={() => run(async () => { const d = await api('/ima/sources', { threadId, selected: true, confirm: true }); return () => { clear(); show(d.sources); select([]); notice(d.reason || (!d.sources.length ? '无授权资料库' : '')); }; })}
      onToggle={(id, on) => { clear(); select(on ? [...ids, id] : ids.filter((v) => v !== id)); }}
      onEdit={(v) => { clear(); edit(v); }}
      onPreview={() => run(async () => { const requestId = crypto.randomUUID(); const r = await action('preview', { requestId, question, libraryIds: ids }); return () => { update(null); setReview({ ...r, requestId }); }; })}
      onStart={() => run(async () => { const r = await action('start', { requestId: review.requestId, token: review.token, confirm: true }); return () => { tick(Date.now()); update(r); setReview(null); }; })}
    />
    <ImaJobOutput job={job} now={now} onCancel={() => run(async () => { const v = await action('cancel', { requestId: job.requestId }); return () => update(v); })} />
    <p role="status">{busy ? '处理中…' : error}</p>
  </details>;
}
