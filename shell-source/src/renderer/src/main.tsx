import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import './styles/base-shell.css'
import './styles/surfaces-write.css'
import './styles/markdown-code.css'
import './styles/write-editor.css'
import './styles/apple-typography.css'
import './styles/readable-font-size.css'
import QuickEntry from './components/QuickEntry'


document.documentElement.dataset.platform = window.dsGui?.platform ?? 'unknown'

const root = ReactDOM.createRoot(document.getElementById('root')!)
if (window.location.hash === '#quick-entry' && window.quickEntry) {
  root.render(<QuickEntry />)
} else {
  void Promise.all([import('./App'), import('./i18n')]).then(([{ default: App }]) => {
    root.render(<React.StrictMode><App /></React.StrictMode>)
  })
}
