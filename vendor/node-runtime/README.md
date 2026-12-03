This ignored binary cache contains official Node.js 26.13.1 for Windows x64.
`packaging/scripts/stage-node-runtime.mjs` obtains the pinned public archive,
checks the existing stack lock and stages `node.exe` plus its complete upstream
`LICENSE` under the candidate's `resources/node-runtime/`.

Source: https://nodejs.org/dist/v26.13.1/node-v26.13.1-win-x64.zip
License: MIT for Node.js, with bundled component notices in the complete LICENSE.
The Electron main process remains on the existing Electron version; the single
Pi runtime child and its local workers use this private Node channel.
