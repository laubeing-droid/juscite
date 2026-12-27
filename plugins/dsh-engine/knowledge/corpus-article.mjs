/**
 * CAML corpus article workflow module (P12-W20: A1254).
 * Adapted from OpenContracts caml_article.py (MIT, see ./upstream/opencontracts/LICENSE.txt).
 */
import { namedError } from './lib/shared.js';

const DIRECTIVE_ARG_RE = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/g;
const DIRECTIVE_RE = /\{\{@([a-zA-Z_][\w-]*)(?:\s+([^}]*))?\}\}/g;
const VALID_CITE_MODES = new Set(['sentence', 'paragraph', 'block']);

export function parseDirectiveArgs(raw) {
  if (!raw || typeof raw !== 'string') return {};
  const args = {};
  const trimmed = raw.trim();
  if (!trimmed) return args;
  let matched = false;
  DIRECTIVE_ARG_RE.lastIndex = 0;
  let m;
  while ((m = DIRECTIVE_ARG_RE.exec(trimmed)) !== null) {
    matched = true;
    args[m[1]] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  if (!matched) {
    const first = trimmed.split(/\s+/)[0];
    if (VALID_CITE_MODES.has(first)) args.mode = first;
    else args.ref = trimmed;
  }
  return args;
}

function isTableBlock(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return false;
  return lines.every((l) => l.startsWith('|')) || (lines.length >= 2 && lines[0].includes('|') && /^\|?[\s:|-]+\|?$/.test(lines[1]));
}

function looksLikeProse(text, isFence, isTable) {
  if (isFence || isTable) return false;
  const stripped = String(text ?? '').trim();
  if (!stripped || /^[-_=*\s]+$/.test(stripped)) return false;
  return !/^(#{1,6}\s|>|\||```|~~~|\[component:|[-*+][ \t]|\d+\.\s)/.test(stripped);
}

function splitBlocksWithFences(content) {
  const lines = content.split(/(\r?\n)/);
  const blocks = [];
  let offset = 0;
  let buf = '';
  let bufStart = 0;
  let inFence = false;
  let fenceChar = '';
  let blockIsFence = false;
  const flush = (endOffset) => {
    if (buf.trim()) blocks.push({ charStart: bufStart, charEnd: endOffset, text: buf, isFence: blockIsFence, isTable: !blockIsFence && isTableBlock(buf) });
    buf = '';
    blockIsFence = false;
  };
  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? '';
    const full = line + (lines[i + 1] ?? '');
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!inFence && fenceMatch) {
      flush(offset); inFence = true; fenceChar = fenceMatch[1][0]; blockIsFence = true; bufStart = offset; buf = full;
    } else if (inFence) {
      buf += full;
      if (trimmed.startsWith(fenceChar.repeat(3))) { inFence = false; fenceChar = ''; flush(offset + full.length); }
    } else if (trimmed === '') { flush(offset); }
    else { if (!buf) bufStart = offset; buf += full; }
    offset += full.length;
  }
  flush(offset);
  return blocks;
}

function parseBlockDirectives(blk, blockIdx) {
  const directives = [];
  const ignored = [];
  DIRECTIVE_RE.lastIndex = 0;
  let m;
  while ((m = DIRECTIVE_RE.exec(blk.text)) !== null) {
    const name = m[1].toLowerCase();
    const args = parseDirectiveArgs(m[2] ?? '');
    const entry = {
      raw: m[0], name, args, mode: VALID_CITE_MODES.has(args.mode) ? args.mode : 'paragraph',
      blockIdx, offset: blk.charStart + m.index,
    };
    const ignoreReason = blk.isFence ? 'in_code_fence' : blk.isTable ? 'in_table'
      : name === 'agent' ? 'agent_directive_blocked' : name !== 'cite' ? 'unsupported_directive' : null;
    if (ignoreReason) ignored.push({ ...entry, reason: ignoreReason, executed: false });
    else directives.push(entry);
  }
  return { directives, ignored };
}

export function readArticle(md) {
  const content = typeof md === 'string' ? md : String(md ?? '');
  const directives = [];
  const ignoredDirectives = [];
  const blocks = splitBlocksWithFences(content).map((blk, blockIdx) => {
    const parsed = parseBlockDirectives(blk, blockIdx);
    directives.push(...parsed.directives);
    ignoredDirectives.push(...parsed.ignored);
    const isProse = looksLikeProse(blk.text, blk.isFence, blk.isTable);
    return {
      blockIdx, charStart: blk.charStart, charEnd: blk.charEnd, text: blk.text,
      isFence: blk.isFence, isTable: blk.isTable, isProse,
      directives: parsed.directives, ignoredDirectives: parsed.ignored,
      needs_citation_candidate: isProse && (!parsed.directives.length || parsed.directives.some((d) => !d.args.source && !d.args.id && !d.args.annotationId)),
      hasCitation: parsed.directives.length > 0,
    };
  });
  return {
    content, blocks, directives, ignoredDirectives,
    candidate_block_indices: blocks.filter((b) => b.needs_citation_candidate).map((b) => b.blockIdx),
    citedCount: directives.filter((d) => Boolean(d.args.source || d.args.id || d.args.annotationId)).length,
    hasAgentDirective: ignoredDirectives.some((d) => d.reason === 'agent_directive_blocked'),
    agentDirectivesExecuted: false,
  };
}

