/**
 * B2 会话导出服务（B-B2-01 / P05-W22 K0111 适配）。
 *
 * 来源仓库：juscite-doc-worker-261205-v1.3.7（无许可文件 / NONE — 未授予复制权，见同目录 SOURCE.md，禁止改标为 MIT）
 * 原路径：out-tests/main/services/ai-assistant/conversationExportService.js（49–108）
 * 改了什么：
 *   - 移除来源 App DB（aiAssistantRepository）与 Electron 转换依赖，改为注入 `getCommittedMessagesWithRefs` / `listMessages` / `getConversation`
 *   - 新增 `assembleConversationMarkdown` 纯装配入口供 docs 导出路由 `POST /api/juscite-docs/export/conversation` 调用
 *   - 保留原失败清理半成品语义（`AbortSignal` 中断或写盘异常时不留半稿）
 */
import { randomUUID } from 'node:crypto';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, extname } from 'node:path';
import {
    MAX_CONVERSATION_EXPORT_CHARS,
    ConversationExportValidationError,
    buildConversationExportMarkdown,
    buildDefaultExportFileName,
    collectExportSections,
} from './conversationExportMarkdown.shared.js';

const EXTENSION_BY_FORMAT = {
    docx: '.docx',
    pdf: '.pdf',
    md: '.md',
};

function defaultToCitations(message) {
    const refs = Array.isArray(message?.refs) ? message.refs : (Array.isArray(message?.citations) ? message.citations : []);
    return refs.map((ref, idx) => ({
        marker: ref.marker || `[${idx + 1}]`,
        snippet: String(ref.snippet ?? ref.quote ?? ''),
        sourceType: String(ref.sourceType ?? 'material'),
        sourceLabel: ref.sourceLabel ?? ref.title ?? ref.sourceId ?? '材料引用',
        sourceId: ref.sourceId ?? null,
        bindingStatus: ref.bindingStatus ?? (ref.revision ? 'bound' : 'unverified'),
    }));
}

function defaultReadAnswerMarkdown(message) {
    return String(message?.answerMarkdown ?? message?.content ?? '');
}

/**
 * 装配会话为 Markdown 底稿（注入 sessions.getCommittedMessagesWithRefs 结果，零来源 DB 依赖）。
 */
export function assembleConversationMarkdown(input, deps = {}) {
    const signal = deps.signal;
    if (signal?.aborted) {
        throw Object.assign(new Error('导出已取消，未落半稿'), { code: 'export_cancelled', aborted: true });
    }
    const messages = Array.isArray(input.messages)
        ? input.messages
        : (typeof deps.listMessages === 'function' ? deps.listMessages(input.threadId) : []);
    const scope = input.scope === 'message' ? 'message' : 'conversation';
    const sections = collectExportSections(
        messages,
        scope,
        input.messageId,
        deps.toExportCitations ?? defaultToCitations,
        deps.readAnswerMarkdown ?? defaultReadAnswerMarkdown,
    );
    if (sections.length === 0) {
        throw new ConversationExportValidationError('会话没有可导出的回答内容');
    }
    if (signal?.aborted) {
        throw Object.assign(new Error('导出已取消，未落半稿'), { code: 'export_cancelled', aborted: true });
    }
    const title = String(input.title || input.docTitle || '会话底稿').trim() || '会话底稿';
    const assembled = buildConversationExportMarkdown({
        title,
        scope,
        caseName: input.caseName,
        exportedAtIso: new Date().toISOString(),
        sections,
        options: {
            includeSources: input.includeSources ?? true,
            includeThinkingTime: input.includeThinkingTime ?? false,
            maxChars: input.maxChars ?? MAX_CONVERSATION_EXPORT_CHARS,
        },
    });
    return {
        title,
        ...assembled,
        defaultFileName: buildDefaultExportFileName(title, new Date()),
    };
}

