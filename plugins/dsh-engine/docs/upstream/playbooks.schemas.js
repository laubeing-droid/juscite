// Playbook 内容/发现/审查结果的 schema 与编译校验入口（P04-W11 编译导入面）：
// 严格 schema（编译/审查用）与可编辑 schema（autosave 用）两套并存；五个入口函数
// parseModelJson / normalizeCompiledPlaybookOutput / validatePlaybookCompilationWithRetry /
// stableIds / validateImportedSources。来源登记见 plugins/dsh-engine/PROVENANCE.md
// 「docs 包 P04-W11」节。
import { z } from 'zod'

export const clauseSchema = z.object({
    text: z.string().trim().min(1).max(20000),
    usage: z
        .enum(["illustrative", "preferred", "verbatim", "accepted", "unacceptable"])
        .default("illustrative"),
    sourceRefs: z.array(z.string().trim().min(1).max(100)).max(30).default([]),
});
export const positionSchema = z.object({
    name: z.string().trim().min(1).max(200),
    criteria: z.string().trim().min(1).max(20000),
    sampleClauses: z.array(clauseSchema).max(30).default([]),
});
export const ruleSchema = z.object({
    id: z.string().trim().min(1).max(100).optional(),
    name: z.string().trim().min(1).max(300),
    concept: z.string().trim().min(1).max(20000),
    scope: z.enum(["clause", "agreement"]).default("clause"),
    required: z.boolean().default(false),
    guidance: z.string().trim().max(20000).default(""),
    standard: positionSchema.nullable().default(null),
    fallbacks: z.array(positionSchema).max(20).default([]),
    unacceptable: z.array(positionSchema).max(20).default([]),
    conditions: z.array(z.string().trim().min(1).max(2000)).max(30).default([]),
    actions: z
        .array(z.object({
        scenario: z.string().trim().max(2000).default(""),
        instruction: z.string().trim().min(1).max(5000),
    }))
        .max(20)
        .default([]),
    sourceRefs: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
});
export const topicSchema = z.object({
    id: z.string().trim().min(1).max(100).optional(),
    name: z.string().trim().min(1).max(300),
    rules: z.array(ruleSchema).max(200),
});
export const playbookContentShape = z.object({
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(2000).default(""),
    representedParty: z.string().trim().max(300).default(""),
    documentTypes: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    jurisdictions: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    rules: z.array(ruleSchema).max(200).default([]),
    topics: z.array(topicSchema).max(200).default([]),
});
export const playbookContentSchema = playbookContentShape.refine(
  (content) =>
    content.rules.length > 0 ||
    content.topics.some((topic) => topic.rules.length > 0),
  {
    message: "Add at least one rule before running a review.",
    path: ["rules"],
  },
);
// Autosave must accept an unfinished field or an empty topic. Compilation and
// review still use the strict schema above; structural limits apply to both.
export const editableClauseSchema = clauseSchema.extend({
    text: z.string().max(20000),
});
export const editablePositionSchema = positionSchema.extend({
    name: z.string().max(200),
    criteria: z.string().max(20000),
    sampleClauses: z.array(editableClauseSchema).max(30).default([]),
});
export const editableRuleSchema = ruleSchema.extend({
    name: z.string().max(300),
    concept: z.string().max(20000),
    guidance: z.string().max(20000).default(""),
    standard: editablePositionSchema.nullable().default(null),
    fallbacks: z.array(editablePositionSchema).max(20).default([]),
    unacceptable: z.array(editablePositionSchema).max(20).default([]),
});
export const editablePlaybookSchema = playbookContentShape.extend({
  name: z.string().max(200),
  description: z.string().max(2_000).default(""),
  representedParty: z.string().max(300).default(""),
  rules: z.array(editableRuleSchema).max(200).default([]),
  topics: z
    .array(
      topicSchema.extend({
        name: z.string().max(300),
        rules: z.array(editableRuleSchema).max(200),
      }),
    )
    .max(200)
    .default([]),
});
export const findingSchema = z.object({
    topicId: z.string().trim().max(100).nullable().default(null),
    ruleId: z.string().trim().max(100).nullable().default(null),
    ruleName: z.string().trim().min(1).max(300),
    status: z.enum([
        "not_applicable",
        "acceptable",
        "needs_review",
        "unacceptable",
        "missing_required",
        "outside_scope",
    ]),
    quote: z.string().trim().max(30000).default(""),
    location: z.string().trim().max(500).default(""),
    analysis: z.string().trim().min(1).max(20000),
    suggestedText: z.string().trim().max(30000).default(""),
    /** For missing_required: the end of the clause the new one follows. */
    insertAfter: z.string().trim().max(5000).default(""),
});
export const reviewSchema = z.object({
    summary: z.string().trim().min(1).max(10000),
    findings: z.array(findingSchema).max(1000),
});

