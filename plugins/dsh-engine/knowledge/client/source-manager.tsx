import './source-manager.css';
import React, { useEffect, useRef, useState } from 'react';

const stateLabel = {
  idle: '未开启', closed: '已关闭', unavailable: '不可用', interrupted: '中断，需续扫',
  evicted: '已让出监听名额', complete: '完整扫描', running: '扫描中', partial: '扫描不完整',
  failed: '失败', disabled: '不纳入事实源', unsupported: '格式不支持', degraded: '部分可用', ready: '可用',
};
const reasonLabel = {
  model_missing: '向量模型未安装，待索引', embedding_failed: '向量生成失败', parse_failed: '解析失败，请转换格式',
  empty: '空文档', needsOCR: 'OCR 待处理', encrypted: '请先解密', missingCachedValue: '部分公式缺少缓存值',
  video_selection_required: '请在视频页明确选取', scan_file_limit: '文件过大', ENOSPC: '磁盘空间不足',
};

function dataUrl(file) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function CaseSourcesBody({
  caseId, busy, scan, status, kind, files, replace, jurisdiction, version, filtered, text, hits,
  onCloseCase, onRescan, onRetry, onKind, onJurisdiction, onVersion, onCancelReplace, onFiles,
  onUpload, onFilter, onDownload, onReplace, onReembed, onText, onSearch,
}) {
  return <fieldset disabled={busy} style={{ minWidth: 0 }}>
    <legend>当前案件 {caseId}</legend>
    <button onClick={onCloseCase}>关闭本案</button>
    <button onClick={onRescan}>重新扫描</button>
    <p>{stateLabel[scan?.state]} · {scan?.watching ? '监听中' : '未监听'}{scan?.state !== 'complete' && ' · 未确认同步，保留原索引'}</p>
    <p>上次扫描 {scan?.scannedAt ? new Date(scan.scannedAt).toLocaleString('zh-CN') : '暂无记录'}</p>
    {scan?.issues.map((i, n) => <p key={n}>{i.path} {i.code}</p>)}
    <details><summary>目录文件 {scan?.files.length || 0}</summary>
      {scan?.files.map((item) => <p key={item.id}>{item.path} · {stateLabel[item.state]} {reasonLabel[item.reason] || item.reason}
        {item.state === 'failed' && <button onClick={() => onRetry(item.id)}>重试</button>}</p>)}</details>
    <select aria-label="来源类别" value={replace?.source_kind || kind} disabled={!!replace} onChange={(e) => onKind(e.target.value)}>
      <option value="original">原文材料</option><option value="deliverable">己方成果（不进入事实源）</option>
    </select>
    <p><input aria-label="法域" value={jurisdiction} placeholder="法域（自述）" onChange={(e) => onJurisdiction(e.target.value)} />
      <input aria-label="版本" value={version} placeholder="版本或时期（未核）" onChange={(e) => onVersion(e.target.value)} /></p>
    {replace && <p>替换 {replace.filename} v{replace.revision}<button onClick={onCancelReplace}>取消替换</button></p>}
    <label>文件<input type="file" multiple={!replace} onChange={(e) => onFiles(Array.from(e.target.files))} /></label>
    {!replace && <label>指定目录<input type="file" webkitdirectory="" multiple onChange={(e) => onFiles(Array.from(e.target.files))} /></label>}
    <button disabled={!files.length || (replace && files.length !== 1)} onClick={onUpload}>登记原件（{files.length}）</button>
    <p>{files.map((f) => f.webkitRelativePath || f.name).join('，')}</p>
    <label><input type="checkbox" checked={filtered} onChange={(e) => onFilter(e.target.checked)} />仅失败</label>
    <p>上传来源 · {stateLabel[status?.health] || '尚未取得'}</p>
    {status?.items.filter((s) => !filtered || s.state === 'failed').map((s) => <p key={s.documentId}>
      {s.metadata.path || s.filename} v{s.revision} · {s.metadata.timestamp || new Date(s.created).toISOString()} · {s.metadata.jurisdiction} {s.metadata.version} · 效力未核
      <br />{stateLabel[s.state]} {reasonLabel[s.quality] || s.quality} {reasonLabel[s.reason] || s.reason}
      <button onClick={() => onDownload(s.documentId, s.revision)}>查看原件</button>
      <button onClick={() => onReplace(s)}>提交新版</button>
      {s.retryable && <button onClick={() => onRetry(s.sourceId)}>重试</button>}
      {s.state === 'ready' && s.signature && <button onClick={() => onReembed(s.sourceId)}>重建向量</button>}
    </p>)}
    <input aria-label="原文检索词" value={text} onChange={(e) => onText(e.target.value)} />
    <button disabled={!text.trim()} onClick={onSearch}>查原文</button>
    {hits.map((r) => <blockquote key={r.id} style={{ whiteSpace: 'pre-wrap' }}>{r.quote}
      <br />{r.section.join(' › ')} {r.sheet} {r.cell} {r.page && '页 ' + r.page} {r.paragraph != null && '段 ' + (r.paragraph + 1)}
      <button onClick={() => onDownload(r.source_id, r.source_revision)}>原件 v{r.source_revision}</button></blockquote>)}
  </fieldset>;
}

