/**
 * CAML corpus article workflow module (P12-W20: A1254).
 *
 * Adapted from: OpenContracts (MIT) —
 *   opencontractserver/llms/tools/core_tools/caml_article.py
 *   (_parse_directive_args :80, _split_blocks :90, _looks_like_prose :111,
 *    aread_corpus_caml_article :296, apropose_caml_citation_match :328,
 *    _apply_caml_article_edit :438).
 * License: MIT (see ./upstream/opencontracts/LICENSE.txt & SOURCE.md).
 *
 * Adaptations:
 * - Pure ESM, no Django/Celery/Guardian/VectorStore dependencies.
 * - Parses `{{@cite ...}}` (mode: sentence | paragraph | block) directives.
 * - Explicitly skips pseudo-directives inside fenced code blocks (``` / ~~~) and Markdown tables.
 * - NEVER executes `{{@agent ...}}` directives; records them as blocked in `ignoredDirectives`.
 * - `proposeCitation` verifies candidates against real same-wiki source versions / locators;
 *   fabricated or cross-wiki/missing references are marked `unverifiable` and excluded from `candidates`.
 * - `applyEdit` requires unique substring match (0 or >1 refused preserving draft), rejects no-op
 *   edits and stale `expectedRevision` (409 preserving draft), and persists through `docs` public API
 *   with `expected_revision` when `docsClient` is provided.
 */

const DIRECTIVE_ARG_RE = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s}]+))/g;
const DIRECTIVE_RE = /\{\{@([a-zA-Z_][\w-]*)(?:\s+([^}]*))?\}\}/g;
const VALID_CITE_MODES = new Set(['sentence', 'paragraph', 'block']);

function namedError(code, message, status = 400, extra = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  Object.assign(err, extra);
  return err;
}

/**
 * Port of `_parse_directive_args`: parse `key=value key2="quoted val"`.
 */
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
  // Support shorthand `{{@cite paragraph}}` or `{{@cite 第2段}}`
  if (!matched) {
    const first = trimmed.split(/\s+/)[0];
    if (VALID_CITE_MODES.has(first)) args.mode = first;
    else args.ref = trimmed;
  }
  return args;
}

function isTableBlock(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  return lines.every((l) => l.startsWith('|')) || (lines.length >= 2 && lines[0].includes('|') && /^\|?[\s:|-]+\|?$/.test(lines[1]));
}

function looksLikeProse(text, isFence, isTable) {
  if (isFence || isTable) return false;
  const stripped = String(text ?? '').trim();
  if (!stripped) return false;
  // Thematic breaks / setext underlines
  if (/^[-_=*\s]+$/.test(stripped)) return false;
  // Headings, blockquotes, tables, list markers, component markers
  if (/^(#{1,6}\s|>|\||```|~~~|\[component:|[-*+][ \t]|\d+\.\s)/.test(stripped)) return false;
  return true;
}

/**
 * Mask fenced code blocks so blank lines inside a fence stay grouped and directives
 * inside fences/tables are never parsed as live citations.
 */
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
    if (buf.trim()) {
      const text = buf;
      const isTable = !blockIsFence && isTableBlock(text);
      blocks.push({ charStart: bufStart, charEnd: endOffset, text, isFence: blockIsFence, isTable });
    }
    buf = '';
    blockIsFence = false;
  };

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i] ?? '';
    const nl = lines[i + 1] ?? '';
    const full = line + nl;
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);

    if (!inFence && fenceMatch) {
      flush(offset);
      inFence = true;
      fenceChar = fenceMatch[1][0];
      blockIsFence = true;
      bufStart = offset;
      buf = full;
    } else if (inFence) {
      buf += full;
      if (trimmed.startsWith(fenceChar.repeat(3))) {
        inFence = false;
        fenceChar = '';
        flush(offset + full.length);
      }
    } else if (trimmed === '') {
      flush(offset);
    } else {
      if (!buf) bufStart = offset;
      buf += full;
    }
    offset += full.length;
  }
  flush(offset);
  return blocks;
}

/**
 * Parse a CAML Markdown article (port of `aread_corpus_caml_article`).
 * Returns blocks, valid directives, ignored pseudo/agent directives, and candidate indices.
 */
