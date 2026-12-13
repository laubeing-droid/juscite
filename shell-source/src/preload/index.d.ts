import type { DsGuiApi, QuickEntryApi } from '../shared/ds-gui-api'

export type * from '../shared/ds-gui-api'

declare global {
  interface Window {
    dsGui: DsGuiApi
    quickEntry?: QuickEntryApi
  }
}