function buildVerifiedCandidate(real, { blockIdx, targetWikiId, locatorOverride, pageFallback, text }) {
  const rev = real.revision ?? real.sourceRevision ?? 1;
  const locator = locatorOverride ?? real.locator ?? (real.page ? `p.${real.page}` : `rev:${rev}#${real.filename || real.sourceKey}`);
  return {
    blockIdx, sourceKey: real.sourceKey ?? real.id ?? real.filename, sourceRevision: Number(rev),
    wikiId: real.wikiId ?? targetWikiId ?? null, filename: real.filename ?? '', annotationId: real.annotationId ?? null,
    page: real.page ?? pageFallback ?? null, locator, snippet: String(text ?? '').slice(0, 240),
    status: 'verified_source', verifiable: true, reviewStatus: 'pending_lawyer_review',
    directive: `{{@cite mode=paragraph source="${real.sourceKey ?? real.filename}" revision=${rev} locator="${locator}"}}`,
  };
}

async function resolveExplicitSource(sourceList, targetWikiId, readRaw, item) {
  const match = sourceList.find((s) => {
    if (targetWikiId && s.wikiId && s.wikiId !== targetWikiId) return false;
    if (item.revision != null && Number(s.revision ?? s.sourceRevision) !== Number(item.revision)) return false;
    if (item.source && (s.sourceKey === item.source || s.filename === item.source)) return true;
    return Boolean(item.ref && (s.annotationId === item.ref || s.sourceKey === item.ref || s.filename === item.ref || s.id === item.ref));
  });
  if (!match) return null;
  let verifiedText = String(match.text ?? match.content ?? '');
  if (typeof readRaw === 'function' && match.filename) {
    const raw = await readRaw({ wikiId: targetWikiId ?? match.wikiId, filename: match.filename, revision: match.revision ?? match.sourceRevision });
    if (!raw || raw.missing) return null;
    verifiedText = String(raw.content ?? raw.text ?? verifiedText);
  }
  return { ...match, verifiedText };
}

export async function proposeCitation(articleOrMd, sourcesInput = [], opts = {}) {
  const article = typeof articleOrMd === 'string' ? readArticle(articleOrMd) : (articleOrMd ?? readArticle(''));
  const targetWikiId = opts.wikiId ?? (Array.isArray(sourcesInput) ? null : sourcesInput?.wikiId) ?? null;
  const sourceList = Array.isArray(sourcesInput) ? sourcesInput : (Array.isArray(sourcesInput?.items) ? sourcesInput.items : []);
  const readRaw = opts.readRaw ?? (!Array.isArray(sourcesInput) ? sourcesInput?.readRaw : null);
  const candidates = [];
  const unverifiable = [];
  const toCheck = [
    ...article.directives.filter((d) => d.args.source || d.args.id || d.args.annotationId || d.args.ref).map((d) => ({
      blockIdx: d.blockIdx, ref: d.args.id || d.args.annotationId || d.args.source || d.args.ref,
      source: d.args.source || null, revision: d.args.revision != null ? Number(d.args.revision) : null,
      page: d.args.page != null ? Number(d.args.page) : null, locator: d.args.locator || d.args.ref || null, rawDirective: d.raw,
    })),
    ...(Array.isArray(opts.requestedRefs) ? opts.requestedRefs : []).map((r) => (typeof r === 'string' ? { ref: r } : r)),
  ];
  for (const item of toCheck) {
    const real = await resolveExplicitSource(sourceList, targetWikiId, readRaw, item);
    if (!real) {
      unverifiable.push({ blockIdx: item.blockIdx ?? null, ref: item.ref ?? item.source ?? null, status: 'unverifiable', verifiable: false, label: '未核', reason: 'source_not_found_in_wiki' });
    } else {
      candidates.push(buildVerifiedCandidate(real, { blockIdx: item.blockIdx ?? null, targetWikiId, locatorOverride: item.locator, pageFallback: item.page, text: real.verifiedText }));
    }
  }
  for (const blockIdx of article.candidate_block_indices) {
    const blk = article.blocks.find((b) => b.blockIdx === blockIdx);
    if (!blk || candidates.some((c) => c.blockIdx === blockIdx) || unverifiable.some((u) => u.blockIdx === blockIdx)) continue;
    const query = String(opts.queryText ?? blk.text).trim();
    const matched = sourceList.filter((s) => {
      if (targetWikiId && s.wikiId && s.wikiId !== targetWikiId) return false;
      const body = String(s.text ?? s.content ?? s.title ?? s.filename ?? '');
      return Boolean(body) && (body.includes(query.slice(0, 8)) || query.includes(body.slice(0, 8)));
    });
    if (!matched.length) {
      unverifiable.push({ blockIdx, ref: null, status: 'unverifiable', verifiable: false, label: '未核', reason: 'no_matching_source_in_wiki' });
    } else {
      for (const real of matched.slice(0, Number(opts.limit ?? 5))) {
        candidates.push(buildVerifiedCandidate(real, { blockIdx, targetWikiId, text: real.text ?? real.content ?? '' }));
      }
    }
  }
  return { candidates, unverifiable };
}

