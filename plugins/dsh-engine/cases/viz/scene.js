/** Serializers for the same deterministic primitive scene. No second layout. */
export const xml = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const unxml = value => String(value).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
/** Only the five flat primitives emitted by our own SVG writers; no external SVG input. */
export function sceneFromSvg(svg) {
  return [...svg.matchAll(/<(rect|line|circle|polygon|text)\b([^>]*?)(?:\/>|>([^<]*)<\/\1>)/g)].map(match => ({
    tag: match[1], attrs: Object.fromEntries([...match[2].matchAll(/([\w-]+)="([^"]*)"/g)].map(row => [row[1], unxml(row[2])])), text: unxml(match[3] || ''),
  }))
}
const number = value => String(Math.round(value * 1000) / 1000)
export function sceneSvg(layout) {
  const attributes = { strokeWidth: 'stroke-width', fontSize: 'font-size', weight: 'font-weight', anchor: 'text-anchor' }
  const items = layout.scene.map(item => {
    const props = Object.entries(item).filter(([key]) => !['tag', 'text', 'dash'].includes(key)).map(([key, value]) => `${attributes[key] || key}="${xml(typeof value === 'number' ? number(value) : value)}"`).join(' ')
    return `<${item.tag} ${props}${item.dash ? ' stroke-dasharray="4 4"' : ''}>${xml(item.text || '')}</${item.tag}>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="MiSans,'Microsoft YaHei',sans-serif"><rect width="${layout.width}" height="${layout.height}" fill="#FFFFFF"/>\n${items.join('\n')}\n</svg>\n`
}
export function sceneDrawio(layout) {
  const cells = ['<mxCell id="0"/><mxCell id="1" parent="0"/>']
  for (const [index, item] of layout.scene.entries()) {
    const id = 'primitive-' + index
    if (item.tag === 'line') {
      cells.push(`<mxCell id="${id}" edge="1" parent="1" style="endArrow=none;strokeColor=${item.stroke};${item.dash ? 'dashed=1;' : ''}"><mxGeometry relative="1" as="geometry"><mxPoint x="${number(item.x1)}" y="${number(item.y1)}" as="sourcePoint"/><mxPoint x="${number(item.x2)}" y="${number(item.y2)}" as="targetPoint"/></mxGeometry></mxCell>`)
      continue
    }
    const circle = item.tag === 'circle', label = item.tag === 'text'
    const width = circle ? item.r * 2 : label ? Math.max(1, [...item.text].reduce((sum, char) => sum + item.fontSize * (/[^\x00-\x7f]/.test(char) ? 1 : .62), 0)) : item.width
    const height = circle ? item.r * 2 : label ? item.fontSize * 1.4 : item.height
    const x = circle ? item.cx - item.r : item.x - (label ? item.anchor === 'middle' ? width / 2 : item.anchor === 'end' ? width : 0 : 0)
    const y = circle ? item.cy - item.r : item.y - (label ? item.fontSize : 0)
    const style = label ? `text;html=0;whiteSpace=wrap;align=${item.anchor === 'middle' ? 'center' : item.anchor === 'end' ? 'right' : 'left'};verticalAlign=top;spacing=0;fontFamily=MiSans;fontSize=${item.fontSize};fontColor=${item.fill};fontStyle=${item.weight >= 600 ? 1 : 0};`
      : `${circle ? 'ellipse;' : 'rounded=0;'}fillColor=${item.fill};strokeColor=${item.stroke};`
    cells.push(`<mxCell id="${id}" value="${xml(item.text || '')}" vertex="1" parent="1" style="${style}"><mxGeometry x="${number(x)}" y="${number(y)}" width="${number(width)}" height="${number(height)}" as="geometry"/></mxCell>`)
  }
  return `<?xml version="1.0" encoding="UTF-8"?><mxfile><diagram id="juscite-diagram" name="${xml(layout.title)}"><mxGraphModel pageWidth="${layout.width}" pageHeight="${layout.height}"><root>${cells.join('')}</root></mxGraphModel></diagram></mxfile>\n`
}
export function traceMarkdown(layout) {
  const cell = value => String(value).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>')
  return `# ${cell(layout.title)} · 来源索引\n\n| 图上编号 | 卡片文字 | 出自材料 | 定位 | 原文摘录 |\n|---|---|---|---|---|\n`
    + (layout.trace || []).map(row => `| ${cell(row.id)} | ${cell(row.text)} | ${cell(row.document)} | ${cell(row.locator)}${row.medium === 'image' ? '（读图，须人工逐字核对）' : ''} | ${cell(row.quote)} |`).join('\n')
    + '\n\n来源对应关系不构成真实性、完整性或法律效力认证。\n'
}
