/** 内置脱敏引擎的 client 半端（#214 修复）：桥接线格式与既有插件 client 同构——
 * 以 window.__ModuleLoader__.load 自注册（id=@juscite/dsh-anonymizer-bundle/client，
 * factory 返回 {name, inject, apply}，与 host 物化面 materializeModule 对齐）。
 * 本文件经 host 读 exports["./client"] 后以经典 blob script 注入渲染端，禁用
 * ESM 语法：import/export 在经典脚本里编译失败且零注册，即票面 bridge_unknown_module
 * 每次启动横幅常驻（重载插件重放同一字节，永不可恢复）。
 * 脱敏本体是 index.js 的三条本机路由（state/scrub/rehydrate，runtime 侧消费），
 * 宿主未声明任何脱敏 slot/UI——apply 空实现仅满足物化契约，不发明产品面。 */
window.__ModuleLoader__.load({ id: '@juscite/dsh-anonymizer-bundle/client', factory: () => ({
  name: 'juscite-anonymizer-client',
  inject: ['slots'],
  apply() {}
}) })
