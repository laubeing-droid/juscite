/**
 * case-access-ref `backend/src/modules/drive/drive.files.service.ts` 的 ES 模块适配副本
 * （P11-W05；AGPL-3.0，LICENSE.txt 随本目录；来源与适配范围见 SOURCE.md）。
 *
 * 保留原件 `copy` 方法：目标唯一文件名去重（copyName 序号 + reserved）、源读取校验和、
 * copyThenCommit 存储补偿、落库后逐件记录活动并索引版本。原 PG/对象存储/权限/活动
 * 接口换成本仓注入的回调（repository/policy/activity/storage/effects）；未采用的
 * Drive 应用与上传/预览等方法不在此挂载。
 */
import crypto from "node:crypto";
import path from "node:path";

export class DriveError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = "DriveError";
    this.status = status;
    this.code = code || "drive_error";
  }
}

export function checksum(content) {
  return crypto.createHash("sha256").update(Buffer.from(content)).digest("hex");
}

/** Prism drive.helpers.ts copyName 同法：sequence 0 原名，其后 `stem (n).ext`。 */
export function copyName(name, sequence) {
  if (sequence === 0) return name;
  const extension = path.extname(name);
  const stem = extension ? path.basename(name, extension) : name;
  return `${stem} (${sequence})${extension}`;
}

export class DriveFilesService {
  constructor({ repository, policy, activity, storage, effects } = {}) {
    if (!repository || !policy || !activity || !storage) throw new Error("DriveFilesService 依赖未接线");
    this.repository = repository;
    this.policy = policy;
    this.activity = activity;
    this.storage = storage;
    this.effects = effects || { indexVersion: async () => {} };
  }

  /** 原件 copy 全方法保留：校验目标范围与源可读 → 逐件去重名 → copyThenCommit → 活动/索引。 */
  async copy(actor, input) {
    if (!input || !Array.isArray(input.fileIds) || input.fileIds.length === 0) {
      throw new DriveError(400, "file_ids is required", "file_ids_required");
    }
    await this.policy.scope(actor, input.targetWorkspaceId, "write");
    await this.policy.folderInScope(actor, input.targetFolderId, input.targetWorkspaceId, "write");
    const sources = await Promise.all(
      input.fileIds.map((fileId) => this.policy.file(actor, fileId, "read")),
    );
    const reserved = new Set();
    const records = [];
    for (const source of sources) {
      const name = await this.uniqueFileName(
        actor.userId,
        input.targetWorkspaceId,
        input.targetFolderId,
        source.name,
        reserved,
      );
      reserved.add(name);
      const id = crypto.randomUUID();
      records.push({
        id,
        sourceFileId: source.id,
        sourceChecksum: source.checksum ?? source.hash ?? "",
        userId: actor.userId,
        workspaceId: input.targetWorkspaceId,
        folderId: input.targetFolderId ?? null,
        name,
        description: source.description ?? "",
        storagePath: [input.targetFolderId, name].filter((v) => v !== null && v !== undefined && v !== "").join("/") || name,
        sizeBytes: source.sizeBytes ?? 0,
        mimeType: source.mimeType ?? "application/octet-stream",
        extension: source.extension ?? path.extname(name).toLowerCase(),
        checksum: source.checksum ?? source.hash ?? "",
        isPrimary: true,
      });
    }
    const copies = records.map((record, index) => ({
      sourceRef: sources[index].storagePath,
      destinationRef: record.storagePath,
    }));
    const created = await this.storage.copyThenCommit(
      `drive-copy:${crypto
        .createHash("sha256")
        .update(records.map(({ id }) => id).join(":"))
        .digest("hex")}`,
      copies,
      (operation) =>
        this.repository.createCopies({
          userId: actor.userId,
          workspaceId: input.targetWorkspaceId,
          files: records,
          operation,
        }),
    );
    for (const [index, item] of created.entries()) {
      const source = sources[index];
      if (!source) continue;
      await this.activity.recordFile(item.file.id, actor.userId, "copy", {
        copied_from: source.id,
      });
      await this.effects.indexVersion(item.file.id, item.version?.id ?? "", actor.userId, source.checksum ?? null);
    }
    await this.activity.recordWorkspace(
      input.targetWorkspaceId,
      actor.userId,
      "files_copied",
      undefined,
      { count: created.length },
    );
    return created.map(({ file }) => file);
  }

  async uniqueFileName(userId, workspaceId, folderId, requested, reserved = new Set()) {
    for (let sequence = 0; sequence < 10_000; sequence += 1) {
      const candidate = copyName(requested, sequence);
      if (
        !reserved.has(candidate) &&
        !(await this.repository.fileNameExists({ userId, workspaceId, folderId, name: candidate }))
      ) {
        return candidate;
      }
    }
    throw new DriveError(409, "Unable to generate a unique file name", "unique_name_exhausted");
  }
}