// ---------------------------------------------------------------------------
// 以下并自 workflow-schema playbooks.operations.ts（同仓库、同许可），按施工单入口清单
// 随本 schema 模块一起去类型保留。PlaybookWordStructure 形状见
// playbooks.word.ts 的 extractPlaybookWordStructure 返回（本插件 playbooks.js
// 内自带同源编译的 extractPlaybookWordStructure）。
// ---------------------------------------------------------------------------

/**
 * A failure whose message is written for the user. The router forwards these
 * verbatim; every other error becomes a generic 500.
 */
export class PlaybookRequestError extends Error {
    constructor(message, status = 400, options) {
        super(message, options);
        this.name = "PlaybookRequestError";
        this.docsStatus = status;
    }
}

/**
 * The model's answer could not be used. The user sees the message, as with
 * any PlaybookRequestError, but unlike a refused request it is reported.
 */
export class PlaybookModelOutputError extends PlaybookRequestError {
    constructor(message, options) {
        super(message, 400, options);
        this.name = "PlaybookModelOutputError";
    }
}

export function parseModelJson(raw) {
    const cleaned = raw
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "");
    try {
        return JSON.parse(cleaned);
    } catch {
        const start = cleaned.indexOf("{");
        const end = cleaned.lastIndexOf("}");
        if (start >= 0 && end > start) {
            const slice = cleaned.slice(start, end + 1);
            try {
                return JSON.parse(slice);
            } catch {
                return JSON.parse(jsonrepair(slice));
            }
        }
        throw new PlaybookModelOutputError(
            "The model did not return structured JSON.",
        );
    }
}

// workflow-schema playbooks.operations.ts 以 CJS require 取 jsonrepair；本模块为 ESM，
// 同包同名依赖静态 import（docs/package.json 由 P04-W11 追加精确版本）。
import { jsonrepair } from "jsonrepair";

function conditionObjectText(value) {
  const entries = Object.entries(value).filter(
    ([, entry]) => entry !== null && entry !== undefined && entry !== "",
  );
  if (entries.length === 1 && typeof entries[0][1] === "string") {
    return entries[0][1].trim();
  }
  return entries
    .map(([key, entry]) => {
      const label = key
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replaceAll("_", " ")
        .replace(/^./, (character) => character.toUpperCase());
      const text =
        typeof entry === "string" ? entry.trim() : JSON.stringify(entry);
      return `${label}: ${text}`;
    })
    .join("; ");
}

export function normalizeCompiledPlaybookOutput(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const playbook = value;
  const normalizeRules = (rules) =>
    !Array.isArray(rules)
      ? rules
      : rules.map((rule) => {
          if (!rule || typeof rule !== "object" || Array.isArray(rule))
            return rule;
          const entry = rule;
          if (!Array.isArray(entry.conditions)) return rule;
          return {
            ...entry,
            conditions: entry.conditions.map((condition) =>
              condition &&
              typeof condition === "object" &&
              !Array.isArray(condition)
                ? conditionObjectText(condition)
                : condition,
            ),
          };
        });
  return {
    ...playbook,
    rules: normalizeRules(playbook.rules),
    topics: Array.isArray(playbook.topics)
      ? playbook.topics.map((topic) => {
          if (!topic || typeof topic !== "object" || Array.isArray(topic))
            return topic;
          const entry = topic;
          return { ...entry, rules: normalizeRules(entry.rules) };
        })
      : playbook.topics,
  };
}

