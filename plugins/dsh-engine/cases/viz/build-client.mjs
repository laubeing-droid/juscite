import {fileURLToPath} from 'node:url'
import {buildPluginClient} from '../../../../packaging/scripts/build-dsh-client.mjs'
const file=name=>fileURLToPath(new URL(name,import.meta.url))
await buildPluginClient(file('client-source.js'),'@juscite/dsh-cases/viz-client',file('client.js'))
