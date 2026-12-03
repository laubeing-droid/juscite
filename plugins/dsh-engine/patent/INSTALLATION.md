# 装配

宿主入口为 `index.js`；`cordis.patch.yml` 插入 `juscite-patent / @juscite/dsh-patent`。通过现有 `DshPluginHost.mountPackage(packageDir)` 挂载，不直接在 runtime 注册业务。需要现有 `tools`、`connection`，依赖只有随宿主已有的 `@deepseek-ai/dsh-tools` 与 Node 标准库 `node:sqlite`。

包导出 `./client`，宿主自动收集 client bundle。客户端注册 `sidebar.pages`：key/id `case-patent`，scope `application`，category `cases`。现有共享 source-package 清单、工具 allowlist、同源 G2 总入口和 manifest 由集成线增加本包声明；无需新服务器。公共路由表 I-1 不增加专利业务。

唯一拥有路径按优先级：`config.dbPath` → `JUSCITE_PATENT_DB` → `<DSH_HOME或~/.dsh>/data/juscite-patent/patent.db`。备份由统一备份拥有者登记 `patent-db`，使用现有 SQLite 一致性备份机制，不在运行中只复制主文件而遗漏 WAL。无独立附件或导出文件根；导出为同源响应。

案件关联只读标准数据面 `/api/juscite-data-provider/cases?id=`。著录来源由本包唯一库提供 `/api/juscite-patent/search`，标准数据提供层原样转发为 `/api/juscite-data-provider/patents`；正常客户端经该标准读面检索，不创建第二索引。未装配/401/不可读须明确失败，不借内部 bearer 绕过账户保护。

卸载 effect 返回 Promise：先拒绝新请求，中止并等待正在执行的本机请求，再关闭 DB。fixture 使用全临时路径及 `JUSCITE_SKIP_LOCAL_ENV=1`；禁止真实材料与凭据。
