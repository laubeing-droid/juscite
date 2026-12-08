/**
 * 视觉判读就绪判定（纯函数，spec-图片摄取与视觉语义「门禁路线 B」）。
 *
 * 只回答一件事：这次能不能把画面发往云端模型。四项条件缺一不可——
 * 已启用模型（config 非空）+ 密钥非空 + 能力标记为真（「测试连接」探测写入）+ 该模型未被记为拒图。
 *
 * 放在 `.shared.ts` 是为了让判定能被 `node --test` 直测（不 import electron / db）；
 * `frameVision.checkFrameChatParseAvailable` 只做取值转发。
 * 图片（jobOcr）与视频（videoDigestService）都只认它：门控不出现第二份真相。
 */
export function evaluateVisionGate(config, rejectedModelName) {
    if (!config)
        return { ok: false, reason: '未启用任何模型' };
    if (!config.apiKey)
        return { ok: false, reason: '模型未配置 API 密钥' };
    // 「能不能看图」是模型属性，不是产品偏好，也不由用户填写：写入源只有带图探测
    // 两处（「测试连接」常规探测 + 启动时的存量补探测，见 visionProbeBackfill）。
    // 标记为假 = 端点不接受图片（或尚未探测过），调用方零请求退纯 OCR。
    if (config.supportsMultimodal !== true) {
        return { ok: false, reason: '模型未判定支持图片输入' };
    }
    // 能力判定放在拒图记忆之前：标记为假根本不会发请求，也就不该留下拒图记录
    if (rejectedModelName !== null && rejectedModelName === config.modelName) {
        return { ok: false, reason: '当前模型不接受图片输入' };
    }
    return { ok: true };
}
