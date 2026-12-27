import { randomUUID } from 'node:crypto'
import { calcError, parseYuanToCents, centsToYuanString as money, percentToRational, parseDateStrict } from './arithmetic.js'
import { calculatePure } from './calculators.js'

function cents(value, key) {
  const amount = parseYuanToCents(value, key)
  if (amount < 0n) throw calcError(key + ' 必须非负')
  return amount
}

function validate(scale) {
  for (const key of ['name', 'source', 'reference', 'jurisdiction', 'as_of', 'currency']) {
    if (typeof scale[key] !== 'string' || !scale[key].trim()) throw calcError(key + ' 必填')
  }
  if (!/^[A-Z]{3}$/.test(scale.currency)) throw calcError('currency 须为三位大写币种')
  if (!['fixed', 'progressive_percent', 'step_increment'].includes(scale.kind)) throw calcError('kind 不是可用费表类型')
  parseDateStrict(scale.as_of, 'as_of')
  if (scale.expires_on) { parseDateStrict(scale.expires_on, 'expires_on'); if (scale.as_of > scale.expires_on) throw calcError('到期日早于生效日') }
  const fixed = scale.kind === 'fixed'
  if (!Array.isArray(scale.brackets) || !fixed && !scale.brackets.length || fixed && scale.brackets.length) throw calcError('分档类型须提供 brackets，定额表不接受分档')
  cents(scale.base_fee_yuan, 'base_fee_yuan'); cents(scale.minimum_yuan, 'minimum_yuan')
  let lower = cents(scale.base_up_to_yuan, 'base_up_to_yuan')
  for (const [index, row] of scale.brackets.entries()) {
    const from = cents(row?.from_yuan, 'from_yuan')
    if (from !== lower) throw calcError('费表区间空洞或重叠，第 ' + (index + 1) + ' 档')
    if (row.up_to_yuan === null) { if (index !== scale.brackets.length - 1) throw calcError('无上限档只能放在末尾') }
    else { lower = cents(row.up_to_yuan, 'up_to_yuan'); if (lower <= from) throw calcError('档位上界必须大于下界') }
    if (scale.kind === 'step_increment') {
      if (row.rate_percent != null || !cents(row.step_yuan, 'step_yuan')) throw calcError('步长必须大于零且不得混用百分比')
      cents(row.increment_yuan, 'increment_yuan')
    } else {
      if (row.step_yuan != null || row.increment_yuan != null) throw calcError('百分比费表不得使用步长')
      percentToRational(row.rate_percent, 'rate_percent')
    }
  }
}

const unpack = ({ brackets_json, verified, ...row }) => ({ ...row, ...JSON.parse(brackets_json), verified: verified === 1 })

function computeFeeScale(db, { scale_id, revision, amount_yuan, date }) {
  const row = db.prepare('SELECT * FROM fee_scales WHERE id=?').get(scale_id ?? '')
  if (!row) throw calcError('费率表不存在')
  const scale = unpack(row)
  if (revision !== scale.revision) throw calcError('试算所选费率表版本已变化', 409)
  if (!scale.verified) throw calcError('公告未核，不能计算')
  parseDateStrict(date, 'date')
  if (date < scale.as_of || scale.expires_on && date > scale.expires_on) throw calcError('日期超出此费率表效期')
  const amount = cents(amount_yuan, 'amount_yuan'), minimum = cents(scale.minimum_yuan, 'minimum_yuan'), base = cents(scale.base_up_to_yuan, 'base_up_to_yuan')
  let total = cents(scale.base_fee_yuan, 'base_fee_yuan')
  const breakdown = [{ label: scale.kind === 'fixed' ? '定额' : '基础费', amount_yuan: money(total) }]
  if (amount > base && scale.kind === 'progressive_percent') {
    const bands = scale.brackets.map(b => ({ up_to_yuan: b.up_to_yuan === null ? null : money(cents(b.up_to_yuan, 'up_to_yuan') - base), rate_percent: b.rate_percent }))
    const result = calculatePure('lawyer.quote', { bands, amount_yuan: money(amount - base), rate_source: scale.source })
    total += cents(result.total_yuan, 'total'); breakdown.push(...result.breakdown)
  } else if (scale.kind === 'step_increment') {
    let remaining = amount - base
    for (const band of scale.brackets) {
      if (remaining <= 0n) break
      const span = band.up_to_yuan === null ? remaining : cents(band.up_to_yuan, 'upper') - cents(band.from_yuan, 'lower')
      const part = span < remaining ? span : remaining, step = cents(band.step_yuan, 'step'), units = (part + step - 1n) / step, fee = units * cents(band.increment_yuan, 'increment')
      total += fee; remaining -= part
      breakdown.push({ segment_yuan: money(part), units: String(units), step_yuan: band.step_yuan, increment_yuan: band.increment_yuan, amount_yuan: money(fee) })
    }
    if (remaining > 0n) throw calcError('费率表未覆盖全部金额')
  }
  if (total < minimum) { breakdown.push({ label: '补足最低额', amount_yuan: money(minimum - total) }); total = minimum }
  return { calculator: 'fee_scale.calculate', total_yuan: money(total), currency: scale.currency, scale, breakdown, legal_status: 'UNKNOWN', notes: [scale.name + ' V' + scale.revision + ' · ' + scale.source + ' · ' + scale.reference, '核验只表示用户核对公告，地区、费种与适用版本仍请复核。'] }
}

export function createFeeScales(db) {
  db.exec('CREATE TABLE IF NOT EXISTS fee_scales(id TEXT PRIMARY KEY,name TEXT,jurisdiction TEXT,kind TEXT,as_of TEXT,expires_on TEXT,source TEXT,reference TEXT,verified INTEGER,currency TEXT,brackets_json TEXT,revision INTEGER,created_at TEXT,updated_at TEXT)')
  return {
    list: () => db.prepare('SELECT * FROM fee_scales ORDER BY updated_at DESC,id').all().map(unpack),
    save(input) {
      if (!input || typeof input !== 'object') throw calcError('费率表必须是对象')
      const terms = { base_fee_yuan: input.base_fee_yuan ?? '0', base_up_to_yuan: input.base_up_to_yuan ?? '0', minimum_yuan: input.minimum_yuan ?? '0', brackets: input.brackets ?? [] }
      if (input.kind === 'fixed' && input.base_fee_yuan == null) throw calcError('定额费必须提供 base_fee_yuan')
      validate({ ...input, ...terms })
      const id = input.id || randomUUID(), now = new Date().toISOString()
      const values = [input.name, input.jurisdiction, input.kind, input.as_of, input.expires_on || null, input.source, input.reference, input.verified === true ? 1 : 0, input.currency, JSON.stringify(terms)]
      if (input.id) {
        if (db.prepare('UPDATE fee_scales SET name=?,jurisdiction=?,kind=?,as_of=?,expires_on=?,source=?,reference=?,verified=?,currency=?,brackets_json=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?').run(...values, now, id, input.revision ?? -1).changes !== 1) throw calcError('费率表版本已变化，请重新载入后编辑', 409)
      } else db.prepare('INSERT INTO fee_scales VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?,?)').run(id, ...values, now, now)
      return unpack(db.prepare('SELECT * FROM fee_scales WHERE id=?').get(id))
    },
    feeScaleCalculate: (params) => computeFeeScale(db, params),
  }
}
