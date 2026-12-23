---
name: handbook-updates
description: >
  Diff a proposed handbook change against the current version, flag ripple
  effects and state supplement impacts. Use when user says "update the
  handbook", "add this to the handbook", "handbook change", or has a policy
  ready for insertion.
user-invocable: false
---

> **P04-W13 Juscite 适配注记（A0331）**
> - 来源：`legal-work-methods`（commit `4a6c651889c9`，**Apache-2.0**）`employment-legal/skills/handbook-updates/SKILL.md`；本目录已保留仓库根 `LICENSE.txt`（Apache-2.0）。
> - **适配规则**：
>   1. **复用差异底稿不另写 diff 引擎**：原件比较直接复用 `P03-W02` 比较子集或律师已定位变更与 `A0330` 版本化政策原件，不在本方法内另建 diff 引擎。
>   2. **四查全量可定位**：按「变更 diff → 交叉引用（含旧版/新版串号引用检出）→ 地区补充影响 → 承诺检查」四类逐项列出，每项带可定位章节/段落锚，成套产物均对齐同一输入版本（revision）。
>   3. **减少承诺仅列法律待核、不阻止编辑**：减少既有福利或流程承诺时，单列生效日期、事前通知、民主程序/对价及既往期间适用性等法律待核风险（不自动认定可追溯生效），但**不阻止**律师继续编辑草稿。
>   4. **发布与员工确认分离**：清单勾选「准备好发布」及 `ack` 项仅作待办记录，**不等于**员工确认或民主公示程序已完成。

# Handbook Updates

## Matter context

**Matter context.** Check `## Matter workspaces` in the practice-level CLAUDE.md. If `Enabled` is `✗` (the default for in-house users), skip the rest of this paragraph — skills use practice-level context and the matter machinery is invisible. If enabled and there is no active matter, ask: "Which matter is this for? Run `/employment-legal:matter-workspace switch <slug>` or say `practice-level`." Load the active matter's `matter.md` for matter-specific context and overrides. Write outputs to the matter folder at `~/.claude/plugins/config/legal-work-methods/employment-legal/matters/<matter-slug>/`. Never read another matter's files unless `Cross-matter context` is `on`.

---

## Purpose

Handbook changes have ripple effects. Change the PTO policy and you've affected the final pay calculation, the leave policy cross-reference, and three state supplements. This skill finds the ripples before they become inconsistencies.

## Load context

`~/.claude/plugins/config/legal-work-methods/employment-legal/CLAUDE.md` → handbook location, state supplements list, update cadence.

## Workflow

### Step 1: Get the change

- What section is changing?
- What's the new language?
- Why? (Legal requirement, policy decision, cleanup)

### Step 2: Diff against current

Read the current handbook section. Show the diff:

```diff
- [old language]
+ [new language]
```

### Step 3: Find cross-references

Search the handbook for references to the changed section:

- Other policies that cite this one ("see the PTO policy for accrual rates")
- Defined terms that this section uses or defines
- State supplements that modify this section

Each cross-reference: does it still make sense after the change? Flag any that break.

### Step 4: State supplement impact

For each state supplement in `~/.claude/plugins/config/legal-work-methods/employment-legal/CLAUDE.md`:

- Does this supplement modify the section being changed?
- Does the change make the supplement obsolete, wrong, or incomplete?
- Does the change create a need for a *new* supplement in a state that didn't need one before?

### Step 5: Promise check

Is the change reducing something the old version promised?

If yes: that's a risk. Some states treat handbook policies as contractual. Reducing a benefit may need more than just updating the document — advance notice, consideration, or in some cases it can't be done retroactively.

Flag this. Don't block it — but flag it.

## Output

```markdown
## Handbook Update: [Section name]

### Change

[diff]

### Cross-reference impact

| Section | References changed section | Still accurate? | Fix needed |
|---|---|---|---|
| [name] | [how] | ✅/⚠️ | [what] |

### State supplement impact

| State | Current supplement | After change | Action |
|---|---|---|---|
| [state] | [what it says] | [still valid / obsolete / needs update] | [none / update / new supplement needed] |

### Promise check

[If reducing a benefit: flag + jurisdictional risk note]

### Ready to publish

- [ ] Cross-references updated
- [ ] State supplements updated
- [ ] [If benefit reduction: notice/consideration addressed]
- [ ] Version number and date updated
- [ ] Acknowledgment process (if required)
```

## What this skill does not do

- Approve handbook changes. HR/legal leadership does.
- Communicate changes to employees.
- Track acknowledgments.
