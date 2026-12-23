/** DocContext DocumentServiceError 等价：status 进 error.docsStatus（docs apiRoute 同读法）。 */
const serviceError = (errorFactory, status, message) => errorFactory(status, message)

export class DocumentContextService {
  /**
   * @param {{ repository: {
   *   findDocumentById: (id: string) => Promise<object | undefined>,
   *   listContextFiles: (documentId: string) => Promise<Array<object>>,
   *   addContextFile: (documentId: string, contextDocumentId: string) => Promise<{ created: boolean, row: object }>,
   *   removeContextFile: (documentId: string, contextFileId: string) => Promise<boolean>,
   *   assertDocumentActionAllowed: (documentId: string, actor: object, action: string) => Promise<void>,
   * }, errorFactory: (status: number, message: string) => Error}} ports
   *   构造函数显式注入端口（本包适配；原件默认 new DocumentsRepository()）。
   */
  constructor({ repository, errorFactory }) {
    this.repository = repository
    this.errorFactory = errorFactory
  }

  /** DocContext private canRead 原语义：action allowed 则 true；权限类错误（name 标记）
   * 返回 false，其余原样抛。 */
  async canRead(actor, documentId) {
    try {
      await this.repository.assertDocumentActionAllowed(documentId, actor, 'read_document')
      return true
    } catch (error) {
      if (error && error.name === 'DocumentPermissionError') return false
      throw error
    }
  }

  async readableContextRows(actor, documentId) {
    const rows = await this.repository.listContextFiles(documentId)
    const readable = []
    for (const row of rows) {
      if (await this.canRead(actor, row.contextDocumentId)) readable.push(row)
    }
    return readable
  }

  async requireTarget(actor, documentId, write) {
    const document = await this.repository.findDocumentById(documentId)
    if (!document) throw serviceError(this.errorFactory, 404, 'Document not found')
    await this.repository.assertDocumentActionAllowed(
      documentId,
      actor,
      write ? 'edit_document' : 'read_document',
    )
  }

  /** DocContext list 原语义（只回双边可读的上下文行）。listContexts 为施工单点名入口名。 */
  async list(actor, documentId) {
    await this.requireTarget(actor, documentId, false)
    const readable = await this.readableContextRows(actor, documentId)
    return readable.map((row) => ({
      id: row.id,
      context_document_id: row.contextDocumentId,
      filename: row.filename,
      file_type: row.fileType,
      created_at: row.createdAt,
    }))
  }

  async listContexts(actor, documentId) {
    return this.list(actor, documentId)
  }

  /** DocContext add 原语义：自引用 400 具名；目标 404；上下文文书不可读 404；
   * 幂等挂载（created=false 回 200）。 */
  async add(actor, documentId, contextDocumentId) {
    if (documentId === contextDocumentId) {
      throw serviceError(this.errorFactory, 400, 'A document cannot be its own context file')
    }
    await this.requireTarget(actor, documentId, true)
    const contextDocument = await this.repository.findDocumentById(contextDocumentId)
    if (!contextDocument || !(await this.canRead(actor, contextDocument.id))) {
      throw serviceError(this.errorFactory, 404, 'Context document not found')
    }
    const result = await this.repository.addContextFile(documentId, contextDocumentId)
    return {
      status: result.created ? 201 : 200,
      body: {
        id: result.row.id,
        context_document_id: result.row.contextDocumentId,
        filename: contextDocument.filename,
        file_type: contextDocument.fileType,
        created_at: result.row.createdAt,
      },
    }
  }

  /** DocContext remove 原语义：只删单条关系；源文书不受影响。 */
  async remove(actor, documentId, contextFileId) {
    await this.requireTarget(actor, documentId, true)
    if (!(await this.repository.removeContextFile(documentId, contextFileId))) {
      throw serviceError(this.errorFactory, 404, 'Context file not found')
    }
  }

  /** DocContext readableRows 原语义：AI 上下文组装面（只给可读行）。 */
  async readableRows(actor, documentId) {
    await this.requireTarget(actor, documentId, false)
    return this.readableContextRows(actor, documentId)
  }
}
