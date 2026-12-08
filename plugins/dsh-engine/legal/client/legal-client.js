/* @juscite/dsh-legal client source entry (公共准备 PREP-01, DSH-CLIENT-INSTALL-01).
 * One ESM source built by packaging/scripts/build-dsh-client.mjs into client/index.js;
 * the generated artifact is never edited by hand. LawLibraryView is the extracted
 * original (./law-library-view.js) with host react / react/jsx-runtime external.
 *
 * 装配骨架追加规则（P05-W61 起）：后续包（P05-W05/W60/W62/W63 等）只以
 * 「新增页签区域函数 + 在下方 apply 内追加一行 slot 登记」的方式追加，
 * 不改装配骨架本身（不换 factory 形状、不动既有 import/register、不重写本文件）。
 * 法律页 CSS 由视图 import './law-library.css'，构建器内联为同一 style 块并经
 * ctx.effect 注册、随插件卸载清理。 */
import React from 'react'
import { LawLibraryView } from './law-library-view.js'
import { ResearchLibraryView } from './research-library.js'
import { createLawApi } from './law-api.js'

const h = React.createElement

const runtimeRequest = (...args) => (window.jusciteRuntimeRequest || window.dsGui.runtimeRequest)(...args)

const plugin = {
  name: 'juscite-legal-client',
  inject: ['slots'],
  apply(ctx) {
    const lawApi = createLawApi(runtimeRequest)
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-library', id: 'legal-library', scope: 'application', category: 'knowledge', label: '法律法规', order: 25 }, props => h(LawLibraryView, { ...props, lawApi }))
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-research', id: 'legal-research', scope: 'application', category: 'knowledge', label: '法规核验', order: 26 }, props => h(ResearchLibraryView, { ...props, lawApi }))
  },
}

export default plugin
