/**
 * 提示词单源回归测试（视频精简版拆分）。
 *
 * 这一层的职责是「精简只许删死字段，不许动验收资产」：
 * - 全量版是 V0 验证版（scene_type 37/37、B 组 97.8%），evidence / semantic / presence
 *   等图片摄取消费的产出要求必须原样在；
 * - 精简版规则段必须是全量版的逐行子集（只删不改），删掉的行只许是视频不消费的
 *   scene 描述 / evidence / semantic / presence 相关行；
 * - 精简版输出示例只许含视频链路消费的字段（toVlmMessage 白名单 + toCachedStructured 三件）。
 *
 * 全量版与 probe-doc-scene/lib-doc-prompt.mjs 的逐字一致性由探针脚本断言（跨目录资产，
 * 不进编译产物）；这里只守两版之间的拆分纪律。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FRAME_SCENE_SYSTEM_PROMPT, FRAME_SCENE_VIDEO_PROMPT } from './frameScenePrompt.shared.js';
const FORMAT_MARK = '【输出格式】';
function rulesOf(prompt) {
    const idx = prompt.indexOf(FORMAT_MARK);
    assert.ok(idx > 0, '提示词必须含【输出格式】分段');
    return prompt.slice(0, idx);
}
function nonEmptyLines(text) {
    return text.split('\n').filter((line) => line.trim().length > 0);
}
describe('FRAME_SCENE_SYSTEM_PROMPT · 全量版验收资产', () => {
    it('三态判型与聊天/文档核心规则仍在', () => {
        for (const anchor of [
            '【第 0 步：判断 scene_type，三选一】',
            '【第 1 步：scene_type = "chat" 时，逐条整理消息】',
            '【最容易错的地方，必须照做】',
            '不要用颜色推断方向',
            '先找到头像，再决定 align',
            '【第 2 步：scene_type = "document" 时，按从上到下整理版面块 blocks】',
            '用 0~1000 的千分比坐标'
        ]) {
            assert.ok(FRAME_SCENE_SYSTEM_PROMPT.includes(anchor), `全量版缺核心规则：${anchor}`);
        }
    });
    it('图片摄取消费的附加层产出要求仍在（scene/evidence/semantic/presence）', () => {
        for (const anchor of [
            'scene 用你自己的话描述这一屏是什么',
            '5. evidence：',
            '【第 3 步：不管哪一型，都要给 semantic 与 presence】',
            'handwriting',
            'seal',
            'signature',
            'chart'
        ]) {
            assert.ok(FRAME_SCENE_SYSTEM_PROMPT.includes(anchor), `全量版缺附加层要求：${anchor}`);
        }
        // 输出示例也带全字段（图片侧归一与展示依赖）
        assert.ok(FRAME_SCENE_SYSTEM_PROMPT.includes('"evidence":'));
        assert.ok(FRAME_SCENE_SYSTEM_PROMPT.includes('"semantic":'));
        assert.ok(FRAME_SCENE_SYSTEM_PROMPT.includes('"presence":'));
    });
});
describe('FRAME_SCENE_VIDEO_PROMPT · 只删不改', () => {
    it('规则段每一行都逐字来自全量版（不许改写任何保留行）', () => {
        const fullLines = new Set(nonEmptyLines(rulesOf(FRAME_SCENE_SYSTEM_PROMPT)));
        for (const line of nonEmptyLines(rulesOf(FRAME_SCENE_VIDEO_PROMPT))) {
            assert.ok(fullLines.has(line), `精简版改写了保留行：${line}`);
        }
    });
    it('删掉的行只许是视频不消费的死字段相关行', () => {
        const slimLines = new Set(nonEmptyLines(rulesOf(FRAME_SCENE_VIDEO_PROMPT)));
        const deadMarkers = [
            'scene 用你自己的话',
            'evidence',
            '第 3 步',
            'semantic',
            'presence',
            'handwriting',
            'signature',
            '只描述你看到',
            '不要抄录',
            '如果画面是图表',
            '看不清时就说',
            '痕迹'
        ];
        const removed = nonEmptyLines(rulesOf(FRAME_SCENE_SYSTEM_PROMPT)).filter((line) => !slimLines.has(line));
        assert.ok(removed.length > 0, '精简版必须真的删了东西');
        for (const line of removed) {
            assert.ok(deadMarkers.some((marker) => line.includes(marker)), `精简版删了不该删的行：${line}`);
        }
    });
    it('核心判型与视觉事实锚点两版一致', () => {
        for (const anchor of [
            '【第 0 步：判断 scene_type，三选一】',
            '拿不准时输出 "other"',
            '【第 1 步：scene_type = "chat" 时，逐条整理消息】',
            '【最容易错的地方，必须照做】',
            '不要用颜色推断方向',
            '先找到头像，再决定 align',
            '3. type 取值：text / image / file / voice / video / transfer / card / sticker / time / system。',
            '【第 2 步：scene_type = "document" 时，按从上到下整理版面块 blocks】',
            '用 0~1000 的千分比坐标',
            '每行列数与表头一致，空单元格填 ""'
        ]) {
            assert.ok(FRAME_SCENE_VIDEO_PROMPT.includes(anchor), `精简版缺核心锚点：${anchor}`);
        }
    });
    it('不再要求产出任何死字段（规则段与示例都不许出现）', () => {
        for (const dead of ['evidence', 'semantic', 'presence', 'scene 用你自己的话', '【第 3 步']) {
            assert.ok(!FRAME_SCENE_VIDEO_PROMPT.includes(dead), `精简版仍含死字段要求：${dead}`);
        }
        // "scene" 单独作为输出键也不许出现（scene_type 是合法键，用引号包裹区分）
        assert.ok(!FRAME_SCENE_VIDEO_PROMPT.includes('"scene":'));
    });
});
describe('FRAME_SCENE_VIDEO_PROMPT · 输出示例形状', () => {
    it('chat 示例是合法 JSON，且只含视频消费的字段', () => {
        const example = FRAME_SCENE_VIDEO_PROMPT.split('\n').find((line) => line.startsWith('{"scene_type":"chat"'));
        assert.ok(example, '精简版必须有 chat 输出示例');
        const parsed = JSON.parse(example);
        assert.deepEqual(Object.keys(parsed).sort(), ['blocks', 'messages', 'scene_type']);
        assert.deepEqual(Object.keys(parsed.messages[0]).sort(), [
            'align',
            'avatar',
            'bubble',
            'n',
            'text',
            'type'
        ]);
    });
    it('document / other 示例不带 scene/semantic/presence/evidence', () => {
        for (const prefix of ['{"scene_type":"document"', '{"scene_type":"other"']) {
            const example = FRAME_SCENE_VIDEO_PROMPT.split('\n').find((line) => line.startsWith(prefix));
            assert.ok(example, `精简版必须有 ${prefix} 输出示例`);
            for (const dead of ['"scene":', '"semantic":', '"presence":', '"evidence":']) {
                assert.ok(!example.includes(dead), `${prefix} 示例仍含死字段：${dead}`);
            }
        }
    });
});
