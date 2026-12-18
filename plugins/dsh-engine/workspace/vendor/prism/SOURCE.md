# P11-W05 Prism 批量文件原语对照原件

来源仓库：case-access-ref（`<local>/1.法律工作区\竞品情报工作区\产品\juscite线\1-关注\case-access-ref\20261206_克隆\case-access-ref`，AGPL-3.0，全文见本目录 `LICENSE.txt`；来源根与 drive 目录未另列 NOTICE 或 AUTHOR）。
上游原件：`backend/src/modules/drive/drive.files.service.ts`（296 行）与 `backend/src/modules/drive/drive.folders.service.ts`（282 行）。
本目录 `.mjs` 为按施工单把这两个原件转 ES 模块的适配副本：剥除 TS 类型标注、把源 PG/对象存储/权限/活动记录接口换成 owner 注入的回调（repository/policy/activity/storage），保留 `copy`（唯一名与 `copyName` 序号、源校验和、copy-then-commit 及活动记录）与 `moveItems/deleteItems`（目标唯一名、目录环检测、全树授权、存储删除补偿 `deleteItemsWithStorageOperation` + `reconcileDelete` 可见）。不新增 Drive 应用，不建第二存储；业务适配入口是 `plugins/dsh-engine/workspace/files-batch.js`。发布或联网提供服务前须核对 AGPL 源码提供义务或另获授权。