export function readArticle(md) {
  const content = typeof md === 'string' ? md : String(md ?? '');
  const rawBlocks = splitBlocksWithFences(content);
  const directives = [];
  const ignoredDirectives = [];
  const blocks = [];

  rawBlocks.forEach((blk, blockIdx) => {
    const blockDirectives = [];
    const blockIgnored = [];
    DIRECTIVE_RE.lastIndex = 0;
    let m;
    while ((m = DIRECTIVE_RE.exec(blk.text)) !== null) {
      const name = m[1].toLowerCase();
      const rawArgs = m[2] ?? '';
      const args = parseDirectiveArgs(rawArgs);
      const entry = {
        raw: m[0],
        name,
        args,
        mode: VALID_CITE_MODES.has(args.mode) ? args.mode : 'paragraph',
        blockIdx,
        offset: blk.charStart + m.index,
      };
      if (blk.isFence) {
        blockIgnored.push({ ...entry, reason: 'in_code_fence', executed: false });
        ignoredDirectives.push({ ...entry, reason: 'in_code_fence', executed: false });
      } else if (blk.isTable) {
        blockIgnored.push({ ...entry, reason: 'in_table', executed: false });
        ignoredDirectives.push({ ...entry, reason: 'in_table', executed: false });
      } else if (name === 'agent') {
        blockIgnored.push({ ...entry, reason: 'agent_directive_blocked', executed: false });
        ignoredDirectives.push({ ...entry, reason: 'agent_directive_blocked', executed: false });
      } else if (name === 'cite') {
        blockDirectives.push(entry);
        directives.push(entry);
      } else {
        blockIgnored.push({ ...entry, reason: 'unsupported_directive', executed: false });
        ignoredDirectives.push({ ...entry, reason: 'unsupported_directive', executed: false });
      }
    }

    const isProse = looksLikeProse(blk.text, blk.isFence, blk.isTable);
    const hasCite = blockDirectives.length > 0;
    blocks.push({
      blockIdx,
      charStart: blk.charStart,
      charEnd: blk.charEnd,
      text: blk.text,
      isFence: blk.isFence,
      isTable: blk.isTable,
      isProse,
      directives: blockDirectives,
      ignoredDirectives: blockIgnored,
      needs_citation_candidate: isProse && (blockDirectives.length === 0 || blockDirectives.some((d) => !d.args.source && !d.args.id && !d.args.annotationId)),
      hasCitation: hasCite,
    });
  });

  const candidate_block_indices = blocks
    .filter((b) => b.needs_citation_candidate)
    .map((b) => b.blockIdx);

  return {
    content,
    blocks,
    directives,
    ignoredDirectives,
    candidate_block_indices,
    citedCount: directives.filter((d) => Boolean(d.args.source || d.args.id || d.args.annotationId)).length,
    hasAgentDirective: ignoredDirectives.some((d) => d.reason === 'agent_directive_blocked'),
    agentDirectivesExecuted: false,
  };
}

/**
 * Propose and verify citation candidates against REAL same-wiki source versions & locators.
 * Missing, cross-wiki, or fabricated annotation/source IDs are marked `unverifiable`
 * and excluded from `candidates`.
 */
