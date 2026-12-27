import { readFileSync, readdirSync } from 'node:fs'
import { load } from './vendor/js-yaml/dist/js-yaml.mjs'

function loadPresets() {
  const dir = new URL('./upstream/skill-registry-ref/agent/', import.meta.url)
  return readdirSync(dir)
    .filter((file) => file.endsWith('.md'))
    .sort()
    .map((file) => {
      const raw = readFileSync(new URL(file, dir), 'utf8')
      const [, head, body] = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
      const { description, mode, hidden, temperature = null, steps = [], tools = [], permission = [] } = load(head)
      const id = file.slice(0, -3)
      const name = id === 'qa' ? '文档问答' : id
      if (name.length < 4 || name.length > 60) throw new Error('名称超限 ' + file)
      return {
        id,
        name,
        description,
        mode,
        hidden: !!hidden,
        temperature,
        steps,
        tools,
        permissionOrder: permission,
        body,
        source: 'skill-registry-ref/agent/' + file,
      }
    })
}

export const presets = loadPresets()
