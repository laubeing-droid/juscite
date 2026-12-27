/**
 * Shared client transport, quote verification, markdown renderer, icons, and base UI atoms.
 */
import React from 'react';
import { normalizeQuoteText } from '../../flow/quote-back.mjs';

export const h = React.createElement;
export const API = '/v1/dsh/plugin-api/api/juscite-knowledge';
export const SLOT_DECL = { name: 'sidebar.pages', key: 'juscite-knowledge', id: 'knowledge-page', scope: 'application', category: 'materials', order: 20, label: '知识库' };
export const TEXT_EXTS = ['.md', '.markdown', '.txt', '.text', '.html', '.htm', '.json', '.csv', '.log', '.xml', '.yml', '.yaml'];

export const C = {
  ink: 'var(--ds-ink, var(--ds-text, inherit))', muted: 'var(--ds-muted, var(--ds-text-muted, inherit))',
  faint: 'var(--ds-faint, inherit)', border: 'var(--ds-border, rgba(127,127,127,.35))',
  borderSoft: 'var(--ds-border-muted, rgba(127,127,127,.22))', card: 'var(--ds-card-soft, var(--ds-surface-card, transparent))',
  accent: 'var(--ds-accent, #4b7bd6)', danger: 'var(--ds-danger, #d05656)',
};

export const I_UPLOAD = '<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 17v2a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-2"/>';
export const I_FOLDER = '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/>';
export const I_DOC = '<path d="M6 2h9l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z"/><path d="M14 2v6h6"/>';
export const I_SEARCH = '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>';
export const I_CHAT = '<path d="M21 12a8 8 0 0 1-8 8H4l2.5-2.5A8 8 0 1 1 21 12z"/>';
export const I_BACK = '<path d="m14 6-6 6 6 6"/>';
export const I_SEND = '<path d="m3 11 18-8-8 18-2.5-7.5L3 11z"/>';
export const I_BOOK = '<path d="M4 4h7a3 3 0 0 1 3 3v13a2.5 2.5 0 0 0-2.5-2.5H4V4z"/><path d="M20 4h-6v13.5"/>';

export function verifyQuote(value, quote, candidate = false) {
  const needle = normalizeQuoteText(quote);
  if (!needle) return { status: 'fabricated' };
  if (typeof value !== 'string' || !value.trim()) return { status: 'unavailable' };
  let text = '';
  const spans = [];
  for (let offset = 0; offset < value.length;) {
    const ch = String.fromCodePoint(value.codePointAt(offset));
    const folded = normalizeQuoteText(ch);
    for (let i = 0; i < folded.length; i++) spans.push([offset, offset + ch.length]);
    text += folded;
    offset += ch.length;
  }
  const start = text.indexOf(needle);
  if (start < 0) return { status: 'mismatch' };
  if (text.indexOf(needle, start + 1) >= 0) return { status: 'ambiguous' };
  if (candidate) return { status: 'candidate' };
  return { status: 'exact', charStart: spans[start][0], charEnd: spans[start + needle.length - 1][1] };
}

export function rt(path, method, body) {
  const dsGui = (typeof window !== 'undefined' && window.dsGui) ? window.dsGui : null;
  if (!dsGui || typeof dsGui.runtimeRequest !== 'function') {
    return Promise.reject(new Error('knowledge_client: 壳桥 window.dsGui 不在位（非宿主页环境）'));
  }
  return Promise.resolve()
    .then(() => dsGui.runtimeRequest(path, method, body === undefined ? undefined : JSON.stringify(body)))
    .then((res) => {
      let parsed = null;
      try { parsed = res?.body ? JSON.parse(res.body) : null; } catch { parsed = null; }
      if (!res || !res.ok) {
        if (parsed?.state) throw Object.assign(new Error(parsed.hint || parsed.state), { state: parsed.state });
        throw new Error((parsed && parsed.error) || (res && res.body) || ('请求失败：' + (res && res.status)));
      }
      return parsed;
    });
}