export async function proposeCitation(articleOrMd, sourcesInput = [], opts = {}) {
  const article = typeof articleOrMd === 'string' ? readArticle(articleOrMd) : (articleOrMd ?? readArticle(''));
  const targetWikiId = opts.wikiId ?? (Array.isArray(sourcesInput) ? null : sourcesInput?.wikiId) ?? null;
  const sourceList = Array.isArray(sourcesInput)
    ? sourcesInput
    : Array.isArray(sourcesInput?.items)
      ? sourcesInput.items
      : [];
  const readRaw = opts.readRaw ?? (!Array.isArray(sourcesInput) ? sourcesInput?.readRaw : null);

  const candidates = [];
  const unverifiable = [];
  const requestedRefs = Array.isArray(opts.requestedRefs) ? opts.requestedRefs : [];

  // 1) Verify explicit directive/requested source IDs first.
  const toCheck = [
    ...article.directives
      .filter((d) => d.args.source || d.args.id || d.args.annotationId || d.args.ref)
      .map((d) => ({
        blockIdx: d.blockIdx,
        ref: d.args.id || d.args.annotationId || d.args.source || d.args.ref,
        source: d.args.source || null,
        revision: d.args.revision != null ? Number(d.args.revision) : null,
        page: d.args.page != null ? Number(d.args.page) : null,
        locator: d.args.locator || d.args.ref || null,
        rawDirective: d.raw,
      })),
    ...requestedRefs.map((r) => (typeof r === 'string' ? { ref: r } : r)),
  ];

  const findRealSource = async (item) => {
    const match = sourceList.find((s) => {
      if (targetWikiId && s.wikiId && s.wikiId !== targetWikiId) return false;
      const revOk = item.revision == null || Number(s.revision ?? s.sourceRevision) === Number(item.revision);
      if (!revOk) return false;
      if (item.source && (s.sourceKey === item.source || s.filename === item.source)) return true;
      if (item.ref && (s.annotationId === item.ref || s.sourceKey === item.ref || s.filename === item.ref || s.id === item.ref)) return true;
      return false;
    });
    if (!match) return null;
    let verifiedText = String(match.text ?? match.content ?? '');
    if (typeof readRaw === 'function' && match.filename) {
      const raw = await readRaw({ wikiId: targetWikiId ?? match.wikiId, filename: match.filename, revision: match.revision ?? match.sourceRevision });
      if (!raw || raw.missing) return null;
      verifiedText = String(raw.content ?? raw.text ?? verifiedText);
    }
    return { ...match, verifiedText };
  };

  for (const item of toCheck) {
    const real = await findRealSource(item);
    if (!real) {
      unverifiable.push({
        blockIdx: item.blockIdx ?? null,
        ref: item.ref ?? item.source ?? null,
        status: 'unverifiable',
        verifiable: false,
        label: '未核',
        reason: 'source_not_found_in_wiki',
      });
      continue;
    }
    const rev = real.revision ?? real.sourceRevision ?? 1;
    const locator = item.locator ?? real.locator ?? (real.page ? `p.${real.page}` : `rev:${rev}#${real.filename || real.sourceKey}`);
    candidates.push({
      blockIdx: item.blockIdx ?? null,
      sourceKey: real.sourceKey ?? real.id ?? real.filename,
      sourceRevision: Number(rev),
      wikiId: real.wikiId ?? targetWikiId ?? null,
      filename: real.filename ?? '',
      annotationId: real.annotationId ?? null,
      page: real.page ?? item.page ?? null,
      locator,
      snippet: real.verifiedText.slice(0, 240),
      status: 'verified_source',
      verifiable: true,
      reviewStatus: 'pending_lawyer_review',
      directive: `{{@cite mode=paragraph source="${real.sourceKey ?? real.filename}" revision=${rev} locator="${locator}"}}`,
    });
  }

  // 2) For prose blocks needing citations without an explicit valid source ref, score against real sources.
  for (const blockIdx of article.candidate_block_indices) {
    const blk = article.blocks.find((b) => b.blockIdx === blockIdx);
    if (!blk) continue;
    if (candidates.some((c) => c.blockIdx === blockIdx) || unverifiable.some((u) => u.blockIdx === blockIdx)) continue;
    const query = String(opts.queryText ?? blk.text).trim();
    const matched = sourceList.filter((s) => {
      if (targetWikiId && s.wikiId && s.wikiId !== targetWikiId) return false;
      const body = String(s.text ?? s.content ?? s.title ?? s.filename ?? '');
      if (!body) return false;
      return body.includes(query.slice(0, 8)) || query.includes(body.slice(0, 8));
    });
    if (matched.length === 0) {
      unverifiable.push({
        blockIdx,
        ref: null,
        status: 'unverifiable',
        verifiable: false,
        label: '未核',
        reason: 'no_matching_source_in_wiki',
      });
    } else {
      for (const real of matched.slice(0, Number(opts.limit ?? 5))) {
        const rev = real.revision ?? real.sourceRevision ?? 1;
        const locator = real.locator ?? (real.page ? `p.${real.page}` : `rev:${rev}#${real.filename || real.sourceKey}`);
        candidates.push({
          blockIdx,
          sourceKey: real.sourceKey ?? real.id ?? real.filename,
          sourceRevision: Number(rev),
          wikiId: real.wikiId ?? targetWikiId ?? null,
          filename: real.filename ?? '',
          annotationId: real.annotationId ?? null,
          page: real.page ?? null,
          locator,
          snippet: String(real.text ?? real.content ?? '').slice(0, 240),
          status: 'verified_source',
          verifiable: true,
          reviewStatus: 'pending_lawyer_review',
          directive: `{{@cite mode=paragraph source="${real.sourceKey ?? real.filename}" revision=${rev} locator="${locator}"}}`,
        });
      }
    }
  }

  return { candidates, unverifiable };
}

