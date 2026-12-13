import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync} from 'node:fs'
import {isAbsolute,join,dirname} from 'node:path'
import {fail,environment} from './env.js'

export async function findPython(root,cwd,signal){
  const resources=dirname(root)
  const packaged=existsSync(join(resources,'app.asar'))||existsSync(join(resources,'app.asar.unpacked'))||
    process.argv[1]?.includes('app.asar.unpacked')
  const bundled=join(resources,'office-runtime','python',process.platform==='win32'?'python.exe':'bin/python3')
  const explicit=process.env.JUSCITE_OFFICE_PYTHON||process.env.JUSCITE_SKILL_PYTHON
  const choices=packaged?[bundled]:explicit?[explicit]:[bundled,'python3','python']
  if(explicit&&!packaged&&!isAbsolute(explicit))fail('viz_python_invalid')
  const env=environment(cwd)
  for(const file of choices){
    signal.throwIfAborted()
    if(isAbsolute(file)&&!existsSync(file))continue
    try{
      const {stdout}=await promisify(execFile)(file,['-I','-B','-X','utf8','-c',
        'import json,sys; print(json.dumps([sys.executable,sys.version_info[:2]]))'],
        {env,cwd,windowsHide:true,shell:false,signal,timeout:8000,maxBuffer:4096})
      const [executable,version]=JSON.parse(stdout)
      if(isAbsolute(executable)&&version[0]===3&&version[1]>=9)return {executable,version:version.join('.'),env}
    }catch(error){
      signal.throwIfAborted()
      if(error.code!=='ENOENT')fail('viz_python_probe_failed: 请修复安装',503)
    }
  }
  fail('viz_python_missing: 请修复安装中的 Office Python',503)
}

// Fixed entry point, no user text is interpolated into code. Keep sibling imports
// local to the selected package. This is not an OS filesystem/network sandbox.
export const launcher=[
  'import os,sys,runpy,subprocess',
  'def offline(name, args):',
  '    if name.startswith("socket.") and name not in ("socket.__new__", "socket.gethostname"): raise PermissionError("viz offline")',
  'sys.addaudithook(offline)',
  'sys.argv=sys.argv[1:]',
  'sys.path.insert(0,os.path.dirname(sys.argv[0]))',
  'if os.name=="nt":',
  '    _popen=subprocess.Popen',
  '    class Hidden(_popen):',
  '        def __init__(self,*a,**kw):',
  '            kw["creationflags"]=kw.get("creationflags",0)|subprocess.CREATE_NO_WINDOW',
  '            super().__init__(*a,**kw)',
  '    subprocess.Popen=Hidden',
  'runpy.run_path(sys.argv[0],run_name="__main__")'
].join('\n')
