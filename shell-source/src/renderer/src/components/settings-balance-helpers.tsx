import type { ReactElement } from 'react'
import type { BalanceSnapshot } from '@shared/ds-gui-api'

const BALANCE_REASON_LABELS: Record<string, string> = {
  non_official_endpoint: '仅官方 DeepSeek 端点支持余额显示',
  balance_parse_failed: '余额响应格式异常（balance_parse_failed）',
  outbound_blocked: '隐私保护已开启或联网许可未确认，未发送余额请求',
  missing_api_key: '未配置 DeepSeek API Key',
  balance_fetch_failed: '余额查询失败（网络不可达）',
  balance_timeout: '余额查询超时',
  balance_redirect_refused: '余额接口重定向已拒绝',
  balance_http_error: '余额接口返回错误状态',
  balance_snapshot_write_failed: '余额快照写入失败',
  balance_unavailable: '余额服务暂不可用',
  no_snapshot: '尚未查询余额，点击刷新获取快照',
  bridge_unavailable: '本机余额通道不可用',
  access_login_required: '访问保护要求先重新验证身份',
  access_denied: '访问保护要求先重新验证身份',
  access_protection_unavailable: '访问保护暂不可用，请稍后重试'
}

export function balanceErrorLabel(code: string): string {
  return BALANCE_REASON_LABELS[code] ?? `余额不可用（${code}）`
}

function formatBalanceAmount(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : '—'
}

function formatBalanceTime(timestamp: number, locale: string): string {
  try {
    return new Intl.DateTimeFormat(locale.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit'
    }).format(new Date(timestamp))
  } catch {
    return new Date(timestamp).toISOString()
  }
}

type BalanceCardViewProps = {
  snapshot: BalanceSnapshot | null
  stale: boolean
  errorCode: string | null
  busy: boolean
  locale: string
  onRefresh: () => void
}

export function BalanceCardView({ snapshot, stale, errorCode, busy, locale, onRefresh }: BalanceCardViewProps): ReactElement {
  const ok = snapshot?.ok === true ? snapshot : null
  const failure = snapshot && snapshot.ok === false ? snapshot : null
  const deltaText = ok ? (ok.deltaToday === null ? '今天尚未建立基线' : `${ok.deltaToday >= 0 ? '+' : ''}${formatBalanceAmount(ok.deltaToday)}`) : ''

  return (
    <section aria-label="DeepSeek 余额" data-balance-card data-balance-code={failure?.code} data-balance-stale={stale ? 'true' : 'false'} className="mb-6 rounded-2xl border border-ds-border bg-ds-card px-5 py-4 text-ds-ink shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold">DeepSeek 余额快照</h2>
          {stale ? <span data-balance-stale-badge className="rounded-full border border-amber-400/60 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-200">已过期</span> : null}
        </div>
        <button type="button" data-balance-refresh disabled={busy} onClick={onRefresh} className="rounded-lg border border-ds-border bg-ds-card px-3 py-1.5 text-[12.5px] font-medium text-ds-ink hover:bg-ds-hover disabled:opacity-50">
          {busy ? '刷新中…' : '刷新余额'}
        </button>
      </div>
      {ok ? (
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-[13px] sm:grid-cols-4">
          <div><span className="text-ds-muted">币种 </span><span data-balance-currency>{ok.currency}</span></div>
          <div><span className="text-ds-muted">当前余额 </span><span data-balance-current>{formatBalanceAmount(ok.current)}</span></div>
          <div><span className="text-ds-muted">赠送余额 </span><span data-balance-granted>{formatBalanceAmount(ok.granted)}</span></div>
          <div><span className="text-ds-muted">充值余额 </span><span data-balance-topup>{formatBalanceAmount(ok.topup)}</span></div>
          <div className="col-span-2"><span className="text-ds-muted">查询时间 </span><span data-balance-fetched-at>{formatBalanceTime(ok.fetchedAt, locale)}</span></div>
          <div className="col-span-2">
            <span className="text-ds-muted">本日首次查询以来余额变化 </span>
            <span data-balance-delta>{deltaText}</span>
            {ok.baseline === null ? <span className="ml-1 text-[12px] text-ds-faint">（今天尚未建立基线）</span> : null}
          </div>
        </div>
      ) : failure ? (
        <p role="status" data-balance-reason className="mt-3 text-[13px] text-ds-muted">{balanceErrorLabel(failure.code)}</p>
      ) : (
        <p role="status" className="mt-3 text-[13px] text-ds-muted">正在读取余额快照…</p>
      )}
      {errorCode ? <p role="alert" data-balance-error className="mt-2 text-[12.5px] text-ds-danger">{balanceErrorLabel(errorCode)}</p> : null}
      <p data-balance-freshness className="mt-2 text-[12px] text-ds-faint">
        缓存时效：显示最近一次成功查询的快照（非实时）；刷新失败保留旧值并标记已过期。
      </p>
    </section>
  )
}
