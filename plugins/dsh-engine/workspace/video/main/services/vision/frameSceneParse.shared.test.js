/**
 * 判型输出归一测试（spec-图片摄取与视觉语义 2.1）。
 *
 * 这一层的职责是「模型说什么都不许把产物带崩」：semantic / presence 缺失、类型错、
 * 字符串冒充布尔，统统退成空缺/false，且**不许**把判型结果本身打成失败。
 * 判型失败（非法 JSON、缺 scene_type）仍按旧口径 `ok: false`。
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeFrameSceneOutput } from './frameSceneParse.shared.js';
const CHAT_RAW = {
    scene_type: 'chat',
    scene: '微信聊天',
    messages: [{ n: 1, avatar: 'left', bubble: 'white', align: 'left', text: '你好' }]
};
function okOf(raw) {
    const result = normalizeFrameSceneOutput(raw);
    assert.equal(result.ok, true, `期望判型成立，实际：${JSON.stringify(result)}`);
    return result;
}
describe('normalizeFrameSceneOutput · semantic', () => {
    it('正常字符串原样保留（三态都能给）', () => {
        for (const sceneType of ['chat', 'document', 'other']) {
            const result = okOf({
                scene_type: sceneType,
                scene: '描述',
                messages: sceneType === 'chat' ? CHAT_RAW.messages : [],
                blocks: sceneType === 'document' ? [{ kind: 'paragraph', text: '正文' }] : [],
                semantic: '一处建筑工地的现场照片，画面中间堆放钢筋'
            });
            assert.equal(result.semantic, '一处建筑工地的现场照片，画面中间堆放钢筋');
        }
    });
    it('缺失 / 非字符串 / 空白 → 不产语义（字段缺省，判型照旧成立）', () => {
        for (const semantic of [undefined, null, 42, {}, [], '', '   ']) {
            const result = okOf({ ...CHAT_RAW, ...(semantic === undefined ? {} : { semantic }) });
            assert.equal(result.semantic, undefined, `semantic=${JSON.stringify(semantic)} 应被丢弃`);
        }
    });
    it('超长说明按 200 字截断（不拒绝、不编造）', () => {
        const result = okOf({ ...CHAT_RAW, semantic: '甲'.repeat(260) });
        assert.equal(result.semantic?.length, 200);
    });
});
describe('normalizeFrameSceneOutput · presence', () => {
    it('四个键缺失 → 一律 false（字段不会缺省成 undefined）', () => {
        const result = okOf({ ...CHAT_RAW, presence: { seal: true } });
        assert.deepEqual(result.presence, {
            handwriting: false,
            seal: true,
            signature: false,
            chart: false
        });
    });
    it('全 false 仍保留对象（由投影层按「无命中」处理，不在这里抹掉）', () => {
        const result = okOf({
            ...CHAT_RAW,
            presence: { handwriting: false, seal: false, signature: false, chart: false }
        });
        assert.deepEqual(result.presence, {
            handwriting: false,
            seal: false,
            signature: false,
            chart: false
        });
    });
    it('非布尔一律按 false：字符串 "true" / 数字 1 / "yes" 都不做真值推断', () => {
        const result = okOf({
            ...CHAT_RAW,
            presence: { handwriting: 'true', seal: 1, signature: 'yes', chart: true }
        });
        assert.deepEqual(result.presence, {
            handwriting: false,
            seal: false,
            signature: false,
            chart: true
        });
    });
    it('presence 不是对象（数组/字符串/null）→ 不产标注，判型不受影响', () => {
        for (const presence of [undefined, null, 'seal', [true, true, true, true], 1]) {
            const result = okOf({ ...CHAT_RAW, ...(presence === undefined ? {} : { presence }) });
            assert.equal(result.presence, undefined, `presence=${JSON.stringify(presence)} 应被丢弃`);
        }
    });
});
describe('normalizeFrameSceneOutput · 畸形输入不抛', () => {
    it('非对象 / 缺合法 scene_type → ok:false（旧口径不变）', () => {
        for (const raw of [null, undefined, 'text', 42, [], {}, { scene_type: 'unknown' }]) {
            const result = normalizeFrameSceneOutput(raw);
            assert.equal(result.ok, false);
        }
    });
    it('chat 一条消息都没有 → 退成 other，但 semantic / presence 仍保留', () => {
        const result = okOf({
            scene_type: 'chat',
            scene: '空会话',
            messages: [],
            semantic: '一张空白聊天界面截图',
            presence: { seal: true }
        });
        assert.equal(result.sceneType, 'other');
        assert.equal(result.semantic, '一张空白聊天界面截图');
        assert.equal(result.presence?.seal, true);
    });
});