export const api = (suffix, body) => rt(API + suffix, 'POST', body || {});
export const isTextFile = (name) => TEXT_EXTS.some((ext) => String(name || '').toLowerCase().endsWith(ext));
export const pageTextOf = (item) => (item ? String(item.content ?? item.text ?? item.body ?? '') : '');
export const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
export const markSourceReferences = (answer) => String(answer || '').replace(/\[来源\s*(\d+)\](?!\()/g, (_m, n) => `[来源 ${n}](#knowledge-source-${n})`);

export function renderMarkdown(text) {
  let escaped = escapeHtml(markSourceReferences(text));
  const fences = [];
  escaped = escaped.replace(/```[\s\S]*?```/g, (m) => { fences.push(m.replace(/^```[a-z]*\n?/i, '').replace(/```$/, '')); return `\u0000FENCE${fences.length - 1}\u0000`; });
  escaped = escaped.replace(/\[来源\s*(\d+)\]\(#knowledge-source-\d+\)/g, (_m, n) => `<a href="#" data-kb-source-link="" data-kb-source-ref="${n}">[来源 ${n}]</a>`);
  escaped = escaped.replace(/`([^`\n]+)`/g, (_m, code) => `<code>${code}</code>`);
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, (_m, b) => `<strong>${b}</strong>`);
  escaped = escaped.replace(/^#{1,6}\s+(.+)$/gm, (_m, title) => `<strong>${title}</strong>`);
  return escaped.replace(/\u0000FENCE(\d+)\u0000/g, (_m, i) => `<pre data-kb-fence="">${fences[Number(i)]}</pre>`);
}

export function parseFrontmatterSources(content) {
  const m = String(content || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return [];
  const out = [];
  const sm = m[1].match(/^sources:\s*\[([^\]]*)\]/m);
  if (sm) {
    sm[1].split(',').forEach((p) => { const n = p.trim().replace(/^["']|["']$/g, ''); if (n) out.push(n); });
    return out;
  }
  const lines = m[1].match(/^sources:\s*$/m);
  if (lines) {
    for (const line of m[1].slice(m[1].indexOf(lines[0]) + lines[0].length).split(/\r?\n/)) {
      const lm = line.match(/^\s*-\s*(.+)$/);
      if (!lm) break;
      out.push(lm[1].trim().replace(/^["']|["']$/g, ''));
    }
  }
  return out;
}

export const debugState = { recentSourceMap: {}, uploadRef: null, sendRef: null, log: [] };
export function dlog(entry) {
  debugState.log.push(Object.assign({ t: new Date().toISOString().slice(11, 23) }, entry));
  if (debugState.log.length > 60) debugState.log.shift();
}
export function setRecentSourceMap(map) { debugState.recentSourceMap = map || {}; }

export function svg(paths, size) {
  return h('svg', {
    viewBox: '0 0 24 24', width: size || 14, height: size || 14, fill: 'none',
    stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
    style: { flexShrink: 0 }, 'aria-hidden': true, dangerouslySetInnerHTML: { __html: paths },
  });
}

export function Row(props) {
  return h('div', {
    onClick: props.onClick, 'data-kb-row': props.tag || '',
    style: { display: 'flex', alignItems: 'flex-start', gap: 6, width: '100%', textAlign: 'left', padding: '7px 8px', borderRadius: 9, border: '1px solid ' + C.borderSoft, background: C.card, cursor: props.onClick ? 'pointer' : 'default', minWidth: 0, boxSizing: 'border-box' },
  },
  h('span', { style: { color: C.muted, marginTop: 1 } }, props.icon || svg(I_DOC)),
  h('div', { style: { minWidth: 0, flex: 1 } },
    h('div', { style: { fontSize: 12.5, color: C.ink, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, props.title),
    props.subtitle ? h('div', { style: { fontSize: 11, color: C.muted, marginTop: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, props.subtitle) : null));
}

export function TabButton(props) {
  const active = props.active;
  return h('button', {
    type: 'button', onClick: props.onClick, 'data-kb-tab': props.tag,
    style: {
      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '6px 0', fontSize: 12, borderRadius: 8,
      cursor: 'pointer', border: '1px solid ' + (active ? C.accent : C.borderSoft),
      background: active ? 'color-mix(in srgb, ' + C.accent + ' 12%, transparent)' : 'transparent',
      color: active ? C.accent : C.muted, fontWeight: active ? 600 : 400,
    },
  }, props.icon, props.label);
}

export function StatusPill({ status: st }) {
  let text, color;
  if (!st) { text = '状态…'; color = C.muted; }
  else if (st.state && st.state !== 'ready') { text = st.hint; color = st.ksOk ? C.muted : C.danger; }
  else if (!st.ksOk) { text = '服务不可达'; color = C.danger; }
  else if (!st.wikiStatus) { text = '空库'; color = C.muted; }
  else { text = String(st.wikiStatus) + (st.pageCount != null ? ' · ' + st.pageCount + ' 页' : ''); color = st.wikiStatus === 'ready' ? C.accent : (st.wikiStatus === 'failed' ? C.danger : C.muted); }
  return h('span', {
    'data-kb-wiki-status': '',
    style: { fontSize: 10.5, color, border: '1px solid ' + C.borderSoft, borderRadius: 999, padding: '2px 8px', whiteSpace: 'nowrap', maxWidth: '60%', overflow: 'hidden', textOverflow: 'ellipsis' },
  }, text);
}
