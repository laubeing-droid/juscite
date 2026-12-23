/**
 * 零改动断言（Story fmt-1-3；AD-7 / SM-C1）
 *
 * 「除清理清单外零差异」的自动化断言载体：服务层写盘前用 mammoth 读回
 * 原件 / 副本的 raw text，按文档序做**流式差异对齐**——双指针逐字符同步
 * 推进，遇差异即要求由清理清单（applied，段号序）的下一项 before 就地解释；
 * 收尾双向校验：两侧都到达末尾、且清单各项（非空 before）全部落实。
 *
 * 为什么放弃「游标剔除 + 全等比对」（2026-10-09 重写）：before（如 "1." /
 * "（一）"）在全文多处重复时，游标贪心 indexOf 会把「第 N 段的删除」错配到
 * 更靠前的同名前缀上（未清理段落的前缀被误当差异基准），合法产物被误拒——
 * 实测报告文档（"1." 出现 27 处、仅 10 处入清单）复现 6 连败，错配后
 * 两端总删除字符数恰好相等，出现「预期长度 8047 == 实际长度 8047 但内容
 * 不同」的假阳性。流式对齐只在真实差异点消费清单项，天然免疫该错配。
 *
 * 判定语义（文本层可检验上限）：
 * - 副本与原件在任意差异点：必须能被清单下一项 before 解释（防清单外改动）；
 * - 清单同一 before 多处重复时按「存在一致删除方案」判定（文本层无法反推
 *   删除归属；该宽容度与旧实现同档，且修复了旧实现误拒正确归属的问题）；
 * - 清单项（非空 before）未被复制差异全部消费 → 失败（防「声称删而未删」）；
 * - 空 before 项不参与消费；applied 乱序传入按段号稳定排序（引擎处理序 =
 *   body 段序）；同段多 before 依传入相对顺序消费。
 *
 * 纯模块纪律：不 import electron / fs / path，可被 node:test 直接加载。
 */
/** 从 `第 N 段` location 提取段落序号（无法解析时排最后，保持稳定序） */
function paragraphNumberOf(location) {
    const m = /第\s*(\d+)\s*段/.exec(location);
    return m ? Number(m[1]) : Number.MAX_SAFE_INTEGER;
}
/** 位置上下文（各取 span 字符） */
function context(text, at, span = 30) {
    return text.slice(Math.max(0, at - span), at + span).replace(/\n/g, '⏎');
}
/**
 * 流式差异对齐：copyText 必须与「原件按清单删除」的任一相容方案逐字符吻合，
 * 否则返回差异描述。失败即调用方拒绝落盘（不产半个文件）。
 */
export function assertTextZeroChange(originalText, copyText, applied) {
    // 按文档序消费（与引擎处理顺序一致：body 段序）；空 before 无文本差异，不参与
    const ordered = applied
        .slice()
        .sort((a, b) => paragraphNumberOf(a.location) - paragraphNumberOf(b.location))
        .filter((item) => item.before !== '');
    const lengths = `（原件长度 ${originalText.length}，副本长度 ${copyText.length}）`;
    let i = 0;
    let j = 0;
    let k = 0;
    while (i < originalText.length && j < copyText.length) {
        if (originalText[i] === copyText[j]) {
            i++;
            j++;
            continue;
        }
        // 差异点：必须由清单下一项在原件侧就地解释（删除 before）
        const next = ordered[k];
        if (next && originalText.startsWith(next.before, i)) {
            i += next.before.length;
            k++;
            continue;
        }
        return {
            ok: false,
            message: `副本文本与预期差异（原件第 ${i} 字符 / 副本第 ${j} 字符处）：` +
                (next
                    ? `预期依清单删除「${next.before}」@${next.location}`
                    : '预期无更多清单项') +
                `，实际副本为「${context(copyText, j)}」，该处原件为「${context(originalText, i)}」` +
                lengths
        };
    }
    // 尾部：原件剩余只允许全部由清单解释（如文末空段删除）
    while (i < originalText.length) {
        const next = ordered[k];
        if (next && originalText.startsWith(next.before, i)) {
            i += next.before.length;
            k++;
            continue;
        }
        return {
            ok: false,
            message: `副本文本与预期差异（副本已到末尾、原件第 ${i} 字符起仍有剩余）：` +
                (next
                    ? `预期依清单删除「${next.before}」@${next.location}`
                    : '预期无更多清单项') +
                `，实际原件剩余为「${context(originalText, i)}」` +
                lengths
        };
    }
    if (j < copyText.length) {
        return {
            ok: false,
            message: `副本文本与预期差异（副本第 ${j} 字符起多出内容）：预期副本此处应到达末尾，` +
                `实际为「${context(copyText, j)}」` +
                lengths
        };
    }
    if (k < ordered.length) {
        return {
            ok: false,
            message: `副本文本与预期差异：预期清单项「${ordered[k].before}」@${ordered[k].location} 应产生删除，` +
                `实际副本未见对应差异` +
                lengths
        };
    }
    return { ok: true };
}
