/**
 * D3 技能注入 (ROADMAP B4) - trigger matching, activation and per-turn skill
 * instruction injection over the SAME SkillCatalog the D2 HTTP face and the
 * juscite-gui MCP skill quartet serve.
 *
 * Semantics ported (logic rewritten; no reference file copied) from the
 * original runtime juscite-Kun版 dist/skills/skill-runtime.js (read
 * 2026-11-16; resolveTurn / matchSkills / buildInjection / blockedToolsFor):
 *  - ROADMAP DoD pins: activeLimit = 3, instructionBudgetBytes = 24_000;
 *  - trigger classes (activation semantics, NOT search semantics): explicit
 *    mention ($id/@id//skill:id/$name/@name) > command prefix > promptPattern
 *    regex > fileType mentioned in the prompt; every score adds the manifest
 *    `priority` (ROADMAP B4: "priority 排序");
 *  - native skills activate only via explicit triggers (no 泛关键词 injection);
 *    supplemental (user-installed) skills never auto-activate - explicit
 *    naming is the only door (original autoActivateUserSkills=false default;
 *    the keyword branch behind that flag is not carried over - the flag is
 *    not part of this runtime's config face);
 *  - foreign-law-only skills stay dormant unless the prompt names foreign law
 *    or the skill is explicitly named (token 省略守卫, original FOREIGN_LAW
 *    gate);
 *  - over-budget skills are TRUNCATED IN PRIORITY ORDER and the truncation is
 *    ANNOTATED in the injection block (work order D3 ②: 超预算按优先级截断并
 *    标注) - the annotation names the skipped ids so the model can pull one
 *    explicitly via load_skill (work order D3 ④ coordination);
 *  - injection instructions are the catalog's instructionsOf() texts - byte
 *    for byte what load_skill hands the model for the same skill (one source
 *    of truth);
 *  - diagnostics: lastActivations + lastInjection
 *    {activeSkillIds, injectedBytes, budgetBytes, blockedToolNames} - the
 *    observability face the audit pins (.tmp-bughunt/audit/named-caliber-2.md
 *    §4 D2 ③-7: diagnostics.lastInjection 回显).
 *
 * Channel (kernel architecture translation): the original put
 * skillResolution.instructions into the model request's contextInstructions;
 * this runtime's conversation runs on the opencode kernel, so the injector is
 * consumed by OpenCodeDelegate (opts.skills), which appends the injection
 * block to the kernel prompt and emits pipeline_stage 'input_remembered' with
 * the resolution details (event-channel observability, probe-assertable).
 */
import { extname } from 'node:path';
import {
  FOREIGN_LAW_TERMS,
  explicitSkillMention,
  safePatternMatches,
  sharedSkillCatalog,
  skillsDisabledByConfig,
  type SkillCatalog,
  type SkillEntry,
} from './skill-catalog.js';

export const ACTIVE_SKILL_LIMIT = 3;
export const INSTRUCTION_BUDGET_BYTES = 24_000;

export interface SkillActivationRecord {
  skillId: string;
  reason: string;
  score: number;
}

export interface SkippedSkill {
  skillId: string;
  /** 'active-limit' = matched but beyond the top-3 cut; 'budget' = instruction
   * text would push the block past the 24KB budget. */
  reason: 'active-limit' | 'budget';
  score: number;
}

/** Original lastInjection shape (skill-runtime.js resolveTurn) - the audit's
 * named D3 observability fields. */
export interface SkillInjectionSummary {
  activeSkillIds: string[];
  injectedBytes: number;
  budgetBytes: number;
  blockedToolNames: string[];
}

export interface SkillResolution {
  activeSkillIds: string[];
  activations: SkillActivationRecord[];
  instructions: string[];
  /** The exact text appended to the kernel prompt (instructions joined +
   * truncation annotation). Present only when something was injected. */
  injectionText?: string;
  /** Union of the injected skills' allowedTools (original allowedToolNames). */
  allowedToolNames?: string[];
  /** Catalog-wide allowedTools the injection did NOT open (original
   * blockedToolsFor) - diagnostics only, never a kernel deny decision. */
  blockedToolNames: string[];
  injectedBytes: number;
  budgetBytes: number;
  skipped: SkippedSkill[];
}

/** The seam OpenCodeDelegate consumes (opts.skills). Kept structural so
 * probes can pass a stub without importing this module's class. */
export interface SkillResolver {
  /** Catalog discovery is async (deep FS scan) - resolve once before matching. */
  ready(): Promise<void>;
  resolveTurn(input: { prompt: string; filePaths?: string[] }): SkillResolution;
}

