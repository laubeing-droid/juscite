import type { ReactElement } from 'react'
import { WifiOff, RefreshCw } from 'lucide-react'
import { AstryxButton } from './astryx/AstryxButton'

type Props = {
  checking: boolean
  onRetry: () => void
  onOpenSettings?: () => void
  stageInsetClass?: string
}

export function UpstreamOfflineBanner({
  checking,
  onRetry,
  onOpenSettings,
  stageInsetClass = 'ds-stage-inset'
}: Props): ReactElement {
  return (
    <div
      role="status"
      aria-live="polite"
      data-offline-banner="true"
      className="ds-no-drag shrink-0 border-b border-amber-200/70 bg-[rgba(255,248,235,0.88)] backdrop-blur-lg dark:border-amber-800/50 dark:bg-amber-950/35"
    >
      <div className={`${stageInsetClass} flex w-full min-w-0 items-center justify-between gap-3 py-2.5`}>
        <div className="flex min-w-0 flex-1 items-center gap-2 text-[13.5px] leading-5 text-amber-950 dark:text-amber-100">
          <WifiOff className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" strokeWidth={1.85} aria-hidden="true" />
          <span className="min-w-0 flex-1">当前无法连接模型服务，发送消息可能失败或长时间等待</span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <AstryxButton
            variant="outline"
            size="sm"
            disabled={checking}
            onClick={onRetry}
            className="border-amber-300/70 bg-white text-amber-950 hover:bg-amber-100/80 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-100 dark:hover:bg-amber-900/40"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} strokeWidth={1.9} aria-hidden="true" />
            {checking ? '检测中…' : '重新检测'}
          </AstryxButton>
          {onOpenSettings ? (
            <AstryxButton
              variant="ghost"
              size="sm"
              onClick={onOpenSettings}
              className="text-amber-900/80 hover:bg-amber-50/70 hover:text-amber-900 dark:text-amber-100 dark:hover:bg-amber-900/30"
            >
              打开设置
            </AstryxButton>
          ) : null}
        </div>
      </div>
    </div>
  )
}
