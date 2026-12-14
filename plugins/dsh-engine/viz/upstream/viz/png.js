import {readFileSync,writeFileSync,unlinkSync,existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {execute,localFile,resolveScript} from './run.js'
import {skillRoot} from './env.js'

// Skia decodes the lines but omits SVG markers. Expand our renderer's end
// markers on the raster copy only, in the same source coordinate system.
export function rasterArrows(source){
  const attr=(tag,key)=>tag.match(new RegExp('\\s'+key+'="([^"]+)"'))?.[1]
  const markers=new Map()
  for(const [,tag,path] of source.matchAll(/(<marker\b[^>]*>)\s*(<path\b[^>]+\/>)\s*<\/marker>/g)){
    markers.set(attr(tag,'id'),{tag,path})
  }
  return source.replace(/<(path|line|polyline)\b[^>]*\smarker-end="url\(#([\w-]+)\)"[^>]*\/>/g,(element,shape,id)=>{
    const marker=markers.get(id)
    if(!marker)throw Error('marker_missing')
    const {tag,path}=marker
    const numbers=shape==='line'?['x1','y1','x2','y2'].map(key=>Number(attr(element,key))):
      attr(element,shape==='path'?'d':'points').match(/-?\d+(?:\.\d+)?/g).map(Number)
    const [x,y]=numbers.slice(-2)
    let i=numbers.length-4
    while(i>=0&&numbers[i]===x&&numbers[i+1]===y)i-=2
    if(i<0)throw Error('marker_direction_unknown')
    const angle=Math.atan2(y-numbers[i+1],x-numbers[i])*180/Math.PI
    const [, ,w,h]=attr(tag,'viewBox').split(' ').map(Number)
    const scale=Math.min(Number(attr(tag,'markerWidth'))/w,Number(attr(tag,'markerHeight'))/h)
    const transform='translate('+x+' '+y+') rotate('+angle+') scale('+scale+') translate('+(-attr(tag,'refX'))+' '+(-attr(tag,'refY'))+')'
    return element.replace(/\smarker-end="[^"]*"/,'')+'<g transform="'+transform+'">'+path+'</g>'
  })
}

export async function png(cwd,name,row,width,controller,seconds){
  const {signal}=controller
  const source=readFileSync(localFile(cwd,name),'utf8')
  const file=join(cwd,row.file)
  const [,w,h]=source.match(/<svg[^>]*width="([\d.]+)"[^>]*height="([\d.]+)"/)||[]
  if(!(w>0&&h>0&&w*h<=24000000&&width*width*h/w<=24000000))throw Error('PNG 尺寸无效或过大')
  const tags=source.replace(/>[^<]*</g,'><').replace(/url\(#[\w-]+\)/g,'')
  if(/<(?:script|image|foreignObject|style)\b|(?:href|src)\s*=|url\s*\(/i.test(tags))throw Error('禁止外部资源')
  const font=row.family
  if(!/^[a-z0-9 -]+$/i.test(font))throw Error('font_invalid')
  try{
    const {createCanvas,loadImage,GlobalFonts}=await import('@napi-rs/canvas')
    if(!GlobalFonts.has(font)&&row.font==='NotoSerifSC-Regular.ttf'){
      const path=join(dirname(skillRoot('viz-litigation-visual-redraw')),'office-fonts',row.font)
      if(!GlobalFonts.registerFromPath(path,font))throw Error('font_register_failed')
    }
    if(!GlobalFonts.has(font))throw Error('font_not_loaded')
    const svg=rasterArrows(source).replace(/font-family="[^"]*"/g,'font-family="'+font+'"')
    const image=await loadImage(Buffer.from(svg))
    const canvas=createCanvas(width,Math.round(width*h/w))
    canvas.getContext('2d').drawImage(image,0,0,width,canvas.height)
    const bytes=await canvas.encode('png')
    signal.throwIfAborted()
    writeFileSync(file,bytes,{flag:'wx'})
    row.engine='canvas'
  }catch(error){
    signal.throwIfAborted()
    row.fallback=error.code||error.message
    const script=resolveScript('viz-trial-confrontation-master','scripts/rasterize.py')
    const attempt={started:Date.now(),stdoutTail:'',stderrTail:''}
    await execute({script,cwd,argv:[name,row.file,String(width)],timeout:seconds},attempt,controller)
    signal.throwIfAborted()
    if(attempt.status!=='done')throw Error('PNG 内建与外部光栅均失败：'+row.fallback+' / '+(attempt.stderrTail||attempt.error))
    row.engine='rasterize.py'
  }
  const bytes=readFileSync(localFile(cwd,row.file))
  if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'){
    if(existsSync(file))unlinkSync(file)
    throw Error('PNG 数据损坏')
  }
  Object.assign(row,{width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),status:'done'})
}
