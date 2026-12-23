// 来源：ooxml-redline ooxmlRedline/lib/durable-json.ts（GPL-3.0，20261206 克隆）。
// 施工适配：原 Bun 写盘改 Node fs（tmp + rename 原子替换），读损坏返回 undefined 由上层具名报错。
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"

export function readDurableJson(file) {
  try {
    if (!existsSync(file)) return undefined
    return JSON.parse(readFileSync(file, "utf8"))
  } catch {
    return undefined
  }
}

export function writeDurableBytes(file, bytes) {
  const target = path.resolve(file)
  mkdirSync(path.dirname(target), { recursive: true })
  const tmp = `${target}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(tmp, bytes)
  renameSync(tmp, target)
}
