/* @juscite/dsh-legal client source entry (公共准备 PREP-01, DSH-CLIENT-INSTALL-01).
 * One ESM source built by packaging/scripts/build-dsh-client.mjs into client/index.js;
 * the generated artifact is never edited by hand. LawLibraryView is the extracted
 * original (./law-library-view.js) with host react / react/jsx-runtime external.
 * The lawApi wiring, scoped law-page CSS and source-console toolbar land with their
 * own follow-up packages; this entry only registers the legal-library page slot. */
import React from 'react'
import { LawLibraryView } from './law-library-view.js'

const h = React.createElement

const plugin = {
  name: 'juscite-legal-client',
  inject: ['slots'],
  apply(ctx) {
    ctx.slots.register({ name: 'sidebar.pages', key: 'legal-library', id: 'legal-library', scope: 'application', category: 'knowledge', label: '法律法规', order: 25 }, props => h(LawLibraryView, props))
  },
}

export default plugin
