/**
 * v0.3 笔记空间 API 错误（T1-c）：TRPC code + GP 文案终版逐字。
 *
 * 文案真源 = `v0.3-笔记重构-用户可见文案终版-GP-20261029.md` §2/§3（GX 974：
 * 错误码 24 条以 GP 文案文件为真源）；改动先改 GP 文件再同步这里。
 * `cause` 只进日志：服务层内部异常一律包成 NOTE_ERROR.saveFailed，原始错误不外泄。
 */
export class NoteApiError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'NoteApiError';
    }
}
/** GP §2 错误码表逐字（渲染层 noteErrorMessage(code, message?) 优先用 message） */
export const NOTE_ERROR = {
    titleTooLong: () => new NoteApiError('BAD_REQUEST', '笔记标题不能超过 100 个字。'),
    notebookNameEmpty: () => new NoteApiError('BAD_REQUEST', '请输入笔记本名称。'),
    notebookNameTooLong: () => new NoteApiError('BAD_REQUEST', '笔记本名称不能超过 50 个字。'),
    /** GP 文案终版 v1.2 §2 逐字（GX seq=1319/1323；trim 后、大小写不敏感） */
    duplicateName: () => new NoteApiError('DUPLICATE_NAME', '已经有同名文件夹，请换一个名字。'),
    contentInvalid: () => new NoteApiError('BAD_REQUEST', '笔记内容格式不正确，这次没有保存。你的文字还留在本机，可以再试一次。'),
    contentTooLong: () => new NoteApiError('BAD_REQUEST', '这篇笔记太长了，最多约 20 万字。请拆成几篇再保存。'),
    nothingToSave: () => new NoteApiError('BAD_REQUEST', '没有需要保存的内容。'),
    deleteNeedsDestination: () => new NoteApiError('BAD_REQUEST', '删除笔记本前，请先选择这些笔记的去向。'),
    moveTargetInvalid: () => new NoteApiError('BAD_REQUEST', '这个笔记本不能用，请重新选择。'),
    noteGone: () => new NoteApiError('NOT_FOUND', '这篇笔记已被删除。'),
    notebookGone: () => new NoteApiError('NOT_FOUND', '这个笔记本已不存在，请重新选择。'),
    inboxLocked: () => new NoteApiError('CONFLICT', '收件箱不能删除或改名。'),
    caseNotebookLocked: () => new NoteApiError('CONFLICT', '案件笔记本由系统维护，不能删除或改名。'),
    /** GP §3 横幅正文（TRPC message 带正文串；标题由 UI 按常量渲染） */
    saveConflict: () => new NoteApiError('PRECONDITION_FAILED', '为避免互相覆盖，这次改动先留在本机，笔记里已有的内容没有被改掉。'),
    saveFailed: () => new NoteApiError('INTERNAL_SERVER_ERROR', '笔记保存失败，你的文字已留在本机。请稍后重试。')
};