/**
 * 原 exportConversation 接口（薄换注入接口；转换失败不落盘、写盘失败清理半成品）。
 */
export async function exportConversation(input, deps = {}) {
    const conversation = typeof deps.getConversation === 'function'
        ? deps.getConversation({ caseId: input.caseId, conversationId: input.conversationId })
        : { title: input.docTitle || input.title || '会话底稿', status: 'active' };
    if (!conversation || conversation.status === 'deleted') {
        throw Object.assign(new Error('conversation_not_found'), { code: 'conversation_not_found', status: 404 });
    }
    const messages = typeof deps.listMessages === 'function'
        ? deps.listMessages({ caseId: input.caseId, conversationId: input.conversationId })
        : (Array.isArray(input.messages) ? input.messages : []);
    if (input.scope === 'message' && input.messageId && !messages.some((m) => m.id === input.messageId)) {
        throw Object.assign(new Error('message_not_found'), { code: 'message_not_found', status: 404 });
    }
    const assembled = assembleConversationMarkdown(
        {
            ...input,
            title: conversation.title,
            messages,
            caseName: typeof deps.resolveCaseName === 'function' ? deps.resolveCaseName(input.caseId) : undefined,
        },
        deps,
    );
    const expectedExtension = EXTENSION_BY_FORMAT[input.format];
    if (!expectedExtension || extname(String(input.targetPath || '')).toLowerCase() !== expectedExtension || !existsSync(dirname(input.targetPath))) {
        throw new ConversationExportValidationError('导出目标路径无效：请检查扩展名与目录是否存在');
    }
    let payload;
    if (input.format === 'md') {
        payload = Buffer.from(assembled.markdown, 'utf8');
    } else if (typeof deps.convertMarkdownToDocxBase64 === 'function') {
        const docxBase64 = await deps.convertMarkdownToDocxBase64(assembled.markdown, { profileId: 'report' });
        const docxBuffer = Buffer.from(docxBase64, 'base64');
        payload = input.format === 'pdf' && typeof deps.renderDocxToPdf === 'function'
            ? await deps.renderDocxToPdf(docxBuffer)
            : docxBuffer;
    } else {
        throw new ConversationExportValidationError('未注入文档格式转换器');
    }
    if (deps.signal?.aborted) {
        throw Object.assign(new Error('导出已取消，未落半稿'), { code: 'export_cancelled', aborted: true });
    }
    // P06-W53（A0980）：修复原写失败 rm 旧目标风险——
    // 1) 同名已存在且未显式 confirmOverwrite 时直接具名拒覆盖（旧文件逐字不变）；
    // 2) 先写同目录临时文件，写失败/取消只删本次临时文件，绝不 rm 旧目标；
    // 3) 写入且未取消后原子 rename。
    if (existsSync(input.targetPath) && input.confirmOverwrite !== true && input.allowOverwrite !== true) {
        throw Object.assign(new Error('导出目标文件已存在，未覆盖旧文件，请明确确认替换'), { code: 'export_target_exists', status: 409 });
    }
    const tmpPath = `${input.targetPath}.${randomUUID()}.tmp`;
    try {
        if (typeof deps.writeFile === 'function') {
            await deps.writeFile(tmpPath, payload);
        } else {
            writeFileSync(tmpPath, payload);
        }
        if (deps.signal?.aborted) {
            throw Object.assign(new Error('导出已取消，未落半稿'), { code: 'export_cancelled', aborted: true });
        }
        renameSync(tmpPath, input.targetPath);
    } catch (error) {
        if (existsSync(tmpPath)) {
            try { rmSync(tmpPath, { force: true }); } catch { /* 清理临时文件失败不掩盖原始错误 */ }
        }
        throw error;
    }
    return {
        savedPath: input.targetPath,
        format: input.format,
        bytes: payload.length,
        sectionCount: assembled.sectionCount,
        charCount: assembled.charCount,
        defaultFileName: assembled.defaultFileName,
    };
}