function countOccurrences(haystack, needle) {
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

/**
 * Apply a single unique substring edit with optimistic revision CAS (port of `_apply_caml_article_edit`).
 * Supports either:
 *   `applyEdit(articleOrContent, targetText, replacementText, expectedRevision, opts?)`
 * or:
 *   `applyEdit({ article, content, currentRevision, targetText, replacementText, expectedRevision, ... })`
 */
export async function applyEdit(articleOrParams, targetTextArg, replacementTextArg, expectedRevisionArg, optsArg = {}) {
  const isObj = articleOrParams && typeof articleOrParams === 'object' && !('blocks' in articleOrParams) && (targetTextArg === undefined);
  const articleObj = isObj ? articleOrParams.article : articleOrParams;
  const content = typeof articleObj === 'string'
    ? articleObj
    : String(isObj ? (articleOrParams.content ?? articleObj?.content ?? '') : (articleObj?.content ?? ''));
  const targetText = isObj ? String(articleOrParams.targetText ?? '') : String(targetTextArg ?? '');
  const replacementText = isObj ? String(articleOrParams.replacementText ?? '') : String(replacementTextArg ?? '');
  const expectedRevision = isObj ? articleOrParams.expectedRevision : expectedRevisionArg;
  const opts = isObj ? articleOrParams : optsArg;
  const currentRevision = opts.currentRevision ?? articleObj?.revision ?? expectedRevision;
  const docId = opts.docId ?? articleObj?.docId ?? null;

  if (!targetText) {
    return {
      ok: false,
      status: 400,
      code: 'target_text_required',
      error: 'target_text 不能为空',
      draftPreserved: true,
      draft: replacementText,
      content,
      currentRevision,
    };
  }
  if (targetText === replacementText) {
    return {
      ok: false,
      status: 400,
      code: 'edit_no_change',
      error: '目标文本与替换文本相同，无改动可应用',
      draftPreserved: true,
      draft: replacementText,
      content,
      currentRevision,
    };
  }
  if (expectedRevision !== undefined && currentRevision !== undefined && Number(expectedRevision) !== Number(currentRevision)) {
    return {
      ok: false,
      status: 409,
      code: 'revision_conflict',
      error: `文档版本已变化（期望 ${expectedRevision}，当前 ${currentRevision}），草稿已保留`,
      expectedRevision: Number(expectedRevision),
      currentRevision: Number(currentRevision),
      draftPreserved: true,
      draft: replacementText,
      content,
    };
  }

  const occurrences = countOccurrences(content, targetText);
  if (occurrences === 0) {
    return {
      ok: false,
      status: 400,
      code: 'target_not_found',
      error: '目标子串在文章中未找到，请重新读取文章',
      occurrences: 0,
      draftPreserved: true,
      draft: replacementText,
      content,
      currentRevision,
    };
  }
  if (occurrences > 1) {
    return {
      ok: false,
      status: 409,
      code: 'target_ambiguous',
      error: `目标子串命中 ${occurrences} 处，请提供更长的唯一子串`,
      occurrences,
      draftPreserved: true,
      draft: replacementText,
      content,
      currentRevision,
    };
  }

  // Optional check: verify any newly introduced {{@cite ...}} references against supplied real sources.
  if (Array.isArray(opts.sources)) {
    const repParsed = readArticle(replacementText);
    for (const d of repParsed.directives) {
      const refId = d.args.id || d.args.annotationId || d.args.source;
      if (!refId) continue;
      const found = opts.sources.some((s) =>
        (!opts.wikiId || !s.wikiId || s.wikiId === opts.wikiId)
        && (s.annotationId === refId || s.sourceKey === refId || s.filename === refId || s.id === refId)
        && (d.args.revision == null || Number(s.revision ?? s.sourceRevision) === Number(d.args.revision))
      );
      if (!found) {
        return {
          ok: false,
          status: 422,
          code: 'unverifiable_citation',
          error: `候选引用 ${refId} 无法在同库真实源中核验，草稿已保留`,
          ref: refId,
          draftPreserved: true,
          draft: replacementText,
          content,
          currentRevision,
        };
      }
    }
  }

  const newContent = content.replace(targetText, () => replacementText);
  const parsedAfter = readArticle(newContent);

  // If wired to docs public API, persist atomically with expected_revision CAS.
  if (opts.docsClient && typeof opts.docsClient.updateDocument === 'function' && docId) {
    try {
      const updated = await opts.docsClient.updateDocument({
        id: docId,
        content: newContent,
        expected_revision: Number(expectedRevision ?? currentRevision),
      });
      return {
        ok: true,
        status: 200,
        docId,
        previousRevision: Number(expectedRevision ?? currentRevision),
        revision: Number(updated.revision ?? Number(currentRevision) + 1),
        content: newContent,
        parsed: parsedAfter,
        agentDirectivesExecuted: false,
      };
    } catch (err) {
      if (err?.status === 409 || /revision|conflict/i.test(String(err?.code ?? err?.message ?? ''))) {
        return {
          ok: false,
          status: 409,
          code: 'revision_conflict',
          error: err instanceof Error ? err.message : String(err),
          expectedRevision: Number(expectedRevision ?? currentRevision),
          currentRevision: err?.currentRevision ?? null,
          draftPreserved: true,
          draft: replacementText,
          content,
        };
      }
      throw namedError(err?.code ?? 'article_save_failed', err instanceof Error ? err.message : String(err), err?.status ?? 500);
    }
  }

  const prevRev = Number(currentRevision ?? expectedRevision ?? 1);
  return {
    ok: true,
    status: 200,
    docId,
    previousRevision: prevRev,
    revision: prevRev + 1,
    content: newContent,
    parsed: parsedAfter,
    agentDirectivesExecuted: false,
  };
}
