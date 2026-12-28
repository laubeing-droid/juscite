import type { TFunction } from 'i18next'
import {
  Archive, GitFork, ListTodo, MessageCircleMore, Minimize2, RotateCcw, Sparkles, Target
} from 'lucide-react'
import {
  COMPACT_COMMAND_ALIASES,
  parseGoalCommand,
  type SlashCommand,
  type SlashCommandId
} from './floating-composer-commands'
import { isProjectSkill } from './fc-file-index'
import type { ComposerSkillSelection } from './composer-skill-selection'
import type { SkillCommandItem } from './fc-types'

type BuildSlashCommandsArgs = {
  t: TFunction
  route: string
  runtimeReady: boolean
  busy: boolean
  activeThreadId: string | null
  activeThreadArchived: boolean
  canOpenGoalPanel: boolean
  effectiveWorkspaceRoot: string
  skillCommands: SkillCommandItem[]
  onPlanCommand?: () => void
  onBtwCommand?: (seedText?: string) => void
  hideBtwCommand: boolean
}

function buildSkillSlashCommands(
  skillCommands: SkillCommandItem[],
  effectiveWorkspaceRoot: string,
  runtimeReady: boolean,
  t: TFunction
): SlashCommand[] {
  return skillCommands
    .filter((skill) => skill.id.trim() && skill.name.trim())
    .sort((left, right) => {
      const leftCommon = left.scope === 'builtin' || isProjectSkill(left, effectiveWorkspaceRoot)
      const rightCommon = right.scope === 'builtin' || isProjectSkill(right, effectiveWorkspaceRoot)
      return leftCommon !== rightCommon ? (leftCommon ? -1 : 1) : left.name.localeCompare(right.name)
    })
    .map<SlashCommand>((skill) => {
      const prompt = `/skill:${skill.id} `
      const scopeLabel = isProjectSkill(skill, effectiveWorkspaceRoot) ? t('slashSkillScopeProject') : t('slashSkillScopeGlobal')
      const typeLabel = t('slashCommandTypeSkill')
      const triggers = [
        ...(skill.triggers?.commands ?? []),
        ...(skill.triggers?.fileTypes ?? []),
        ...(skill.triggers?.promptPatterns ?? [])
      ]
      return {
        id: `skill:${skill.id}`,
        kind: 'skill',
        title: skill.name,
        description: skill.description?.trim() || t('slashSkillDescriptionFallback'),
        keywords: [skill.id, skill.name, skill.root ?? '', scopeLabel, typeLabel, 'skill', '技能', ...triggers],
        icon: <Sparkles className="h-4 w-4" strokeWidth={1.9} />,
        badge: prompt.trim(),
        typeLabel,
        skillPrompt: prompt,
        disabled: !runtimeReady
      }
    })
}

export function buildSlashCommands(args: BuildSlashCommandsArgs): SlashCommand[] {
  const { t, route, runtimeReady, busy, activeThreadId, activeThreadArchived } = args
  const threadActionDisabled = !runtimeReady || busy || !activeThreadId
  const commands: SlashCommand[] = []
  if (args.onPlanCommand) {
    commands.push({
      id: 'plan', title: t('slashCommandPlanTitle'), description: t('slashCommandPlanDescription'),
      keywords: ['plan', 'planner', 'planning', '规划', '计划'], icon: <ListTodo className="h-4 w-4" strokeWidth={1.9} />
    })
  }
  if (route === 'claw') return commands
  commands.push(...buildSkillSlashCommands(args.skillCommands, args.effectiveWorkspaceRoot, runtimeReady, t))
  commands.push({
    id: 'goal', title: t('slashCommandGoalTitle'), description: t('slashCommandGoalDescription'),
    keywords: ['goal', 'objective', 'target', '目标', '任务'],
    icon: <Target className="h-4 w-4" strokeWidth={1.9} />, disabled: !args.canOpenGoalPanel
  })
  if (args.onBtwCommand && !args.hideBtwCommand) {
    commands.push({
      id: 'btw', title: t('slashCommandBtwTitle'), description: t('slashCommandBtwDescription'),
      keywords: ['btw', 'by-the-way', 'aside', 'side', '顺便', '旁支'],
      icon: <MessageCircleMore className="h-4 w-4" strokeWidth={1.9} />, disabled: !runtimeReady || !activeThreadId
    })
  }
  commands.push(
    {
      id: 'compact', title: t('slashCommandCompactTitle'), description: t('slashCommandCompactDescription'),
      keywords: COMPACT_COMMAND_ALIASES, icon: <Minimize2 className="h-4 w-4" strokeWidth={1.9} />, disabled: threadActionDisabled
    },
    {
      id: 'fork', title: t('slashCommandForkTitle'), description: t('slashCommandForkDescription'),
      keywords: ['fork', 'branch', 'copy', '分叉', '复制'], icon: <GitFork className="h-4 w-4" strokeWidth={1.9} />, disabled: threadActionDisabled
    },
    activeThreadArchived
      ? {
          id: 'restore', title: t('slashCommandRestoreTitle'), description: t('slashCommandRestoreDescription'),
          keywords: ['restore', 'unarchive', '恢复'], icon: <RotateCcw className="h-4 w-4" strokeWidth={1.9} />, disabled: threadActionDisabled
        }
      : {
          id: 'archive', title: t('slashCommandArchiveTitle'), description: t('slashCommandArchiveDescription'),
          keywords: ['archive', 'hide', '归档'], icon: <Archive className="h-4 w-4" strokeWidth={1.9} />, disabled: threadActionDisabled
        }
  )
  return commands
}

