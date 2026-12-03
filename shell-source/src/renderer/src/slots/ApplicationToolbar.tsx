import type { ReactElement } from 'react'
import { useChatStore } from '../store/chat-store'
import { SlotOutlet } from './SlotOutlet'

/** Business controls remain plugin-owned; the shell only opens registered pages. */
export function ApplicationToolbar(): ReactElement {
  const onNavigateApplication = useChatStore(state => state.openApplicationPage)
  const navigationTarget = useChatStore(state => state.navigationTarget)
  return <SlotOutlet slot="application.toolbar" ownerProps={{ onNavigateApplication, navigationTarget }} />
}