function validateCompiledPlaybookOutput(raw, structure) {
  return validateImportedSources(
    stableIds(
      playbookContentSchema.parse(
        normalizeCompiledPlaybookOutput(parseModelJson(raw)),
      ),
    ),
    structure,
  );
}

function validationErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 2_000);
}

export async function validatePlaybookCompilationWithRetry(args) {
  try {
    return validateCompiledPlaybookOutput(args.raw, args.structure);
  } catch (firstError) {
    const repaired = await args.retry(validationErrorMessage(firstError));
    try {
      return validateCompiledPlaybookOutput(repaired, args.structure);
    } catch (retryError) {
      throw new PlaybookModelOutputError(
        `The selected model returned invalid structured output twice. ${validationErrorMessage(retryError)}`,
        { cause: retryError },
      );
    }
  }
}

export function stableIds(content) {
  // Preserve explicit IDs where possible, and keep generated IDs from
  // colliding with IDs on later rules. Duplicate model IDs otherwise merge
  // unrelated rules in normalizeFindings and in the editor's selection.
  const reserved = new Set([
    ...content.rules.map((rule) => rule.id),
    ...content.topics.flatMap((topic) => [topic.id, ...topic.rules.map((rule) => rule.id)]),
  ].filter((id) => !!id));
  const used = new Set();
  function uniqueId(id, fallback) {
    if (id && !used.has(id)) {
      used.add(id);
      return id;
    }
    let candidate = fallback;
    let suffix = 2;
    while (used.has(candidate) || reserved.has(candidate)) candidate = `${fallback}-${suffix++}`;
    used.add(candidate);
    return candidate;
  }
  return {
    ...content,
    rules: content.rules.map((rule, index) => ({
      ...rule,
      id: uniqueId(rule.id, `rule-${index + 1}`),
    })),
    topics: content.topics.map((topic, topicIndex) => ({
      ...topic,
      id: uniqueId(topic.id, `topic-${topicIndex + 1}`),
      rules: topic.rules.map((rule, ruleIndex) => ({
        ...rule,
        id: uniqueId(rule.id, `topic-${topicIndex + 1}-rule-${ruleIndex + 1}`),
      })),
    })),
  };
}

export function validateImportedSources(content, structure) {
  const available = new Set(structure.sources.map((source) => source.id));
  const filter = (refs) => [
    ...new Set(refs.filter((ref) => available.has(ref))),
  ];
  const validateRule = (rule) => {
    const standard = rule.standard
      ? {
          ...rule.standard,
          sampleClauses: rule.standard.sampleClauses.map((clause) => ({
            ...clause,
            sourceRefs: filter(clause.sourceRefs),
          })),
        }
      : null;
    const mapPositions = (positions) =>
      positions.map((position) => ({
        ...position,
        sampleClauses: position.sampleClauses.map((clause) => ({
          ...clause,
          sourceRefs: filter(clause.sourceRefs),
        })),
      }));
    const fallbacks = mapPositions(rule.fallbacks);
    const unacceptable = mapPositions(rule.unacceptable);
    const clauseRefs = [standard, ...fallbacks, ...unacceptable]
      .filter((position) => !!position)
      .flatMap((position) =>
        position.sampleClauses.flatMap((clause) => clause.sourceRefs),
      );
    const sourceRefs = filter([...rule.sourceRefs, ...clauseRefs]);
    if (!sourceRefs.length) {
      throw new PlaybookRequestError(
        `The model could not tie the imported rule “${rule.name}” to the source document.`,
      );
    }
    return { ...rule, standard, fallbacks, unacceptable, sourceRefs };
  };
  return {
    ...content,
    rules: content.rules.map(validateRule),
    topics: content.topics.map((topic) => ({
      ...topic,
      rules: topic.rules.map(validateRule),
    })),
  };
}
