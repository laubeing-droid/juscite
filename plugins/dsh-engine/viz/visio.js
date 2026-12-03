/** #128: editable Visio primitives from the very same SVG master (96 px = 1 inch). */
import { sceneFromSvg, xml } from './scene.js'
const NS = 'http://schemas.microsoft.com/office/visio/2012/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const REL = 'http://schemas.openxmlformats.org/package/2006/relationships'
const CT = 'http://schemas.openxmlformats.org/package/2006/content-types'
const number = value => String(Math.round(value * 1e6) / 1e6)
const cell = (name, value) => `<Cell N="${name}" V="${xml(typeof value === 'number' ? number(value) : value)}"/>`
const row = (type, index, cells) => `<Row T="${type}" IX="${index}">${cells}</Row>`
const relationships = rows => `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${REL}">${rows.map(([type, target]) => `<Relationship Id="rId1" Type="http://schemas.microsoft.com/visio/2010/relationships/${type}" Target="${target}"/>`).join('')}</Relationships>`

export function visioParts(layout, svg) {
  const width = layout.width / 96, height = layout.height / 96, shapes = []
  const primitives = sceneFromSvg(svg)
  for (const [index, primitive] of primitives.entries()) {
    const a = primitive.attrs, get = (key, fallback = 0) => a[key] === undefined ? fallback : Number(a[key])
    let geometry = '', transform = '', text = ''
    const fill = a.fill || 'none', stroke = a.stroke || 'none'
    let style = cell('FillPattern', fill === 'none' ? 0 : 1) + cell('LinePattern', stroke === 'none' ? 0 : a['stroke-dasharray'] ? 2 : 1)
      + (fill === 'none' ? '' : cell('FillForegnd', fill)) + (stroke === 'none' ? '' : cell('LineColor', stroke))
      + cell('LineWeight', get('stroke-width', 1) / 96)
    if (a.opacity) style += cell('FillForegndTrans', 1 - get('opacity', 1))
    if (primitive.tag === 'line') {
      const bx = get('x1') / 96, by = height - get('y1') / 96, ex = get('x2') / 96, ey = height - get('y2') / 96
      const length = Math.hypot(ex - bx, ey - by)
      transform = cell('BeginX', bx) + cell('BeginY', by) + cell('EndX', ex) + cell('EndY', ey)
        + cell('PinX', (bx + ex) / 2) + cell('PinY', (by + ey) / 2) + cell('Width', length) + cell('Height', 0)
        + cell('LocPinX', length / 2) + cell('LocPinY', 0) + cell('Angle', Math.atan2(ey - by, ex - bx))
      geometry = row('RelMoveTo', 1, cell('X', 0) + cell('Y', 0)) + row('RelLineTo', 2, cell('X', 1) + cell('Y', 0))
    } else {
      let x = get('x'), y = get('y'), w = get('width'), h = get('height'), points
      if (primitive.tag === 'circle') { w = h = get('r') * 2; x = get('cx') - w / 2; y = get('cy') - h / 2 }
      if (primitive.tag === 'text') {
        const font = get('font-size', 14)
        w = Math.max(font, [...primitive.text].reduce((sum, char) => sum + font * (/[^\x00-\x7f]/.test(char) ? 1 : .62), 0)) + 4
        h = font * 1.4; y -= font
        if (a['text-anchor'] === 'middle') x -= w / 2
        if (a['text-anchor'] === 'end') x -= w
        text = `<Text>${xml(primitive.text)}</Text>`
        style = cell('FillPattern', 0) + cell('LinePattern', 0)
          + `<Section N="Character"><Row IX="0">${cell('Font', 'MiSans')}${cell('AsianFont', 'MiSans')}${cell('Size', font / 96)}${cell('Color', fill)}${cell('Style', get('font-weight', 400) >= 600 ? 1 : 0)}</Row></Section>`
          + `<Section N="Paragraph"><Row IX="0">${cell('HorzAlign', a['text-anchor'] === 'middle' ? 1 : a['text-anchor'] === 'end' ? 2 : 0)}</Row></Section>`
          + cell('LeftMargin', 0) + cell('RightMargin', 0) + cell('TopMargin', 0) + cell('BottomMargin', 0) + cell('VerticalAlign', 0)
      }
      if (primitive.tag === 'polygon') {
        points = a.points.trim().split(/\s+/).map(point => point.split(',').map(Number))
        x = Math.min(...points.map(p => p[0])); y = Math.min(...points.map(p => p[1]))
        w = Math.max(...points.map(p => p[0])) - x; h = Math.max(...points.map(p => p[1])) - y
      }
      transform = cell('PinX', (x + w / 2) / 96) + cell('PinY', height - (y + h / 2) / 96)
        + cell('Width', w / 96) + cell('Height', h / 96) + cell('LocPinX', w / 192) + cell('LocPinY', h / 192) + cell('Angle', 0)
      if (primitive.tag === 'circle') geometry = row('Ellipse', 1, cell('X', w / 192) + cell('Y', h / 192) + cell('A', w / 96) + cell('B', h / 192) + cell('C', w / 192) + cell('D', h / 96))
      else {
        const path = points || [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
        geometry = [...path, path[0]].map((p, n) => row(n ? 'RelLineTo' : 'RelMoveTo', n + 1,
          cell('X', w ? (p[0] - x) / w : 0) + cell('Y', h ? 1 - (p[1] - y) / h : 0))).join('')
      }
    }
    shapes.push(`<Shape ID="${index + 1}" Type="Shape">${transform}${style}<Section N="Geometry" IX="0">${cell('NoFill', fill === 'none' || primitive.tag === 'text' || primitive.tag === 'line' ? 1 : 0)}${cell('NoLine', stroke === 'none' || primitive.tag === 'text' ? 1 : 0)}${geometry}</Section>${text}</Shape>`)
  }
  const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
  const parts = [
    ['[Content_Types].xml', `${xmlHeader}<Types xmlns="${CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/visio/document.xml" ContentType="application/vnd.ms-visio.drawing.main+xml"/><Override PartName="/visio/pages/pages.xml" ContentType="application/vnd.ms-visio.pages+xml"/><Override PartName="/visio/pages/page1.xml" ContentType="application/vnd.ms-visio.page+xml"/></Types>`],
    ['_rels/.rels', relationships([['document', 'visio/document.xml']])],
    ['visio/document.xml', `${xmlHeader}<VisioDocument xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><DocumentSettings TopPage="0"/><FaceNames><FaceName NameU="MiSans"/></FaceNames></VisioDocument>`],
    ['visio/_rels/document.xml.rels', relationships([['pages', 'pages/pages.xml']])],
    ['visio/pages/pages.xml', `${xmlHeader}<Pages xmlns="${NS}" xmlns:r="${R}"><Page ID="0" NameU="Page-1" Name="${xml(layout.title)}"><PageSheet>${cell('PageWidth', width)}${cell('PageHeight', height)}</PageSheet><Rel r:id="rId1"/></Page></Pages>`],
    ['visio/pages/_rels/pages.xml.rels', relationships([['page', 'page1.xml']])],
    ['visio/pages/page1.xml', `${xmlHeader}<PageContents xmlns="${NS}" xmlns:r="${R}" xml:space="preserve"><Shapes>${shapes.join('')}</Shapes></PageContents>`],
  ]
  return parts.map(([name, value]) => [name, Buffer.from(value, 'utf8')])
}