function countOccurrences(haystack, needle) {
  let count = 0;
  for (let pos = 0; ;) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) return count;
    count += 1;
    pos = idx + needle.length;
  }
}

function validateEditPreconditions({ content, targetText, replacementText, expectedRevision, currentRevision, opts }) {
  const failDraft = (status, code, error, extra = {}) => ({
    ok: false, status, code, error, draftPreserved: true, draft: replacementText, content, currentRevision, ...extra,
  });
  if (!targetText) return failDraft(400, 'target_text_required', 'target_text 不能为空');
  if (targetText === replacementText) return failDraft(400, 'edit_no_change', '目标文本与替换文本相同，无改动可应用');
  if (expectedRevision !== undefined && currentRevision !== undefined && Number(expectedRevision) !== Number(currentRevision)) {
    return failDraft(409, 'revision_conflict', `文档版本已变化（期望 ${expectedRevision}，当前 ${currentRevision}），草稿已保留`, {
      expectedRevision: Number(expectedRevision), currentRevision: Number(currentRevision),
    });
  }
  const occurrences = countOccurrences(content, targetText);
  if (occurrences === 0) return failDraft(400, 'target_not_found', '目标子串在文章中未找到，请重新读取文章', { occurrences: 0 });
  if (occurrences > 1) return failDraft(409, 'target_ambiguous', `目标子串命中 ${occurrences} 处，请提供更长的唯一子串`, { occurrences });
  if (Array.isArray(opts.sources)) {
    for (const d of readArticle(replacementText).directives) {
      const refId = d.args.id || d.args.annotationId || d.args.source;
      if (!refId) continue;
      const found = opts.sources.some((s) => (!opts.wikiId || !s.wikiId || s.wikiId === opts.wikiId)
        && (s.annotationId === refId || s.sourceKey === refId || s.filename === refId || s.id === refId)
        && (d.args.revision == null || Number(s.revision ?? s.sourceRevision) === Number(d.args.revision)));
      if (!found) return failDraft(422, 'unverifiable_citation', `候选引用 ${refId} 无法在同库真实源中核验，草稿已保留`, { ref: refId });
    }
  }
  return null;
}

export async function applyEdit(articleOrParams, targetTextArg, replacementTextArg, expectedRevisionArg, optsArg = {}) {
  const isObj = articleOrParams && typeof articleOrParams === 'object' && !('blocks' in articleOrParams) && (targetTextArg === undefined);
  const articleObj = isObj ? articleOrParams.article : articleOrParams;
  const content = typeof articleObj === 'string' ? articleObj : String(isObj ? (articleOrParams.content ?? articleObj?.content ?? '') : (articleObj?.content ?? ''));
  const targetText = isObj ? String(articleOrParams.targetText ?? '') : String(targetTextArg ?? '');
  const replacementText = isObj ? String(articleOrParams.replacementText ?? '') : String(replacementTextArg ?? '');
  const expectedRevision = isObj ? articleOrParams.expectedRevision : expectedRevisionArg;
  const opts = isObj ? articleOrParams : optsArg;
  const currentRevision = opts.currentRevision ?? articleObj?.revision ?? expectedRevision;
  const docId = opts.docId ?? articleObj?.docId ?? null;
  const invalid = validateEditPreconditions({ content, targetText, replacementText, expectedRevision, currentRevision, opts });
  if (invalid) return invalid;
  const newContent = content.replace(targetText, () => replacementText);
  const parsedAfter = readArticle(newContent);
  if (opts.docsClient && typeof opts.docsClient.updateDocument === 'function' && docId) {
    try {
      const updated = await opts.docsClient.updateDocument({ id: docId, content: newContent, expected_revision: Number(expectedRevision ?? currentRevision) });
      return { ok: true, status: 200, docId, previousRevision: Number(expectedRevision ?? currentRevision), revision: Number(updated.revision ?? Number(currentRevision) + 1), content: newContent, parsed: parsedAfter, agentDirectivesExecuted: false };
    } catch (err) {
      if (err?.status === 409 || /revision|conflict/i.test(String(err?.code ?? err?.message ?? ''))) {
        return { ok: false, status: 409, code: 'revision_conflict', error: err instanceof Error ? err.message : String(err), expectedRevision: Number(expectedRevision ?? currentRevision), currentRevision: err?.currentRevision ?? null, draftPreserved: true, draft: replacementText, content };
      }
      throw namedError(err?.code ?? 'article_save_failed', err instanceof Error ? err.message : String(err), err?.status ?? 500);
    }
  }
  const prevRev = Number(currentRevision ?? expectedRevision ?? 1);
  return { ok: true, status: 200, docId, previousRevision: prevRev, revision: prevRev + 1, content: newContent, parsed: parsedAfter, agentDirectivesExecuted: false };
}
