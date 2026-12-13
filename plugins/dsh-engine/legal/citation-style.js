
export async function checkCitationStyle(citations, { profile, profileVersion, jurisdiction, model, signal, suggest, rules } = {}) {
  if (!Array.isArray(citations) || citations.length > 100) throw new TypeError('请选择不超过 100 条引文')
  const rows = citations.map((entry, index) => {
    const citation = typeof entry === 'string' ? entry : typeof entry?.citation === 'string' ? entry.citation : ''
    return { citationId: typeof entry?.citationId === 'string' ? entry.citationId : String(index + 1), citation,
      compliant: null, issues: [], suggested: null, status: 'unknown',
      existence: 'unknown', legalValidity: 'unknown', jurisdiction: jurisdiction ?? null,
      profile: profile ?? null, profileVersion: profileVersion ?? null }
  })
  if (!profile?.trim() || !profileVersion?.trim() || !['CN', 'EU', 'US'].includes(jurisdiction)) return rows
  if (rules) {
    for (const row of rows) {
      signal?.throwIfAborted()
      const result = row.citation && await rules(row.citation, { profile, profileVersion, jurisdiction })
      if (result && typeof result.compliant === 'boolean') {
        Object.assign(row, { compliant: result.compliant, issues: result.issues ?? [],
          suggested: result.suggested ?? null, status: 'checked' })
      }
    }
  } else if (model && suggest && rows.some(row => row.citation)) {
    const proposed = await suggest({ citations: rows.map(row => row.citation), model, signal, profile, profileVersion, jurisdiction })
    signal?.throwIfAborted()
    if (!Array.isArray(proposed)) return rows
    for (const [index, row] of rows.entries()) {
      const suggestion = proposed[index]
      if (!row.citation || !suggestion) continue
      row.status = 'suggestion_unverified'
      row.issues = Array.isArray(suggestion.issues) ? suggestion.issues.filter(item => typeof item === 'string') : []
      row.suggested = typeof suggestion.suggested === 'string' ? suggestion.suggested : null
    }
  }
  return rows
}