export const EMPTY_RESOLUTION: SkillResolution = {
  activeSkillIds: [],
  activations: [],
  instructions: [],
  blockedToolNames: [],
  injectedBytes: 0,
  budgetBytes: INSTRUCTION_BUDGET_BYTES,
  skipped: [],
};

interface Match {
  skill: SkillEntry;
  reason: string;
  score: number;
}

function isExplicit(reason: string): boolean {
  return reason.startsWith('explicit:');
}

function sourceRank(source: SkillEntry['source']): number {
  return source === 'native' ? 1 : 0;
}

/** Original compareSkillActivations: explicit first, native first, score desc,
 * id asc - priority rides inside every score class (1000/900/500/300/200 +
 * skill.priority). */
function compareMatches(a: Match, b: Match): number {
  const explicitDifference = Number(isExplicit(b.reason)) - Number(isExplicit(a.reason));
  if (explicitDifference !== 0) return explicitDifference;
  const sourceDifference = sourceRank(b.skill.source) - sourceRank(a.skill.source);
  return sourceDifference || b.score - a.score || a.skill.id.localeCompare(b.skill.id);
}

/** File types mentioned in the prompt / attachment paths (original
 * fileTypesFrom - the delegate carries no separate attachment channel, so the
 * prompt mention face is the one that can fire here). */
function fileTypesFrom(paths: string[], prompt: string): Set<string> {
  const out = new Set<string>();
  for (const filePath of paths) {
    const ext = extname(filePath);
    if (ext) out.add(normalizeFileType(ext));
  }
  for (const match of prompt.matchAll(/\.[a-z0-9]+/gi)) out.add(normalizeFileType(match[0] ?? ''));
  return out;
}

function normalizeFileType(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return trimmed.startsWith('.') ? trimmed : `.${trimmed}`;
}

function foreignLawRequested(prompt: string): boolean {
  return FOREIGN_LAW_TERMS.test(prompt) || /外国法|国际法|涉外|英美法|美国法|欧盟法|普通法/.test(prompt);
}

export class SkillInjector implements SkillResolver {
  private lastActivations: SkillActivationRecord[] = [];
  private lastInjection?: SkillInjectionSummary;
  private loaded?: Promise<void>;

  constructor(private catalog: SkillCatalog = sharedSkillCatalog()) {}

  async ready(): Promise<void> {
    if (skillsDisabledByConfig()) return;
    this.loaded ??= this.catalog.ensureLoaded();
    await this.loaded;
  }

  /** Original lastActivations/lastInjection observability (skill-runtime.js
   * diagnostics). Kept separate from the catalog diagnostics so the D2 list
   * face shape stays untouched. */
  diagnostics(): { lastActivations: SkillActivationRecord[]; lastInjection?: SkillInjectionSummary } {
    return {
      lastActivations: [...this.lastActivations],
      ...(this.lastInjection ? { lastInjection: { ...this.lastInjection } } : {}),
    };
  }

  resolveTurn(input: { prompt: string; filePaths?: string[] }): SkillResolution {
    if (skillsDisabledByConfig()) return { ...EMPTY_RESOLUTION };
    const matches = this.matchSkills(input.prompt, input.filePaths ?? []);
    // ② active limit 3: the top-3 by priority order inject; the rest are
    // recorded as truncated (annotated below, never silently dropped).
    const active = matches.slice(0, ACTIVE_SKILL_LIMIT);
    const truncated = matches.slice(ACTIVE_SKILL_LIMIT).map((m): SkippedSkill => ({ skillId: m.skill.id, reason: 'active-limit', score: m.score }));

    const instructions: string[] = [];
    const activeSkillIds: string[] = [];
    const allowed = new Set<string>();
    let injectedBytes = 0;
    for (const match of active) {
      const text = this.catalog.instructionsOf(match.skill, match.reason);
      const bytes = Buffer.byteLength(text, 'utf8');
      // ② injection budget 24KB: over-budget skills are cut in priority order
      // (the loop keeps the earlier = higher-priority ones) and annotated.
      if (injectedBytes + bytes > INSTRUCTION_BUDGET_BYTES) {
        truncated.push({ skillId: match.skill.id, reason: 'budget', score: match.score });
        continue;
      }
      activeSkillIds.push(match.skill.id);
      instructions.push(text);
      injectedBytes += bytes;
      for (const tool of match.skill.allowedTools) allowed.add(tool);
    }
    const allowedToolNames = allowed.size > 0 ? [...allowed].sort() : undefined;
    // original blockedToolsFor: catalog-wide skill allowedTools the injection
    // did not open - a diagnostics face, NOT a kernel deny decision
    const blockedToolNames = !allowedToolNames
      ? []
      : [...new Set(this.catalog.diagnostics().skills.flatMap((skill) => skill.allowedTools))]
          .filter((tool) => !allowed.has(tool))
          .sort();

    const injectionText = instructions.length > 0
      ? [...instructions, buildTruncationAnnotation(truncated)].filter(Boolean).join('\n\n')
      : undefined;

    this.lastActivations = active.map(({ skill, reason, score }) => ({ skillId: skill.id, reason, score }));
    this.lastInjection = {
      activeSkillIds,
      injectedBytes,
      budgetBytes: INSTRUCTION_BUDGET_BYTES,
      blockedToolNames,
    };
    return {
      activeSkillIds,
      activations: this.lastActivations,
      instructions,
      ...(injectionText ? { injectionText } : {}),
      ...(allowedToolNames ? { allowedToolNames } : {}),
      blockedToolNames,
      injectedBytes,
      budgetBytes: INSTRUCTION_BUDGET_BYTES,
      skipped: truncated,
    };
  }

