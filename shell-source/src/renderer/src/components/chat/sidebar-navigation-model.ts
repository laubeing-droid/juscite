export type SidebarView =
  | 'chat'
  | 'dataCompliance'
  | 'desensitize'
  | 'claw'
  | 'schedule'
  | 'documentWriting'
  | 'legalResearch'

export type WorkspaceModeView = 'chat' | 'dataCompliance' | 'desensitize' | 'claw'

const AGENT_WORKSPACE_VIEWS = new Set<SidebarView>([
  'chat',
  'documentWriting',
  'legalResearch',
  'schedule'
])

export function isAgentWorkspaceView(view: SidebarView): boolean {
  return AGENT_WORKSPACE_VIEWS.has(view)
}

export function getWorkspaceModeView(view: SidebarView): WorkspaceModeView {
  if (view === 'dataCompliance' || view === 'desensitize' || view === 'claw') {
    return view
  }
  return 'chat'
}
