/**
 * P02-W03（K0158）：文件夹路径解析与移入成环校验。
 *
 * 来源：workflow-schema/backend/src/lib/folderTree.ts（20261206_克隆/workflow-schema）。
 * 许可：AGPL-3.0（同目录 LICENSE.txt 原样保留，不得标为 MIT）。
 * 改法：仅去除 TypeScript 类型标注转为 ESM JS，算法原样保留。
 */
export function parseFolderPath(body) {
  if (!body || !Array.isArray(body.segments)) return null
  const segments = body.segments
    .filter((segment) => typeof segment === 'string')
    .map((segment) => segment.trim())
  if (
    segments.length !== body.segments.length ||
    !segments.length ||
    segments.length > 100 ||
    segments.some((segment) => !segment || segment.length > 255)
  ) {
    return null
  }
  const conflictResolution =
    body.conflict_resolution === 'reuse' ||
    body.conflict_resolution === 'rename'
      ? body.conflict_resolution
      : 'error'
  const baseFolderId =
    typeof body.base_folder_id === 'string' && body.base_folder_id.trim()
      ? body.base_folder_id.trim()
      : null
  return { segments, conflictResolution, baseFolderId }
}

export async function validateFolderMove(folderId, parentFolderId, loadFolder) {
  const visited = new Set()
  let current = parentFolderId
  while (current) {
    if (current === folderId || visited.has(current)) return 'cycle'
    visited.add(current)
    const parent = await loadFolder(current)
    if (!parent) return 'parent_not_found'
    current = parent.parent_folder_id ?? null
  }
  return null
}

export async function walkFolderGraph(startIds, loadLevel, nextIds) {
  const seen = new Set()
  const rows = []
  const unseen = (ids) =>
    [...new Set([...ids].filter((id) => !!id && !seen.has(id)))]
  let frontier = unseen(startIds)
  while (frontier.length) {
    for (const id of frontier) seen.add(id)
    const level = await loadLevel(frontier)
    rows.push(...level)
    frontier = unseen(level.flatMap(nextIds))
  }
  return rows
}

export function folderPathResolver(folders) {
  const byId = new Map()
  for (const folder of folders) byId.set(folder.id, folder)
  const memo = new Map()
  return (folderId) => {
    if (!folderId) return ''
    const chain = []
    const onChain = new Set()
    let base = null
    let current = folderId
    while (current) {
      const cached = memo.get(current)
      if (cached !== undefined) {
        base = cached
        break
      }
      const folder = byId.get(current)
      if (!folder || onChain.has(current)) break
      onChain.add(current)
      chain.push(current)
      current = folder.parent_folder_id
    }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const name = byId.get(chain[i]).name
      base = base === null ? name : `${base} / ${name}`
      memo.set(chain[i], base)
    }
    return base ?? ''
  }
}
