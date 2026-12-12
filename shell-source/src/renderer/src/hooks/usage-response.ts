export function parseUsageResponse<T>(body: string, label: string): T {
  try {
    return JSON.parse(body) as T
  } catch {
    throw new Error(`${label} response was not valid JSON`)
  }
}

type CurrencyAmount = { currency: string; amount: string }
export type UsageAccounting = {
  costs?: CurrencyAmount[]
  knownCount?: number
  unknownCount?: number
  partialCount?: number
  unreportedCount?: number
  legacyReportedUsd?: string | null
  providerReportedUsd?: string | null
}

const displayAmount = /^\d+(?:\.\d{1,8})?$/
const countOf = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

export function usageAccounting(row: Record<string, unknown>): UsageAccounting {
  const costs = Array.isArray(row.costs) ? row.costs.filter(
    (item): item is CurrencyAmount => /^[A-Z]{3}$/.test(item?.currency) && typeof item?.amount === 'string' && displayAmount.test(item.amount),
  ) : undefined
  return {
    costs,
    knownCount: countOf(row.knownCount),
    unknownCount: countOf(row.unknownCount),
    partialCount: countOf(row.partialCount),
    unreportedCount: countOf(row.unreportedCount),
    legacyReportedUsd: typeof row.legacyReportedUsd === 'string' && displayAmount.test(row.legacyReportedUsd) ? row.legacyReportedUsd : null,
    providerReportedUsd: typeof row.providerReportedUsd === 'string' && displayAmount.test(row.providerReportedUsd) ? row.providerReportedUsd : null,
  }
}

export function usageMoney(value: unknown, hasPricingEvidence: boolean): number | null {
  return typeof value === 'number' && Number.isFinite(value) && (value > 0 || (value === 0 && hasPricingEvidence)) ? value : null
}

function exactAmount(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(8, '0'))
}

function fromExactAmount(value: bigint): string {
  const digits = String(value).padStart(9, '0')
  return digits.slice(0, -8) + '.' + digits.slice(-8)
}

export function sumUsageAccounting(rows: UsageAccounting[]): UsageAccounting {
  const totals = new Map<string, bigint>()
  let knownCount = 0, unknownCount = 0, partialCount = 0, unreportedCount = 0
  let legacy: bigint | null = null, provider: bigint | null = null
  for (const row of rows) {
    knownCount += row.knownCount ?? 0
    unknownCount += row.unknownCount ?? 0
    partialCount += row.partialCount ?? 0
    unreportedCount += row.unreportedCount ?? 0
    for (const { currency, amount } of row.costs ?? []) {
      totals.set(currency, (totals.get(currency) ?? 0n) + exactAmount(amount))
    }
    if (row.legacyReportedUsd != null) legacy = (legacy ?? 0n) + exactAmount(row.legacyReportedUsd)
    if (row.providerReportedUsd != null) provider = (provider ?? 0n) + exactAmount(row.providerReportedUsd)
  }
  return {
    costs: rows.some((row) => row.costs !== undefined)
      ? [...totals].sort(([left], [right]) => left.localeCompare(right))
        .map(([currency, amount]) => ({ currency, amount: fromExactAmount(amount) }))
      : undefined,
    knownCount, unknownCount, partialCount, unreportedCount,
    legacyReportedUsd: legacy === null ? null : fromExactAmount(legacy),
    providerReportedUsd: provider === null ? null : fromExactAmount(provider),
  }
}
