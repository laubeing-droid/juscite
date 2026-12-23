import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {existsSync,readdirSync,statSync} from 'node:fs'
import {isAbsolute,join,dirname,delimiter,basename} from 'node:path'
import {fail,environment} from './env.js'

function developmentPaths(env){
  const paths=[]
  const windows=process.platform==='win32'
  const dirs=env.PATH.split(delimiter).filter(Boolean)
  for(const name of windows?['py.exe','python.exe','python3.exe']:['python3','python']){
    for(const dir of dirs)paths.push(join(dir,name))
  }
  if(windows){
    for(const dir of [process.env.LOCALAPPDATA&&join(process.env.LOCALAPPDATA,'Programs','Python'),
      process.env.ProgramFiles,process.env['ProgramFiles(x86)']]){
      if(!dir||!isAbsolute(dir)||/^[/\\]{2}/.test(dir))continue
      try{
        for(const name of readdirSync(dir).filter(n=>/^Python3\d+$/i.test(n)).sort().reverse())paths.push(join(dir,name,'python.exe'))
      }catch(error){if(!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code))throw error}
    }
  }else paths.push('/opt/homebrew/bin/python3','/usr/local/bin/python3','/usr/bin/python3','/Library/Frameworks/Python.framework/Versions/Current/bin/python3')
  return paths.filter(existsSync)
}

// Never cache an executable across calls. Even a non-refresh check reflects removal or replacement.
export async function probePython(root,cwd,signal){
  const resources=dirname(root)
  const packaged=basename(dirname(process.execPath))==='node-runtime'||existsSync(join(resources,'app.asar'))||existsSync(join(resources,'app.asar.unpacked'))||
    process.argv[1]?.includes('app.asar.unpacked')
  const bundled=join(resources,'office-runtime','python',process.platform==='win32'?'python.exe':'bin/python3')
  const explicit=process.env.JUSCITE_OFFICE_PYTHON||process.env.JUSCITE_SKILL_PYTHON||process.env.VIZ_PYTHON
  const env=environment(cwd)
  const choices=packaged?[bundled]:explicit?[explicit]:[bundled,...developmentPaths(env)]
  const tried=[]
  const hint=packaged?'修复安装':'请在开发环境安装 Python ≥ 3.9，设置 JUSCITE_OFFICE_PYTHON 为解释器绝对路径后重新检测。'
  for(const file of new Set(choices)){
    signal.throwIfAborted()
    const attempt={path:file}
    tried.push(attempt)
    if(!isAbsolute(file)||/^[\\/]{2}/.test(file)){attempt.reason='需要本机绝对路径';continue}
    if(/[\\/]WindowsApps[\\/]python(?:3)?\.exe$/i.test(file)){attempt.reason='商店占位，未执行';continue}
    try{
      if(!statSync(file).isFile()){attempt.reason='不是文件';continue}
      const prefix=basename(file).toLowerCase()==='py.exe'?['-3']:[]
      const {stdout,stderr}=await promisify(execFile)(file,[...prefix,'-I','-B','-X','utf8','-c',
        'import json,sys; print(json.dumps([sys.executable,sys.version_info[:3]]))'],
        {env,cwd,windowsHide:true,shell:false,signal,timeout:8000,maxBuffer:4096})
      if(/Microsoft Store|WindowsApps|应用商店/i.test(stdout+stderr)){attempt.reason='商店占位';continue}
      const [execPath,version]=JSON.parse(stdout)
      if(typeof execPath!=='string'||!isAbsolute(execPath)||/^[\\/]{2}/.test(execPath)||!Array.isArray(version)||
        version.length!==3||!version.every(Number.isInteger)){attempt.reason='无效探测结果';continue}
      attempt.version=version.join('.')
      attempt.execPath=execPath
      if(version[0]!==3||version[1]<9){attempt.reason='需要 Python 3.9 或更高的 3.x';continue}
      if(!statSync(execPath).isFile()){attempt.reason='解释器不可用';continue}
      return {available:true,version:attempt.version,execPath,tried,fixHint:null}
    }catch(error){
      signal.throwIfAborted()
      attempt.reason=/Microsoft Store|WindowsApps|应用商店/i.test(String(error.stdout)+error.stderr)?'商店占位':
        error.killed?'探测超时':error.code==='ENOENT'?'文件不存在':error instanceof SyntaxError?'无效探测结果':'探测失败 '+(error.code??'unknown')
    }
  }
  const actual=tried.find(item=>item.version)
  return {available:false,version:actual?.version??null,execPath:actual?.execPath??null,tried,fixHint:hint}
}

export async function findPython(root,cwd,signal){
  const python=await probePython(root,cwd,signal)
  if(!python.available)fail('viz_python_missing: '+python.tried.map(t=>[t.path,t.version,t.reason].filter(Boolean).join(' ')).join(' / ')+'。'+python.fixHint,503)
  return {executable:python.execPath,version:python.version,env:environment(cwd)}
}

export async function diagnostics(script,cwd,signal){
  const python=await probePython(script.root,cwd,signal)
  let issue='Python 检测失败。'+python.fixHint
  if(python.available){
    try{
      const {stdout}=await promisify(execFile)(python.execPath,['-I','-B','-X','utf8','-c',launcher,script.file,'--report'],
        {cwd,env:environment(cwd),signal,timeout:15000,maxBuffer:65536,windowsHide:true,shell:false})
      return {...JSON.parse(stdout),python}
    }catch(error){
      signal.throwIfAborted()
      issue='doctor.py '+(error.killed?'检测超时':/ImportError|ModuleNotFoundError/.test(error.stderr)?'导入失败':'检测失败')+'，请修复安装。'
    }
  }
  return {python,optional:{dot:null,soffice:null,rasterizer:null,fonts:null,gallery:null},fontCheck:'unknown',
    degraded:[python.available?'doctor':'python'],next:[issue,'仍可使用内置 JS 图件。']}
}

// Fixed entry point, no user text is interpolated into code. Keep sibling imports
// local to the selected package. This is not an OS filesystem/network sandbox.
export const launcher=[
  'import os,sys,runpy,subprocess',
  'def offline(name, args):',
  '    if name.startswith("socket.") and name not in ("socket.__new__", "socket.gethostname"): raise PermissionError("Viz offline")',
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
