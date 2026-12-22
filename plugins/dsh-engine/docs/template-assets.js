/**
 * P02-W03（G013 / K0547）：占位符展示目录 DTO 与模板树构建（zh-CN 排序）。
 *
 * 语义参考：
 * - court-directory-org PlaceHolderCatalog.java（**AGPL-3.0**，仅引用分类语义，未复制源码）：
 *   key/label/category/subCategory/context/alias 统一 DTO，German Collator 改为 zh-CN。
 * - court-directory-org TemplatesTreePanel.java traverseFolders（**AGPL-3.0**，仅引用排序/选中刷新规则）：
 *   按 folder_path 派生有序树，兼容根目录模板。
 */
const zhCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

const BUILTIN_LABELS = Object.freeze({
  partyA: { label: '甲方名称', category: '当事人', subCategory: '甲方' },
  partyB: { label: '乙方名称', category: '当事人', subCategory: '乙方' },
  partyA_address: { label: '甲方地址', category: '当事人', subCategory: '甲方' },
  partyB_address: { label: '乙方地址', category: '当事人', subCategory: '乙方' },
  委托人: { label: '委托人', category: '当事人', subCategory: '委托' },
  案号: { label: '案号', category: '案件', subCategory: '基础信息' },
  caseNo: { label: '案号', category: '案件', subCategory: '基础信息' },
  金额: { label: '金额', category: '标的与费用', subCategory: '金额' },
  invoiceNo: { label: '发票号', category: '财务', subCategory: '发票', hideInContext: ['email'] },
  tableRows: { label: '明细表格行', category: '表格', subCategory: '行项', hideInContext: ['email'] },
})

export const PLACEHOLDER_ALIASES = Object.freeze({
  client_name: '委托人',
  old_party_a: 'partyA',
  case_number: 'caseNo',
})

export function resolvePlaceholderAlias(key) {
  const k = String(key ?? '')
  return PLACEHOLDER_ALIASES[k] || k
}

/**
 * 从模板 placeholders 与 field_schema 构建展示目录 DTO（不造新表）。
 */
export function catalogFromTemplate(template = {}, { context = 'document', includeAliases = false } = {}) {
  const schema = template?.field_schema || template?.fieldSchema || {}
  const keys = Array.isArray(template?.placeholders) ? template.placeholders : []
  const items = []
  const seen = new Set()

  for (const raw of keys) {
    const key = typeof raw === 'string' ? raw : raw?.key
    if (!key || seen.has(key)) continue
    seen.add(key)

    const isAlias = Object.prototype.hasOwnProperty.call(PLACEHOLDER_ALIASES, key)
    if (isAlias && !includeAliases) continue

    const builtin = BUILTIN_LABELS[key] || null
    if (context === 'email' && Array.isArray(builtin?.hideInContext) && builtin.hideInContext.includes('email')) {
      continue
    }
    const def = schema[key] || {}
    if (context === 'email' && (def.category === '财务' || def.category === '表格' || def.context === 'document_only')) {
      continue
    }
    items.push({
      key,
      label: def.label || builtin?.label || key,
      category: def.category || builtin?.category || '通用',
      subCategory: def.subCategory || builtin?.subCategory || '',
      context: def.context || context,
      type: def.type || (typeof raw === 'object' && raw?.type) || 'text',
      alias: isAlias ? PLACEHOLDER_ALIASES[key] : null,
    })
  }

  items.sort((a, b) => {
    const catCmp = zhCollator.compare(a.category, b.category)
    if (catCmp !== 0) return catCmp
    return zhCollator.compare(a.label, b.label)
  })
  return {
    ok: true,
    context,
    items,
    hiddenAliases: includeAliases ? [] : keys.filter((raw) => {
      const k = typeof raw === 'string' ? raw : raw?.key
      return k && Object.prototype.hasOwnProperty.call(PLACEHOLDER_ALIASES, k)
    }),
  }
}

/**
 * 模板目录树构建（traverseFolders 语义：按 folder_path 派生多层节点并排序；根目录模板兼容）。
 */
export function buildTemplateTree(templates = []) {
  const root = { name: '', path: '', folders: [], templates: [] }
  const nodeMap = new Map([['', root]])

  const ensureFolder = (folderPath) => {
    const norm = String(folderPath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').trim()
    if (!norm) return root
    if (nodeMap.has(norm)) return nodeMap.get(norm)
    const parts = norm.split('/').filter(Boolean)
    let parent = root
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      let cur = nodeMap.get(acc)
      if (!cur) {
        cur = { name: part, path: acc, folders: [], templates: [] }
        nodeMap.set(acc, cur)
        parent.folders.push(cur)
      }
      parent = cur
    }
    return parent
  }

  for (const tpl of templates || []) {
    const folder = ensureFolder(tpl.folder_path ?? tpl.folderPath ?? '')
    folder.templates.push(tpl)
  }

  const sortNode = (node) => {
    node.folders.sort((a, b) => zhCollator.compare(a.name, b.name))
    node.templates.sort((a, b) => zhCollator.compare(String(a.name || ''), String(b.name || '')))
    for (const child of node.folders) sortNode(child)
  }
  sortNode(root)
  return root
}
