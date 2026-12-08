/**
 * ffmpeg 缩放滤镜参数回归测试（2026-11-24 画面墙缩略图全挂事故）
 *
 * 事故：预览/缩略图提取带 `-vf scale=min(640,iw):-2`。filtergraph 语法里裸逗号
 * 是滤镜分隔符，`min(640,iw)` 被拦腰拆开，`iw):-2` 被当成滤镜名，ffmpeg 报
 * 「No such filter: 'iw):-2'（Filter not found）」，输出文件不落地——画面墙
 * 全部占位，而导出画面（不带 -vf）与拆解抽帧（fps=2，无逗号）幸免。
 *
 * 红线：maxWidth 缩放表达式必须整段单引号包裹后再进 filtergraph；
 * 改形状必须先在真机用同一份 ffmpeg 二进制复验（见 previewScaleVfOf 文档）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { previewScaleVfOf } from './videoFfmpeg.js';
describe('previewScaleVfOf', () => {
    it('缩放表达式整段单引号包裹（裸逗号会被 filtergraph 当成滤镜分隔符）', () => {
        assert.equal(previewScaleVfOf(640), "scale='min(640,iw)':-2");
        assert.equal(previewScaleVfOf(1280), "scale='min(1280,iw)':-2");
    });
    it('结构红线：引号成对闭合包住整个表达式，逗号不出引号', () => {
        for (const maxWidth of [1, 320, 640, 1280]) {
            const vf = previewScaleVfOf(maxWidth);
            assert.match(vf, /^scale='[^']*':-2$/);
            const expression = vf.replace(/^scale='/, '').replace(/':-2$/, '');
            assert.equal(expression, `min(${maxWidth},iw)`);
        }
    });
});