  /** Original matchSkills (activation semantics - command is a PREFIX match
   * here, unlike search_skills' substring face). Keyword auto-activation of
   * the original is gated behind autoActivateUserSkills=true; the shipped
   * config face of this runtime has no such flag, so the faithful default is
   * SUPPLEMENTAL = EXPLICIT-ONLY (installed skills never抢占 the built-in
   * executors at turn start; 泛关键词注入防线 kept in its original closed
   * position) and the dead keyword branch is not carried over. */
  private matchSkills(prompt: string, filePaths: string[]): Match[] {
    if (!prompt) return [];
    const skills = this.catalog.diagnostics().skills;
    if (skills.length === 0) return [];
    const lowerPrompt = prompt.toLowerCase();
    const fileTypes = fileTypesFrom(filePaths, prompt);
    const matches: Match[] = [];
    const foreignRequested = foreignLawRequested(prompt);
    for (const skill of skills) {
      if (skill.foreignLawOnly && !foreignRequested) {
        if (!explicitSkillMention(skill, prompt)) continue;
      }
      const explicit = explicitSkillMention(skill, prompt);
      if (explicit) {
        matches.push({ skill, reason: explicit, score: 1_000 + skill.priority });
        continue;
      }
      if (skill.source === 'supplemental') continue;
      if (prompt.includes('<inline_document_response>') && skill.id === 'legal-document-formatting') continue;
      const command = skill.triggers.commands.find((candidate) => lowerPrompt.startsWith(candidate.toLowerCase()));
      if (command) {
        matches.push({ skill, reason: `command:${command}`, score: 900 + skill.priority });
        continue;
      }
      const pattern = skill.triggers.promptPatterns.find((candidate) => safePatternMatches(candidate, prompt));
      if (pattern) {
        matches.push({ skill, reason: `pattern:${pattern}`, score: 500 + skill.priority });
        continue;
      }
      const fileType = skill.triggers.fileTypes.find((candidate) => fileTypes.has(normalizeFileType(candidate)));
      if (fileType) {
        matches.push({ skill, reason: `fileType:${fileType}`, score: 300 + skill.priority });
      }
    }
    return matches.sort(compareMatches);
  }
}

/** ② 截断标注: the annotation rides the injection block itself - the model
 * reads which matched skills were cut and why, and can pull one explicitly
 * via load_skill (④ coordination). Empty when nothing was truncated. */
function buildTruncationAnnotation(skipped: SkippedSkill[]): string {
  if (skipped.length === 0) return '';
  const limitPart = skipped.filter((s) => s.reason === 'active-limit').map((s) => s.skillId);
  const budgetPart = skipped.filter((s) => s.reason === 'budget').map((s) => s.skillId);
  const parts: string[] = [];
  if (limitPart.length > 0) parts.push(`active limit ${ACTIVE_SKILL_LIMIT}: ${limitPart.join(', ')}`);
  if (budgetPart.length > 0) parts.push(`instruction budget ${INSTRUCTION_BUDGET_BYTES} bytes: ${budgetPart.join(', ')}`);
  return `Skill injection truncated (matched skills not injected - ${parts.join('; ')}). Load one explicitly with load_skill if it is needed.`;
}

let sharedInjector: SkillInjector | undefined;

/** Same-source discipline as sharedSkillCatalog: one injector per process,
 * always over the shared catalog (D2 face + MCP quartet + D3 injection read
 * one discovery truth). */
export function sharedSkillInjector(): SkillInjector {
  return (sharedInjector ??= new SkillInjector());
}
