import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'

const manifest = fileURLToPath(new URL('Cargo.toml',import.meta.url))
const names = ['juscite-sandbox.exe','juscite-process-control.exe']

export function buildSandbox() {
  if (process.platform!=='win32'||process.arch!=='x64') throw Error('原生沙箱构建要求 Windows x64')
  const target=resolve(process.env.CARGO_TARGET_DIR||join(tmpdir(),'juscite-sandbox-target'))
  execFileSync(process.env.CARGO||'cargo.exe',['build','--locked','--offline','--release','--bins',
    '--manifest-path',manifest,'--target-dir',target],{stdio:'inherit',windowsHide:true})
  const source=join(target,'release')
  for (const name of names) {
    const file=readFileSync(join(source,name)),pe=file.readUInt32LE(0x3c)
    if (file.toString('ascii',0,2)!=='MZ'||file.readUInt32LE(pe)!==0x4550||file.readUInt16LE(pe+4)!==0x8664)
      throw Error(name+' 不是 x64 PE')
  }
  return directory=>{
    mkdirSync(directory,{recursive:true})
    for(const name of names) {
      const file=join(directory,name)
      copyFileSync(join(source,name),file)
      if (!existsSync(file)||!readFileSync(file).equals(readFileSync(join(source,name)))) throw Error('原生组件装配失败 '+name)
    }
  }
}

if (import.meta.main) {
  if (!process.argv[2]) throw Error('请指定原生组件输出目录')
  buildSandbox()(resolve(process.argv[2]))
}
