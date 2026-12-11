// 指南 DOCX 结构提取（P04-W11 编译导入面）：段落/表格单元格 sourceRef P1 / T2R3C1
// 与 [ref] 前缀文本组装，供编译 prompt 引用与导入后引用过滤。PDF 文本层提取链本
// 插件未接入，指南导入侧按具名边界只收 .docx。来源登记见
// plugins/dsh-engine/PROVENANCE.md「docs 包 P04-W11」节。
import JSZip from "jszip";

function decodeXml(value) {
  const named = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
  };
  // Decode only references in the original input. A decoded ampersand must
  // not start another decode (for example, &amp;lt; must remain &lt;).
  return value.replace(
    /&(amp|lt|gt|quot|apos|#\d+|#[xX][0-9a-fA-F]+);/g,
    (_, entity) => {
      if (!entity.startsWith("#")) return named[entity];
      const hex = entity[1].toLowerCase() === "x";
      return String.fromCodePoint(
        Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10),
      );
    },
  );
}

function attr(xml, name) {
  const match = xml.match(new RegExp(`\\b${name}="([^"]*)"`, "i"));
  return match ? decodeXml(match[1]) : null;
}

function tagValue(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}\\b([^>]*)/?>`, "i"));
  return match ? attr(match[1], "w:val") ?? attr(match[1], "val") : null;
}

function textFromParagraph(xml) {
  const pieces = [];
  // The alternation is ordered, and every branch must consume its own tag
  // completely. An empty <w:t/> and a self-closing <w:br/> or <w:tab/> have to
  // match before the text-run branch, or its lazy body would run past the tag
  // and swallow the next run's text up to the following </w:t>.
  const token =
    /<w:t\b[^>]*?\/>|<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:(tab|br|cr)\b[^>]*>/gi;
  let match;
  while ((match = token.exec(xml))) {
    const separator = match[2]?.toLowerCase();
    if (separator === "tab") pieces.push("\t");
    else if (separator) pieces.push("\n");
    else if (match[1] !== undefined) pieces.push(decodeXml(match[1]));
  }
  return pieces.join("").replace(/[ \t]+\n/g, "\n").trim();
}

function styleNames(stylesXml) {
  const styles = new Map();
  const re = /<w:style\b([^>]*)>([\s\S]*?)<\/w:style>/gi;
  let match;
  while ((match = re.exec(stylesXml))) {
    const id = attr(match[1], "w:styleId");
    const nameTag = match[2].match(/<w:name\b([^>]*)\/>/i);
    const name = nameTag ? attr(nameTag[1], "w:val") : null;
    if (id) styles.set(id, name || id);
  }
  return styles;
}

function paragraphMetadata(xml, styles) {
  const styleId = tagValue(xml, "w:pStyle");
  const style = styleId ? styles.get(styleId) ?? styleId : null;
  const outline = tagValue(xml, "w:outlineLvl");
  const headingMatch = (style ?? "").match(/heading\s*(\d+)/i);
  const level = outline !== null
    ? Number.parseInt(outline, 10) + 1
    : headingMatch
      ? Number.parseInt(headingMatch[1], 10)
      : null;
  return { style, level: Number.isFinite(level) ? level : null };
}

export async function extractPlaybookWordStructure(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const documentXml = await zip.file("word/document.xml")?.async("text");
  if (!documentXml) throw new Error("The Word file does not contain a document body.");
  const stylesXml = (await zip.file("word/styles.xml")?.async("text")) ?? "";
  const styles = styleNames(stylesXml);
  const body = documentXml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/i)?.[1];
  if (!body) throw new Error("The Word document body could not be read.");

  const blocks = [];
  const sources = [];
  let paragraphIndex = 0;
  let tableIndex = 0;
  const blockRe = /<w:(p|tbl)\b[^>]*>[\s\S]*?<\/w:\1>/gi;
  let blockMatch;
  while ((blockMatch = blockRe.exec(body))) {
    const xml = blockMatch[0];
    if (blockMatch[1] === "p") {
      const text = textFromParagraph(xml);
      if (!text) continue;
      paragraphIndex += 1;
      const sourceRef = `P${paragraphIndex}`;
      const metadata = paragraphMetadata(xml, styles);
      sources.push({
        id: sourceRef,
        kind: "paragraph",
        text,
        style: metadata.style,
        level: metadata.level,
      });
      blocks.push({ kind: "paragraph", sourceRef, text, ...metadata });
      continue;
    }

    tableIndex += 1;
    const rows = [];
    const rowRe = /<w:tr\b[^>]*>([\s\S]*?)<\/w:tr>/gi;
    let rowMatch;
    let rowIndex = 0;
    while ((rowMatch = rowRe.exec(xml))) {
      rowIndex += 1;
      const cells = [];
      const cellRe = /<w:tc\b[^>]*>([\s\S]*?)<\/w:tc>/gi;
      let cellMatch;
      let columnIndex = 0;
      while ((cellMatch = cellRe.exec(rowMatch[1]))) {
        columnIndex += 1;
        const paragraphs = [...cellMatch[1].matchAll(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/gi)]
          .map((item) => textFromParagraph(item[0]))
          .filter(Boolean);
        const text = paragraphs.join("\n").trim();
        const sourceRef = `T${tableIndex}R${rowIndex}C${columnIndex}`;
        cells.push({ sourceRef, text });
        if (text) {
          sources.push({
            id: sourceRef,
            kind: "table_cell",
            text,
            style: null,
            level: null,
            table: tableIndex,
            row: rowIndex,
            column: columnIndex,
          });
        }
      }
      if (cells.length) rows.push(cells);
    }
    if (rows.length) blocks.push({ kind: "table", index: tableIndex, rows });
  }

  const text = blocks
    .map((block) => {
      if (block.kind === "paragraph") {
        const prefix = block.level ? `${"#".repeat(Math.min(6, block.level))} ` : "";
        return `[${block.sourceRef}] ${prefix}${block.text}`;
      }
      return block.rows
        .map((row) => row.map((cell) => `[${cell.sourceRef}] ${cell.text}`).join(" | "))
        .join("\n");
    })
    .join("\n\n")
    .trim();

  if (!text) throw new Error("The Word playbook does not contain readable text.");
  return { format: "docx", blocks, sources, text };
}
