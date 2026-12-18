/**
 * case-access-ref `backend/src/modules/drive/drive.folders.service.ts` 的 ES 模块适配副本
 * （P11-W05；AGPL-3.0，LICENSE.txt 随本目录；来源与适配范围见 SOURCE.md）。
 *
 * 保留原件 `moveItems` / `deleteItems` 完整方法：目录环检测（folderMoveIsAcyclic）、
 * 全树写权限（authorizeTree）、唯一名去重、deleteItemsWithStorageOperation +
 * storage.reconcileDelete 补偿可见。原权限与 metadata 接口按当前 owner 注入回调适配，
 * 不复制源权限系统；未采用的 Drive 应用/list/create/update 不在此挂载。
 */
import crypto from "node:crypto";
import { DriveError, copyName } from "./drive.files.service.mjs";

export class DriveFoldersService {
  constructor({ folders, files, policy, activity, storage } = {}) {
    if (!folders || !files || !policy || !activity || !storage) throw new Error("DriveFoldersService 依赖未接线");
    this.folders = folders;
    this.files = files;
    this.policy = policy;
    this.activity = activity;
    this.storage = storage;
  }

  async moveItems(actor, input) {
    if (!input || ((!input.fileIds || input.fileIds.length === 0) && (!input.folderIds || input.folderIds.length === 0))) {
      throw new DriveError(400, "No items to move", "no_items");
    }
    const fileIds = input.fileIds || [];
    const folderIds = input.folderIds || [];
    await this.policy.scope(actor, input.targetWorkspaceId, "write");
    await this.policy.folderInScope(actor, input.targetFolderId, input.targetWorkspaceId, "write");
    const files = await Promise.all(fileIds.map((fileId) => this.policy.file(actor, fileId, "write")));
    const folders = await Promise.all(folderIds.map((folderId) => this.policy.folder(actor, folderId, "write")));
    for (const folder of folders) {
      await this.authorizeTree(actor, folder.id);
      if (!(await this.folders.folderMoveIsAcyclic(folder.id, input.targetFolderId))) {
        throw new DriveError(400, "Cannot move a folder into itself or a descendant", "move_into_descendant");
      }
      if (
        await this.folders.folderNameExists({
          userId: actor.userId,
          workspaceId: input.targetWorkspaceId,
          parentFolderId: input.targetFolderId,
          name: folder.name,
          excludeFolderId: folder.id,
        })
      ) {
        throw new DriveError(409, "A folder with this name already exists", "folder_name_exists");
      }
    }
    const reserved = new Set();
    const moves = [];
    for (const file of files) {
      const name = await this.uniqueFileName(
        actor.userId,
        input.targetWorkspaceId,
        input.targetFolderId,
        file.name,
        reserved,
      );
      reserved.add(name);
      moves.push({
        fileId: file.id,
        name,
        targetWorkspaceId: input.targetWorkspaceId,
        targetFolderId: input.targetFolderId,
        targetOwnerId: input.targetWorkspaceId ? file.userId : actor.userId,
      });
    }
    const result = await this.files.moveItems({
      userId: actor.userId,
      files: moves,
      folders: folders.map((folder) => ({
        folderId: folder.id,
        targetWorkspaceId: input.targetWorkspaceId,
        targetFolderId: input.targetFolderId,
        targetOwnerId: input.targetWorkspaceId ? folder.userId : actor.userId,
      })),
    });
    await this.recordMoves(actor, files, folders, result.files, input.targetWorkspaceId);
    return result;
  }

  async deleteItems(actor, input) {
    const fileIds = input?.fileIds || [];
    const folderIds = input?.folderIds || [];
    if (fileIds.length === 0 && folderIds.length === 0) {
      throw new DriveError(400, "No items to delete", "no_items");
    }
    await Promise.all(fileIds.map((fileId) => this.policy.file(actor, fileId, "write")));
    for (const folderId of folderIds) {
      await this.policy.folder(actor, folderId, "write");
      await this.authorizeTree(actor, folderId);
    }
    const result = await this.files.deleteItemsWithStorageOperation({
      ...input,
      userId: actor.userId,
      idempotencyKey: `drive-delete-items:${crypto.randomUUID()}`,
    });
    const compensation = await this.storage.reconcileDelete(result.storageOperationId);
    return {
      filesDeleted: result.filesDeleted,
      foldersDeleted: result.foldersDeleted,
      ...(compensation ? { compensation } : {}),
      ...(result.failed ? { failed: result.failed } : {}),
    };
  }

  async authorizeTree(actor, folderId) {
    const folderIds = await this.folders.collectFolderTree(folderId);
    const files = await this.folders.listFilesInFolders(folderIds);
    await Promise.all([
      ...folderIds.map((id) => this.policy.folder(actor, id, "write")),
      ...files.map((file) => this.policy.file(actor, file.id, "write")),
    ]);
  }

  async uniqueFileName(userId, workspaceId, folderId, requested, reserved) {
    for (let sequence = 0; sequence < 10_000; sequence += 1) {
      const candidate = copyName(requested, sequence);
      if (
        !reserved.has(candidate) &&
        !(await this.files.fileNameExists({
          userId,
          workspaceId,
          folderId,
          name: candidate,
        }))
      ) {
        return candidate;
      }
    }
    throw new DriveError(409, "Unable to generate a unique file name", "unique_name_exhausted");
  }

  async recordMoves(actor, sources, folders, moved, targetWorkspaceId) {
    for (const [index, file] of sources.entries()) {
      const target = moved[index];
      await this.activity.recordFile(file.id, actor.userId, "move", {
        target_folder_id: target?.folderId ?? null,
        target_workspace_id: targetWorkspaceId,
      });
      await this.activity.recordWorkspace(file.workspaceId, actor.userId, "file_moved_out", {
        type: "file",
        id: file.id,
        name: file.name,
      });
      await this.activity.recordWorkspace(targetWorkspaceId, actor.userId, "file_moved_in", {
        type: "file",
        id: file.id,
        name: target?.name ?? file.name,
      });
    }
    for (const folder of folders) {
      await this.activity.recordWorkspace(folder.workspaceId, actor.userId, "folder_moved_out", {
        type: "folder",
        id: folder.id,
        name: folder.name,
      });
      await this.activity.recordWorkspace(targetWorkspaceId, actor.userId, "folder_moved_in", {
        type: "folder",
        id: folder.id,
        name: folder.name,
      });
    }
  }
}
