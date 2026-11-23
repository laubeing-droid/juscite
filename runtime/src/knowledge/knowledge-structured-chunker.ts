/**
 * Heading marker parser (survivor of the retired knowledge-base structured
 * chunker, 2026-11-24 #120): heading-aware legal sectioning markers
 * (markdown headings, 第X编/章/节/条, 裁判文书 markers, numbered clauses).
 * Kept only for attachments/document-map.ts structural anchors.
 */

export function parseHeadingMarker(line: string): { level: number; label: string; articleNumber?: string } | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const markdown = /^(#{1,6})\s+(.+)$/.exec(trimmed);
  if (markdown) return { level: markdown[1]!.length, label: markdown[2]!.trim() };
  const chineseLegal = /^第([零〇一二三四五六七八九十百千万两\d]+)(编|章|节|条)(之[零〇一二三四五六七八九十百千万两\d]+)?\s*(.*)$/.exec(trimmed);
  if (chineseLegal) {
    const unit = chineseLegal[2]!;
    const articleNumber = unit === '条' ? `第${chineseLegal[1]}条${chineseLegal[3] ?? ''}` : undefined;
    const level = unit === '编' ? 1 : unit === '章' ? 2 : unit === '节' ? 3 : 4;
    const suffix = chineseLegal[4]?.trim();
    return {
      level,
      label: [articleNumber ?? `第${chineseLegal[1]}${unit}${chineseLegal[3] ?? ''}`, suffix].filter(Boolean).join(' '),
      ...(articleNumber ? { articleNumber } : {}),
    };
  }
  if (/^(本院认为|本院查明|经审理查明|诉讼请求|事实和理由|争议焦点|裁判理由|裁判结果|判决如下|裁定如下|判决结果|裁定结果)[：:]?$/.test(trimmed)) {
    return { level: 2, label: trimmed.replace(/[：:]$/, '') };
  }
  const chineseNumbered = /^([一二三四五六七八九十百]+)、\s*(.+)$/.exec(trimmed);
  if (chineseNumbered) return { level: 2, label: `${chineseNumbered[1]}、${chineseNumbered[2]}` };
  const arabicNumbered = /^(\d{1,3})[.、]\s*(.+)$/.exec(trimmed);
  if (arabicNumbered) return { level: 2, label: `${arabicNumbered[1]}. ${arabicNumbered[2]}` };
  return null;
}
