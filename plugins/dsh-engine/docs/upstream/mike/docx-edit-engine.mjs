import { createHash } from "node:crypto";
import {
  applyTrackedEdits,
  collapseDiff,
  createEditLocator,
  createParagraphLocator,
  readDocxParagraphTexts,
  resolveTrackedChange
} from "./docx-tracked-changes.mjs";
function logError(scope, err) {
  console.error(`[${scope}]`, err);
}
function safeError(error) {
  if (error instanceof TypeError) return { category: "type_error" };
  if (error instanceof SyntaxError) return { category: "invalid_response" };
  if (error instanceof Error) return { category: "operation_failed" };
  return { category: "unknown_failure" };
}
let corePromise = null;
function loadCore() {
  corePromise ??= Promise.all([
    import("@docx-editor.dev/core/automation"),
    import("@docx-editor.dev/core/store")
  ]).then(([automation, store]) => ({ automation, store }));
  corePromise.catch(() => {
    corePromise = null;
  });
  return corePromise;
}
class Refused extends Error {
  constructor(code, detail) {
    super(code);
    this.code = code;
    this.detail = detail;
  }
}
class Session {
  constructor(host, body, author) {
    this.host = host;
    this.body = body;
    this.author = author;
  }
  paragraphList = null;
  tracking = false;
  steps = [];
  static open(host, author) {
    const doc = Session.value(host.execute({ operations: [{ op: "getDocument" }] }));
    if (doc?.kind !== "handle") throw new Error("docx host answered no document");
    const body = Session.value(
      host.execute({ operations: [{ op: "getBody", document: doc.handle }] })
    );
    if (body?.kind !== "handle") throw new Error("docx host answered no body");
    return new Session(host, body.handle, author);
  }
  static value(response, index = 0) {
    const result = response.results[index];
    return result?.status === "ok" ? result.value : null;
  }
  /** Run one batch; a refusal is thrown as its code, never returned half-applied. */
  run(operations) {
    const response = this.host.execute({ operations });
    if (!response.ok) {
      const failed = response.results.find((result) => result.status === "error");
      const error = failed?.status === "error" ? failed.error : null;
      throw new Refused(
        error?.code ?? "transaction-refused",
        String(error?.detail ?? "")
      );
    }
    return response;
  }
  paragraphs() {
    if (!this.paragraphList) {
      const value = Session.value(this.run([{ op: "getParagraphs", body: this.body }]));
      this.paragraphList = value?.kind === "handles" ? [...value.handles] : [];
    }
    return this.paragraphList;
  }
  /** Structure changed: positions must be read again. */
  invalidateParagraphs() {
    this.paragraphList = null;
  }
  position(paragraph) {
    return this.paragraphs().findIndex((handle) => handle.ref === paragraph.ref);
  }
  modelText(paragraph) {
    const value = Session.value(
      this.run([{ op: "getText", target: paragraph, projection: "model" }])
    );
    return value?.kind === "text" ? value.text : "";
  }
  revisions(scope) {
    const listed = Session.value(
      this.run([
        "body" in scope ? { op: "getRevisions", body: scope.body } : { op: "getRevisions", scope }
      ])
    );
    const handles = listed?.kind === "handles" ? listed.handles : [];
    if (!handles.length) return [];
    const details = this.run(
      handles.flatMap((revision) => [
        { op: "getRevisionType", revision },
        { op: "getRevisionAuthor", revision },
        { op: "getRevisionRange", revision }
      ])
    );
    const out = [];
    handles.forEach((handle, index) => {
      const kind = Session.value(details, index * 3);
      const author = Session.value(details, index * 3 + 1);
      const range = Session.value(details, index * 3 + 2);
      if (kind?.kind !== "text" || range?.kind !== "span") return;
      out.push({
        handle,
        kind: kind.text,
        author: author?.kind === "text" ? author.text : "",
        span: range.span
      });
    });
    return out;
  }
  /**
   * The model ranges of a paragraph that are link text. One query a
   * character, because the engine answers a span's link only when a single
   * link covers all of it.
   */
  linkRanges(paragraph, length) {
    if (!length) return [];
    const response = this.host.execute({
      operations: Array.from({ length }, (_, offset) => ({
        op: "getHyperlink",
        span: { start: { paragraph, offset }, end: { paragraph, offset: offset + 1 } }
      }))
    });
    const ranges = [];
    response.results.forEach((result, offset) => {
      const value = result.status === "ok" ? result.value : null;
      if (value?.kind !== "text" || !value.text) return;
      const last = ranges[ranges.length - 1];
      if (last && last[1] === offset) last[1] = offset + 1;
      else ranges.push([offset, offset + 1]);
    });
    return ranges;
  }
  /** A batch that may be refused, answered as null instead of thrown. */
  attempt(operations) {
    const response = this.host.execute({ operations });
    return response.ok ? response : null;
  }
  /** What a paragraph looks like, as far as a new one can be made to match. */
  look(paragraph) {
    const read = this.run([
      { op: "getParagraphFormat", paragraph: { paragraph } },
      { op: "getFont", span: { paragraph } }
    ]);
    const format = Session.value(read, 0);
    const font = Session.value(read, 1);
    const list = Session.value(this.attempt([{ op: "getParagraphList", paragraph }]) ?? { results: [] });
    const listId = list?.kind === "handle" ? Session.value(this.attempt([{ op: "getListId", list: list.handle }]) ?? { results: [] }) : null;
    const level = Session.value(this.attempt([{ op: "getListLevel", paragraph }]) ?? { results: [] });
    return {
      format: format?.kind === "paragraphFormat" ? format.format : null,
      font: font?.kind === "font" ? font.font : null,
      listId: listId?.kind === "number" ? listId.value : null,
      level: level?.kind === "number" ? level.value : 0
    };
  }
  /** Paragraph and font writes are only revisions while tracking is on. */
  track() {
    if (this.tracking) return;
    this.run([{ op: "setChangeTrackingMode", mode: "TrackMineOnly", author: this.author }]);
    this.tracking = true;
  }
  untrack() {
    if (!this.tracking) return;
    this.run([{ op: "setChangeTrackingMode", mode: "Off" }]);
    this.tracking = false;
  }
  bodyText() {
    const value = Session.value(
      this.run([{ op: "getText", target: this.body, projection: "allMarkup" }])
    );
    return value?.kind === "text" ? value.text : "";
  }
}
const RESYNC_LENGTH = 8;
const RESYNC_WINDOW = 600;
function alignViewToModel(view, model, hidden) {
  const visible = [];
  for (let offset = 0; offset < model.length; offset++) {
    if (!hidden.some(([start, end]) => offset >= start && offset < end)) visible.push(offset);
  }
  const map = new Int32Array(view.length).fill(-1);
  const inStep = (i2, j2) => {
    const length = Math.min(RESYNC_LENGTH, view.length - i2, visible.length - j2);
    if (length <= 0) return i2 >= view.length;
    for (let k = 0; k < length; k++) {
      if (view[i2 + k] !== model[visible[j2 + k]]) return false;
    }
    return true;
  };
  let i = 0;
  let j = 0;
  while (i < view.length && j < visible.length) {
    if (view[i] === model[visible[j]]) {
      map[i++] = visible[j++];
      continue;
    }
    let skipView = 0;
    let skipModel = 0;
    search: for (let distance = 1; distance <= RESYNC_WINDOW; distance++) {
      for (let model2 = Math.min(distance, visible.length - j); model2 >= 0; model2--) {
        const ahead = distance - model2;
        if (i + ahead > view.length) break;
        if (inStep(i + ahead, j + model2)) {
          skipView = ahead;
          skipModel = model2;
          break search;
        }
      }
    }
    if (!skipView && !skipModel) break;
    i += skipView;
    j += skipModel;
  }
  return map;
}
function modelTarget(view, modelLength, map, start, end, inserted) {
  const after = (index) => {
    for (let k = index - 1; k >= 0; k--) if (map[k] >= 0) return map[k] + 1;
    return null;
  };
  const at = (index) => {
    for (let k = index; k < view.length; k++) if (map[k] >= 0) return map[k];
    return null;
  };
  if (start === end) {
    if (start > 0 && map[start - 1] < 0) return null;
    const offset = start > 0 ? map[start - 1] + 1 : at(0) ?? 0;
    return { start: offset, end: offset, text: inserted, viewStart: start, viewEnd: end };
  }
  let viewStart = start;
  while (viewStart > 0 && map[viewStart] < 0 && map[viewStart - 1] < 0) viewStart--;
  let viewEnd = end;
  while (viewEnd < view.length && map[viewEnd - 1] < 0 && map[viewEnd] < 0) viewEnd++;
  const modelStart = map[viewStart] >= 0 ? map[viewStart] : after(viewStart) ?? 0;
  const last = viewEnd - 1;
  const modelEnd = map[last] >= 0 ? map[last] + 1 : at(viewEnd) ?? modelLength;
  if (modelEnd <= modelStart) return null;
  return {
    start: modelStart,
    end: modelEnd,
    text: view.slice(viewStart, start) + inserted + view.slice(end, viewEnd),
    viewStart,
    viewEnd
  };
}
function inlineText(text) {
  return text.replace(/\r\n?|\n/g, "\v").replace(/[\u0000-\u0008\u000C\u000E-\u001F￾￿]/g, "");
}
function fontOf(font) {
  const out = {};
  const family = font?.family?.trim();
  if (family) out.family = family;
  if (typeof font?.size === "number" && font.size >= 1 && font.size <= 1638) out.size = font.size;
  if (typeof font?.bold === "boolean") out.bold = font.bold;
  if (typeof font?.italic === "boolean") out.italic = font.italic;
  if (typeof font?.underline === "boolean") out.underline = font.underline;
  return Object.keys(out).length ? out : null;
}
function fontWrite(font) {
  return {
    ...font.family ? { name: font.family } : {},
    ...font.size !== void 0 ? { size: font.size } : {},
    ...font.bold !== void 0 ? { bold: font.bold } : {},
    ...font.italic !== void 0 ? { italic: font.italic } : {},
    ...font.underline !== void 0 ? { underline: font.underline ? "Single" : "None" } : {}
  };
}
function plan(views, edits) {
  const locate = createEditLocator(views);
  const locateParagraph = createParagraphLocator(views);
  const planned = [];
  const errors = [];
  const fail = (index, reason) => errors.push({ index, reason });
  const paragraphOf = (index, anchor) => {
    if (!anchor.trim()) {
      fail(index, "anchor is required: quote text from the paragraph.");
      return null;
    }
    const located = locateParagraph(anchor);
    if (typeof located !== "number") {
      fail(
        index,
        located === "ambiguous" ? `More than one paragraph contains anchor="${anchor.slice(0, 80)}". Quote more of the paragraph so it is unique.` : `Could not find a paragraph containing anchor="${anchor.slice(0, 80)}". Re-read the document and copy the paragraph's text verbatim.`
      );
      return null;
    }
    return located;
  };
  edits.forEach((edit, index) => {
    if (edit.type === "insert_paragraph") {
      if (!edit.text.trim()) return fail(index, "text is required for a new paragraph.");
      const para = paragraphOf(index, edit.anchor);
      if (para === null) return;
      let like = null;
      if (edit.format_like?.trim()) {
        const located2 = locateParagraph(edit.format_like);
        if (typeof located2 !== "number") {
          return fail(
            index,
            located2 === "ambiguous" ? `More than one paragraph contains format_like="${edit.format_like.slice(0, 80)}". Quote more of the paragraph so it is unique.` : `Could not find a paragraph containing format_like="${edit.format_like.slice(0, 80)}". Copy the paragraph's text verbatim, or leave format_like out to copy the anchor's formatting.`
          );
        }
        if (located2 !== para) like = located2;
      }
      planned.push({ index, op: "insert_paragraph", para, like, edit });
      return;
    }
    if (edit.type === "delete_paragraph") {
      const para = paragraphOf(index, edit.anchor);
      if (para !== null) planned.push({ index, op: "delete_paragraph", para, edit });
      return;
    }
    if (edit.type === "format") {
      const font = fontOf(edit.font);
      if (!font) return fail(index, "Give at least one of font_family, font_size, bold, italic, underline.");
      if (!edit.find) return fail(index, "find is required: quote the text to format.");
      const located2 = locate(edit.find, edit.context_before ?? "", edit.context_after ?? "");
      if ("error" in located2) return fail(index, located2.error);
      planned.push({
        index,
        op: "format",
        para: located2.paraIdx,
        start: located2.start,
        end: located2.end,
        font,
        edit
      });
      return;
    }
    const find = edit.find ?? "";
    const replace = edit.replace ?? "";
    if (!find && !replace) return fail(index, "Empty edit.");
    if (!find && !edit.context_before && !edit.context_after) {
      return fail(index, "Pure insertion requires context_before or context_after.");
    }
    const located = locate(find, edit.context_before ?? "", edit.context_after ?? "");
    if ("error" in located) return fail(index, located.error);
    const original = views[located.paraIdx].slice(located.start, located.end);
    const { deleted: deleted2, inserted, leadingEq } = collapseDiff(original, replace);
    if (!deleted2 && !inserted) return fail(index, "The replacement is the same as the existing text.");
    const start = located.start + leadingEq;
    planned.push({
      index,
      op: "replace",
      para: located.paraIdx,
      start,
      end: start + deleted2.length,
      inserted,
      edit
    });
  });
  const kept = [];
  const deleted = new Set(
    planned.filter((item) => item.op === "delete_paragraph").map((item) => item.para)
  );
  const seenDeletes = /* @__PURE__ */ new Set();
  for (const item of planned) {
    if (item.op === "delete_paragraph") {
      if (seenDeletes.has(item.para)) {
        fail(item.index, "Another edit already deletes this paragraph.");
        continue;
      }
      seenDeletes.add(item.para);
      kept.push(item);
      continue;
    }
    if (item.op === "insert_paragraph") {
      kept.push(item);
      continue;
    }
    if (deleted.has(item.para)) {
      fail(item.index, "Another edit deletes this paragraph.");
      continue;
    }
    const clash = kept.some(
      (other) => (other.op === "replace" || other.op === "format") && other.para === item.para && item.start <= other.end && other.start <= item.end
    );
    if (clash) {
      fail(
        item.index,
        "Overlaps or touches a previous edit in the same paragraph. Combine them into one edit, or apply this one in a later call."
      );
      continue;
    }
    kept.push(item);
  }
  return { planned: kept, errors };
}
const UNWRITABLE = "The text contains characters that cannot be written into the document.";
function refusal(error) {
  if (!(error instanceof Refused)) throw error;
  if (error.code === "unsupported-revision") {
    return "This change touches a pending tracked change, in this paragraph or the one beside it (possibly one made earlier in this call). It cannot be made until the user accepts or rejects that change; tell them so rather than retrying.";
  }
  if (error.code === "unsupported-content") return UNWRITABLE;
  if (error.detail.includes("protected")) {
    return "This part of the document is protected and cannot be edited.";
  }
  return `The document could not take this edit (${error.code}).`;
}
function refsOf(revisions) {
  return new Set(revisions.map((revision) => revision.handle.ref));
}
function hiddenRanges(session, paragraph, revisions, view, model) {
  if (view === model) return [];
  return [
    ...revisions.filter((revision) => revision.kind === "Delete").map((revision) => [
      revision.span.start.paragraph.ref === paragraph.ref ? revision.span.start.offset : 0,
      revision.span.end.paragraph.ref === paragraph.ref ? revision.span.end.offset : model.length
    ]),
    ...session.linkRanges(paragraph, model.length)
  ];
}
function applyText(session, paragraph, views, item) {
  if (item.inserted && !inlineText(item.inserted)) return UNWRITABLE;
  const model = session.modelText(paragraph);
  const before = session.revisions({ paragraph });
  const view = views[item.para];
  const map = alignViewToModel(view, model, hiddenRanges(session, paragraph, before, view, model));
  const target = modelTarget(view, model.length, map, item.start, item.end, item.inserted);
  if (!target) return "This text sits inside a field or other content that cannot be edited here.";
  const text = inlineText(target.text);
  const span = {
    start: { paragraph, offset: target.start },
    end: { paragraph, offset: target.end }
  };
  const operation = target.end > target.start ? text ? { op: "proposeReplacement", span, text, author: session.author } : { op: "proposeDeletion", span, author: session.author } : { op: "proposeInsertion", span, text, where: "Before", author: session.author };
  if (target.end === target.start && !text) return "Empty edit.";
  const para = session.position(paragraph);
  try {
    session.run([operation]);
  } catch (error) {
    return refusal(error);
  }
  session.steps.push({ op: "text", para, start: target.start, end: target.end, text });
  const known = refsOf(before);
  const created = session.revisions({ paragraph }).filter((revision) => !known.has(revision.handle.ref));
  const deletedText = view.slice(target.viewStart, target.viewEnd);
  views[item.para] = view.slice(0, target.viewStart) + target.text + view.slice(target.viewEnd);
  return {
    planned: item,
    revisions: created.map((revision) => revision.handle),
    deletedText,
    insertedText: target.text
  };
}
function applyFormat(session, paragraph, views, item) {
  const model = session.modelText(paragraph);
  const before = session.revisions({ paragraph });
  const view = views[item.para];
  const map = alignViewToModel(view, model, hiddenRanges(session, paragraph, before, view, model));
  const target = modelTarget(view, model.length, map, item.start, item.end, "");
  if (!target || target.end <= target.start) {
    return "This text sits inside a field or other content that cannot be formatted here.";
  }
  const whole = item.start === 0 && item.end === view.length;
  const para = session.position(paragraph);
  try {
    session.track();
    session.run([
      {
        op: "setFont",
        span: whole ? { paragraph } : { start: { paragraph, offset: target.start }, end: { paragraph, offset: target.end } },
        font: fontWrite(item.font)
      }
    ]);
  } catch (error) {
    return refusal(error);
  }
  session.steps.push({ op: "format", para, start: target.start, end: target.end, whole, font: item.font });
  const known = refsOf(before);
  return {
    planned: item,
    revisions: session.revisions({ paragraph }).filter((revision) => !known.has(revision.handle.ref)).map((revision) => revision.handle),
    target: { paragraph, start: whole ? 0 : target.start, end: whole ? model.length : target.end },
    deletedText: "",
    insertedText: "",
    targetText: view.slice(item.start, item.end)
  };
}
function applyDeleteParagraph(session, paragraph, views, item) {
  const before = session.revisions({ paragraph });
  const para = session.position(paragraph);
  try {
    session.track();
    session.run([{ op: "deleteParagraph", paragraph }]);
    session.steps.push({ op: "delete_paragraph", para });
  } catch (error) {
    if (!(error instanceof Refused) || error.code !== "unsupported-capability") return refusal(error);
    const length = session.modelText(paragraph).length;
    if (!length) return "This paragraph is already empty and is the last in its section, so it cannot be removed.";
    try {
      session.run([
        {
          op: "proposeDeletion",
          span: { start: { paragraph, offset: 0 }, end: { paragraph, offset: length } },
          author: session.author
        }
      ]);
    } catch (inner) {
      return refusal(inner);
    }
    session.steps.push({ op: "text", para, start: 0, end: length, text: "" });
  }
  const known = refsOf(before);
  return {
    planned: item,
    revisions: session.revisions({ paragraph }).filter((revision) => !known.has(revision.handle.ref)).map((revision) => revision.handle),
    deletedText: views[item.para],
    insertedText: ""
  };
}
function applyDeleteRun(session, handles, views, run) {
  const first = handles[run[0].para];
  const lastIndex = run[run.length - 1].para;
  const last = handles[lastIndex];
  const next = handles[lastIndex + 1];
  const before = session.revisions({ paragraph: first });
  const para = session.position(first);
  const attempt = (end) => {
    const until = end === "start" ? next : last;
    if (!until) return false;
    try {
      session.track();
      session.run([{
        op: "replaceSpan",
        span: { start: { paragraph: first, at: "start" }, end: { paragraph: until, at: end } },
        text: ""
      }]);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return false;
    }
    session.steps.push({ op: "delete_span", para, endPara: session.position(until), end });
    return true;
  };
  if (!attempt("start") && !attempt("end")) return null;
  const known = refsOf(before);
  return {
    planned: run[0],
    revisions: session.revisions({ paragraph: first }).filter((revision) => !known.has(revision.handle.ref)).map((revision) => revision.handle),
    deletedText: run.map((item) => views[item.para]).join("\n"),
    insertedText: ""
  };
}
const ALIGNMENTS = ["Left", "Centered", "Right", "Justified"];
const DISTANCES = [
  "firstLineIndent",
  "leftIndent",
  "rightIndent",
  "lineSpacing",
  "spaceBefore",
  "spaceAfter"
];
function restyle(session, created, like) {
  const want = session.look(like);
  const have = session.look(created);
  const para = session.position(created);
  const attempt = (operation, step) => {
    try {
      session.track();
      session.run([operation]);
      session.steps.push(step);
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
    }
  };
  const format = {};
  if (want.format?.style && want.format.style !== have.format?.style) format.style = want.format.style;
  const alignment = ALIGNMENTS.find((value) => value === want.format?.alignment);
  if (alignment && alignment !== have.format?.alignment) format.alignment = alignment;
  for (const key of DISTANCES) {
    const value = want.format?.[key];
    if (typeof value === "number" && value !== have.format?.[key]) format[key] = value;
  }
  if (Object.keys(format).length) {
    attempt(
      { op: "setParagraphFormat", paragraph: { paragraph: created }, format },
      { op: "paragraph_format", para, format }
    );
  }
  if (want.listId !== null) {
    if (have.listId !== want.listId || have.level !== want.level) {
      attempt(
        { op: "attachToList", paragraph: created, listId: want.listId, level: want.level },
        { op: "list", para, listId: want.listId, level: want.level }
      );
    }
  } else if (have.listId !== null) {
    attempt({ op: "detachFromList", paragraph: created }, { op: "list", para, listId: null, level: 0 });
  }
  const font = {};
  if (want.font?.name && want.font.name !== have.font?.name) font.family = want.font.name;
  if (typeof want.font?.size === "number" && want.font.size !== have.font?.size) font.size = want.font.size;
  if (!!want.font?.bold !== !!have.font?.bold) font.bold = !!want.font?.bold;
  if (!!want.font?.italic !== !!have.font?.italic) font.italic = !!want.font?.italic;
  const underlined = (value) => !!value && value !== "None";
  if (underlined(want.font?.underline) !== underlined(have.font?.underline)) {
    font.underline = underlined(want.font?.underline);
  }
  if (Object.keys(font).length) {
    const end = session.modelText(created).length;
    attempt(
      { op: "setFont", span: { paragraph: created }, font: fontWrite(font) },
      { op: "format", para, start: 0, end, whole: true, font }
    );
  }
}
function applyInsertParagraph(session, item, beside, where, like) {
  const text = inlineText(item.edit.text.trim());
  const before = session.revisions({ paragraph: beside });
  const para = session.position(beside);
  let created;
  try {
    session.track();
    const response = session.run([
      { op: "insertParagraph", anchor: { paragraph: beside }, where, text }
    ]);
    const value = response.results[0].status === "ok" ? response.results[0].value : null;
    if (value?.kind !== "handle") return "The document could not take this paragraph.";
    created = value.handle;
  } catch (error) {
    return refusal(error);
  }
  session.invalidateParagraphs();
  session.steps.push({ op: "insert_paragraph", para, where, text });
  if (like) restyle(session, created, like);
  const known = refsOf(before);
  const revisions = /* @__PURE__ */ new Map();
  for (const paragraph of [beside, created]) {
    for (const revision of session.revisions({ paragraph })) {
      if (!known.has(revision.handle.ref)) revisions.set(revision.handle.ref, revision.handle);
    }
  }
  return {
    planned: item,
    revisions: [...revisions.values()],
    // Formatting written onto the new paragraph belongs to this change.
    ...like ? { target: { paragraph: created, start: 0, end: session.modelText(created).length } } : {},
    created,
    deletedText: "",
    insertedText: item.edit.text.trim()
  };
}
function placeInserts(inserts, count, containers) {
  const sameContainer = (a, b) => a >= 0 && b < count && (!containers || containers[a] === containers[b]);
  const gaps = /* @__PURE__ */ new Map();
  for (const item of inserts) {
    const after = item.edit.position === "after";
    const previous = after ? item.para : sameContainer(item.para - 1, item.para) ? item.para - 1 : null;
    const next = after ? sameContainer(item.para, item.para + 1) ? item.para + 1 : null : item.para;
    const key = `${previous}|${next}`;
    const gap = gaps.get(key) ?? { previous, next, items: [] };
    gap.items.push(item);
    gaps.set(key, gap);
  }
  const out = [];
  for (const { previous, next, items } of gaps.values()) {
    if (!items.some((item) => item.like !== null) || !containers) {
      const plain = (item) => ({
        item,
        beside: item.para,
        where: item.edit.position,
        like: item.like
      });
      out.push(
        ...items.filter((item) => item.edit.position === "before").map(plain),
        ...items.filter((item) => item.edit.position === "after").reverse().map(plain)
      );
      continue;
    }
    const beside = next ?? previous;
    const where = next !== null ? "before" : "after";
    const ordered = next !== null ? items : [...items].reverse();
    for (const item of ordered) {
      const look = item.like ?? item.para;
      out.push({ item, beside, where, like: look === beside ? null : look });
    }
  }
  return out;
}
const notAfter = (a, b) => a[0] < b[0] || a[0] === b[0] && a[1] <= b[1];
function reviewItems(store, bytes) {
  const opened = store.openHeadlessDocument(bytes);
  if (!opened.ok) return null;
  const part = opened.view.part();
  const root = store.bodyStoryRoot(part);
  const order = /* @__PURE__ */ new Map();
  if (root) store.storyParagraphs(root).forEach((node, index) => order.set(node.id, index));
  const items = store.revisionItemsOf(part).map((item) => ({
    item,
    ranges: item.ranges.flatMap((range) => {
      const start = order.get(range.start.paragraphId);
      const end = order.get(range.end.paragraphId);
      return start === void 0 || end === void 0 ? [] : [{ start: [start, range.start.offset], end: [end, range.end.offset] }];
    })
  }));
  return items;
}
function paragraphContainers(store, bytes, count) {
  const opened = store.openHeadlessDocument(bytes);
  if (!opened.ok) return null;
  const root = store.bodyStoryRoot(opened.view.part());
  if (!root) return null;
  const ids = store.storyParagraphs(root).map((node) => node.id);
  if (ids.length !== count) return null;
  return ids.map((id) => id.slice(0, id.lastIndexOf(".")));
}
function sideOf(item) {
  if (item.revisionKind === "insert") return "ins";
  if (item.revisionKind === "delete") return "del";
  if (item.revisionKind === "format") return "format";
  if (item.revisionKind === "paragraphMark") {
    return item.markDirection === "insert" ? "ins" : item.markDirection === "delete" ? "del" : null;
  }
  return null;
}
async function legacyApply(bytes, edits, author) {
  const substitutions = [];
  const errors = [];
  edits.forEach((edit, index) => {
    if (edit.type === void 0 || edit.type === "replace") substitutions.push({ index, edit });
    else {
      errors.push({
        index,
        reason: "This document only supports text substitutions (find/replace edits)."
      });
    }
  });
  const result = await applyTrackedEdits(
    bytes,
    substitutions.map(({ edit }) => edit),
    { author }
  );
  const failed = new Set(result.errors.map((error) => error.index));
  const applied = substitutions.filter((_, position) => !failed.has(position));
  return {
    bytes: result.bytes,
    changes: result.changes.map((change, position) => ({
      ...change,
      index: applied[position]?.index ?? position,
      op: "replace",
      wIds: [change.delId, change.insId].filter((id) => !!id)
    })),
    errors: [
      ...errors,
      ...result.errors.map((error) => ({ ...error, index: substitutions[error.index].index }))
    ].sort((a, b) => a.index - b.index),
    replay: null
  };
}
async function applyDocxEdits(bytes, edits, opts) {
  const author = opts?.author ?? "Mike";
  let core;
  let session;
  let views;
  try {
    core = await loadCore();
    const opened = core.automation.createServerAutomationHost(new Uint8Array(bytes));
    if (!opened.ok) return legacyApply(bytes, edits, opts?.author);
    session = Session.open(opened.host, author);
    views = await readDocxParagraphTexts(bytes);
    if (views.length !== session.paragraphs().length) {
      opened.host.dispose();
      return legacyApply(bytes, edits, opts?.author);
    }
  } catch (error) {
    logError("docx-edit-engine", safeError(error));
    return legacyApply(bytes, edits, opts?.author);
  }
  try {
    const startedAt = new Date(Date.now() - 1e3).toISOString();
    const { planned, errors } = plan(views, edits);
    const handles = [...session.paragraphs()];
    const done = [];
    const record = (item, outcome) => {
      if (typeof outcome === "string") errors.push({ index: item.index, reason: outcome });
      else done.push(outcome);
    };
    const inline = planned.filter((item) => item.op === "replace" || item.op === "format").sort((a, b) => a.para - b.para || b.start - a.start);
    for (const item of inline) {
      record(
        item,
        item.op === "replace" ? applyText(session, handles[item.para], views, item) : applyFormat(session, handles[item.para], views, item)
      );
    }
    const deletions = planned.filter((item) => item.op === "delete_paragraph").sort((a, b) => a.para - b.para);
    for (let from = 0; from < deletions.length; ) {
      let to = from + 1;
      while (to < deletions.length && deletions[to].para === deletions[to - 1].para + 1) to++;
      const run = deletions.slice(from, to);
      from = to;
      const merged = run.length > 1 ? applyDeleteRun(session, handles, views, run) : null;
      if (merged) done.push(merged);
      else for (const item of run) record(item, applyDeleteParagraph(session, handles[item.para], views, item));
    }
    const inserts = planned.filter(
      (item) => item.op === "insert_paragraph"
    );
    const containers = inserts.some((item) => item.like !== null) ? paragraphContainers(core.store, new Uint8Array(bytes), handles.length) : null;
    for (const { item, beside, where, like } of placeInserts(inserts, handles.length, containers)) {
      record(
        item,
        applyInsertParagraph(session, item, handles[beside], where, like === null ? null : handles[like])
      );
    }
    session.untrack();
    if (!done.length) {
      session.host.dispose();
      return { bytes, changes: [], errors: errors.sort((a, b) => a.index - b.index), replay: null };
    }
    session.invalidateParagraphs();
    const final = new Map(session.revisions({ body: session.body }).map((revision) => [revision.handle.ref, revision]));
    const textDigest = createHash("sha256").update(session.bodyText(), "utf8").digest("hex");
    const saved = session.host.save();
    if (!saved.ok) throw new Error("docx host could not save");
    const spansOf = (item) => [
      ...item.revisions.flatMap((handle) => {
        const revision = final.get(handle.ref);
        if (!revision) return [];
        return [{
          start: [session.position(revision.span.start.paragraph), revision.span.start.offset],
          end: [session.position(revision.span.end.paragraph), revision.span.end.offset]
        }];
      }),
      ...item.target && item.revisions.length ? [{
        start: [session.position(item.target.paragraph), item.target.start],
        end: [session.position(item.target.paragraph), item.target.end]
      }] : []
    ];
    const spans = new Map(done.map((item) => [item, spansOf(item)]));
    const placed = new Map(
      done.flatMap((item) => item.created ? [[item, session.position(item.created)]] : [])
    );
    session.host.dispose();
    const items = reviewItems(core.store, saved.bytes) ?? [];
    const idsOf = (group) => {
      const within = group.flatMap((item) => spans.get(item) ?? []);
      const ids = { ins: [], del: [], format: [] };
      for (const { item: review, ranges } of items) {
        const side = sideOf(review);
        if (!side || review.author !== author || !ranges.length) continue;
        if (review.date && review.date < startedAt) continue;
        const inside = ranges.every((range) => within.some((span) => notAfter(span.start, range.start) && notAfter(range.end, span.end)));
        if (!inside) continue;
        for (const address of review.addresses) {
          if (!ids[side].includes(address.id)) ids[side].push(address.id);
        }
      }
      return ids;
    };
    const all = (ids) => [.../* @__PURE__ */ new Set([...ids.del, ...ids.ins, ...ids.format])];
    const groups = done.filter((item) => !placed.has(item)).map((item) => [item]);
    const inserted = done.filter((item) => placed.has(item)).sort((a, b) => placed.get(a) - placed.get(b));
    for (let from = 0; from < inserted.length; ) {
      let to = from + 1;
      while (to < inserted.length && placed.get(inserted[to]) === placed.get(inserted[to - 1]) + 1) to++;
      const run = inserted.slice(from, to);
      from = to;
      const own = run.map((item) => all(idsOf([item])));
      const apart = own.every((ids, at) => ids.length > 0 && own.every((others, index) => index === at || !others.some((id) => ids.includes(id))));
      if (apart) groups.push(...run.map((item) => [item]));
      else groups.push(run);
    }
    const changes = groups.map((group) => {
      const [item] = group;
      const ids = idsOf(group);
      const edit = item.planned.edit;
      return {
        index: item.planned.index,
        id: `mike-${item.planned.index}-${Date.now()}`,
        op: item.planned.op,
        delId: ids.del[0],
        insId: ids.ins[0] ?? ids.format[0],
        wIds: all(ids),
        deletedText: item.deletedText,
        insertedText: group.length > 1 ? group.map((member) => member.insertedText).join("\n") : item.insertedText,
        contextBefore: "context_before" in edit ? edit.context_before ?? "" : "",
        contextAfter: "context_after" in edit ? edit.context_after ?? "" : "",
        reason: edit.reason,
        ...item.targetText !== void 0 ? { targetText: item.targetText } : {},
        ...item.planned.op === "format" ? { font: item.planned.font } : {}
      };
    });
    changes.sort((a, b) => a.index - b.index);
    return {
      bytes: Buffer.from(saved.bytes),
      changes,
      errors: errors.sort((a, b) => a.index - b.index),
      replay: { author, steps: session.steps, textDigest }
    };
  } catch (error) {
    try {
      session.host.dispose();
    } catch {
    }
    logError("docx-edit-engine", safeError(error));
    return legacyApply(bytes, edits, opts?.author);
  }
}
async function resolveDocxRevisions(bytes, wIds, mode) {
  const wanted = new Set(wIds.map(String));
  try {
    const core = await loadCore();
    const items = reviewItems(core.store, new Uint8Array(bytes));
    const opened = items && core.automation.createServerAutomationHost(new Uint8Array(bytes));
    if (!items || !opened || !opened.ok) return resolveTrackedChange(bytes, [...wanted], mode);
    const targets = items.filter(
      ({ item, ranges }) => ranges.length > 0 && item.addresses.some((address) => wanted.has(address.id))
    );
    if (!targets.length) {
      opened.host.dispose();
      return resolveTrackedChange(bytes, [...wanted], mode);
    }
    const session = Session.open(opened.host, "");
    const revisions = session.revisions({ body: session.body }).map((revision) => ({
      revision,
      start: [session.position(revision.span.start.paragraph), revision.span.start.offset],
      end: [session.position(revision.span.end.paragraph), revision.span.end.offset]
    }));
    let resolved = 0;
    for (const { item, ranges } of targets) {
      const matches = revisions.filter(
        ({ revision, start, end }) => revision.author === item.author && ranges.some((range) => notAfter(start, range.start) && notAfter(range.end, end))
      );
      for (const { revision } of matches) {
        try {
          session.run([
            { op: mode === "accept" ? "acceptRevision" : "rejectRevision", revision: revision.handle }
          ]);
          resolved++;
        } catch (error) {
          if (!(error instanceof Refused)) throw error;
        }
      }
    }
    if (!resolved) {
      opened.host.dispose();
      return resolveTrackedChange(bytes, [...wanted], mode);
    }
    const saved = opened.host.save();
    opened.host.dispose();
    if (!saved.ok) throw new Error("docx host could not save");
    return { bytes: Buffer.from(saved.bytes), found: true };
  } catch (error) {
    logError("docx-edit-engine", safeError(error));
    return resolveTrackedChange(bytes, [...wanted], mode);
  }
}
export {
  alignViewToModel,
  applyDocxEdits,
  resolveDocxRevisions
};