async function uploadFilesBatch({ files, mounted, serial, request, jurisdiction, version, replace, kind }) {
  const reports = [];
  const token = serial.current;
  for (const file of files) {
    if (!mounted.current || serial.current !== token) break;
    try {
      if (file.size > 10 * 1024 * 1024) throw Error('超过 10 MiB');
      const r = await request('upload', {
        filename: file.name, encoding: 'base64', content: await dataUrl(file),
        metadata: { path: file.webkitRelativePath || file.name, timestamp: new Date(file.lastModified).toISOString(), jurisdiction, version },
        source_kind: replace?.source_kind || kind, documentId: replace?.documentId, revision: replace?.revision,
      });
      reports.push(file.name + ' · ' + (reasonLabel[r.reason] || reasonLabel[r.quality] || r.reason || r.quality));
    } catch (err) { reports.push(file.name + ' · ' + err.message); }
  }
  return reports.join('，');
}

function triggerBase64Download(row) {
  const a = document.createElement('a');
  a.download = row.filename;
  a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(row.content), (x) => x.charCodeAt(0))]));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

export default function SourceManager({ api, initialCase, wiki }) {
  const [entry, setEntry] = useState(initialCase || ''), [caseId, setCase] = useState(''), [kind, setKind] = useState('original');
  const [files, setFiles] = useState([]), [replace, setReplace] = useState(null), [jurisdiction, setJurisdiction] = useState('');
  const [version, setVersion] = useState(''), [scan, setScan] = useState(null), [status, setStatus] = useState(null);
  const [hits, setHits] = useState([]), [text, setText] = useState(''), [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false), [filtered, setFiltered] = useState(false);
  const mounted = useRef(true), serial = useRef(0);
  const request = (action, extra = {}) => api('/sources', { caseId, wiki_id: wiki || undefined, action, ...extra });
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; serial.current++; }; }, []);
  async function perform(action) {
    const token = ++serial.current;
    setMessage(''); setBusy(true);
    try {
      const msg = await action();
      if (token !== serial.current) return;
      setMessage(msg || '');
      const { scan: nextScan } = await request('scanStatus');
      if (token !== serial.current) return;
      setScan(nextScan);
      try { const res = await request('status'); if (token === serial.current) setStatus(res); }
      catch (err) { if (token === serial.current) { setStatus(null); setMessage((msg || '') + ' ' + (err.message.includes('not_initialized') ? '尚未上传案件原件' : '来源不可用 · ' + err.message)); } }
    } catch (err) { if (token === serial.current) { setStatus(null); setHits([]); setMessage(err.message); } }
    finally { if (token === serial.current) setBusy(false); }
  }
  useEffect(() => {
    setStatus(null); setHits([]); setScan(null); setReplace(null); setFiles([]); setMessage('');
    if (!caseId) return;
    void perform(async () => ((await request('scan')).scan.state === 'complete' ? '已完成首次扫描' : '请核对扫描状态'));
    const timer = setInterval(() => {
      const token = serial.current;
      request('scanStatus').then((r) => { if (token === serial.current) setScan(r.scan); }, (err) => { if (token === serial.current) { setScan(null); setHits([]); setStatus(null); setMessage(err.message); } });
    }, 5000);
    return () => { clearInterval(timer); serial.current++; request('close').catch((err) => console.warn('关闭本案监听失败', err.message)); };
  }, [caseId, wiki]);
  const retry = (id) => perform(async () => { const { results } = await request('retry', { sourceId: id }); return results[0].ok ? '重试成功' : '重试未完成 · ' + (reasonLabel[results[0].reason] || results[0].reason || '请核对文件'); });
  const download = (sourceId, rev) => perform(async () => { const row = await request('read', { sourceId, revision: rev }); if (mounted.current) triggerBase64Download(row); });
  const upload = () => perform(async () => { setHits([]); const out = await uploadFilesBatch({ files, mounted, serial, request, jurisdiction, version, replace, kind }); setReplace(null); setFiles([]); return out; });
  return <details data-kb-sources="" style={{ paddingBlock: 8, overflowWrap: 'anywhere' }}>
    <summary>案件原件与目录巡检</summary>
    <p>仅索引所选案件的原文。知识库归纳须另行核对，未命中不能证明材料不存在。</p>
    <input aria-label="原件案件编号" value={entry} onChange={(e) => setEntry(e.target.value)} />
    <button disabled={!entry.trim() || busy} onClick={() => setCase(entry.trim())}>打开并监听</button>
    {caseId && busy && <button onClick={() => { serial.current++; setCase(''); setBusy(false); }}>停止本案巡检并关闭</button>}
    {caseId && <CaseSourcesBody
      caseId={caseId} busy={busy} scan={scan} status={status} kind={kind} files={files} replace={replace}
      jurisdiction={jurisdiction} version={version} filtered={filtered} text={text} hits={hits}
      onCloseCase={() => setCase('')} onRescan={() => perform(() => request('scan').then(() => ''))} onRetry={retry}
      onKind={setKind} onJurisdiction={setJurisdiction} onVersion={setVersion} onCancelReplace={() => setReplace(null)}
      onFiles={setFiles} onUpload={upload} onFilter={setFiltered} onDownload={download} onReplace={(s) => { setReplace(s); setFiles([]); }}
      onReembed={(sourceId) => perform(async () => ((await request('retry', { sourceId, reembed: true })).results[0].ok ? '已更新向量' : '向量更新未成功，旧索引保留'))}
      onText={setText} onSearch={() => perform(async () => { const r = await request('search', { query: text }); setHits(r.items); return r.note; })}
    />}
    <p role="status">{busy ? '正在处理…' : message}</p>
  </details>;
}