export function filterSlashCommands(
  slashCommands: SlashCommand[],
  slashQuery: string | null,
  skillMenuExpanded: boolean,
  t: TFunction
): SlashCommand[] {
  if (slashQuery == null) return []
  if (!slashQuery) {
    if (skillMenuExpanded) return slashCommands.filter((c) => c.kind === 'skill').slice(0, 30)
    const entry: SlashCommand = {
      id: 'skill-menu', kind: 'skill', title: t('slashSelectSkill'), description: t('slashSelectSkillHint'),
      keywords: ['skill', '技能'], icon: <Sparkles className="h-4 w-4" strokeWidth={1.9} />,
      badge: '/skill', typeLabel: t('slashCommandTypeSkill'), skillPrompt: undefined, disabled: undefined
    }
    const result = slashCommands.filter((c) => c.kind !== 'skill')
    result.splice(Math.min(2, result.length), 0, entry)
    return result
  }
  const q = slashQuery
  return slashCommands
    .map((command) => {
      const title = command.title.toLowerCase()
      const haystack = [command.id, command.title, command.description, ...command.keywords]
      const score = title === q ? 100 : title.startsWith(q) ? 80 : title.includes(q) ? 60
        : haystack.some((p) => p.toLowerCase().includes(q)) ? 40 : -1
      return score >= 0 ? { command, score } : null
    })
    .filter((entry): entry is { command: SlashCommand; score: number } => entry !== null)
    .sort((a, b) => b.score - a.score || a.command.title.localeCompare(b.command.title))
    .slice(0, 20)
    .map((entry) => entry.command)
}

export type SlashExecContext = {
  slashCommands: SlashCommand[]
  skillCommands: SkillCommandItem[]
  activeThreadId: string | null
  setInput: (v: string) => void
  setMode: (m: 'plan' | 'agent') => void
  setSkillMenuExpanded: (v: boolean) => void
  setSelectedCommandIndex: (v: number) => void
  setGoalPanelOpen: (v: boolean) => void
  onSelectSkill?: (skill: ComposerSkillSelection) => void
  onPlanCommand?: () => void
  onBtwCommand?: (seedText?: string) => void
  compactActiveThread: (reason?: string) => Promise<void> | void
  forkActiveThread: () => Promise<void> | void
  archiveThread: (id: string, archived: boolean) => Promise<void> | void
  focusComposer: () => void
}

function applySkillSlash(commandId: SlashCommandId, ctx: SlashExecContext): void {
  const command = ctx.slashCommands.find((item) => item.id === commandId)
  if (!command?.skillPrompt) return
  const skill = ctx.skillCommands.find((item) => item.id === commandId.slice('skill:'.length))
  if (skill && ctx.onSelectSkill) {
    ctx.setInput('')
    ctx.onSelectSkill({
      id: skill.id, name: skill.name,
      ...(skill.description?.trim() ? { description: skill.description.trim() } : {})
    })
  } else {
    ctx.setInput(command.skillPrompt)
  }
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  ctx.focusComposer()
}

export function executeSlashCommand(commandId: SlashCommandId, ctx: SlashExecContext): void {
  if (commandId === 'skill-menu') {
    ctx.setSkillMenuExpanded(true); ctx.setSelectedCommandIndex(0); ctx.focusComposer(); return
  }
  if (commandId.startsWith('skill:')) { applySkillSlash(commandId, ctx); return }
  if (commandId === 'btw' && ctx.onBtwCommand) { ctx.setInput(''); void ctx.onBtwCommand(); return }
  const handlers: Partial<Record<SlashCommandId, () => void>> = {
    plan: () => { ctx.setMode('plan'); ctx.onPlanCommand?.() },
    compact: () => { void ctx.compactActiveThread() },
    goal: () => { ctx.setGoalPanelOpen(true) },
    fork: () => { void ctx.forkActiveThread() },
    archive: () => { if (ctx.activeThreadId) void ctx.archiveThread(ctx.activeThreadId, true) },
    restore: () => { if (ctx.activeThreadId) void ctx.archiveThread(ctx.activeThreadId, false) }
  }
  const run = handlers[commandId]
  if (!run || ((commandId === 'archive' || commandId === 'restore') && !ctx.activeThreadId)) return
  ctx.setInput('')
  run()
  ctx.focusComposer()
}

export function executeGoalCommand(
  command: ReturnType<typeof parseGoalCommand>,
  opts: {
    canOpenGoalPanel: boolean
    setInput: (v: string) => void
    setGoalPanelOpen: (v: boolean) => void
    setActiveThreadGoal: (objective: string) => Promise<unknown> | void
    setActiveThreadGoalStatus: (status: 'active' | 'paused') => Promise<unknown> | void
    clearActiveThreadGoal: () => Promise<unknown> | void
    focusComposer: () => void
  }
): boolean {
  if (command === false) return false
  if (!opts.canOpenGoalPanel) return true
  opts.setInput('')
  opts.setGoalPanelOpen(false)
  if (command.action === 'menu') { opts.setGoalPanelOpen(true); opts.focusComposer() }
  else if (command.action === 'set') void opts.setActiveThreadGoal(command.objective)
  else if (command.action === 'pause') void opts.setActiveThreadGoalStatus('paused')
  else if (command.action === 'resume') void opts.setActiveThreadGoalStatus('active')
  else if (command.action === 'clear') void opts.clearActiveThreadGoal()
  return true
}
