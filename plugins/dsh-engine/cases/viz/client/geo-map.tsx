import {useEffect,useRef,useState} from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'

const floors={country:1,state:4,city:6}
const labels={country:'国家',state:'省州',city:'城市'}
export const bandForZoom=zoom=>zoom>=6?'city':zoom>=4?'state':'country'
export function positions(rows){
  const points=rows.filter(r=>r.geocoded)
  if(!points.length)return []
  const sorted=points.map(p=>p.lng).sort((a,b)=>a-b)
  let cut=sorted[0],gap=cut+360-sorted.at(-1)
  for(let i=1;i<sorted.length;i++)if(sorted[i]-sorted[i-1]>gap){
    gap=sorted[i]-sorted[i-1]
    cut=sorted[i]
  }
  return points.map(p=>({...p,x:p.lng<cut?p.lng+360:p.lng}))
}

export function GeoMap({data,onFocus}){
  const el=useRef(null),actions=useRef(null),[status,setStatus]=useState('')
  useEffect(()=>{
    const pins=positions(data.pins.map((p,i)=>({...p,i})))
    if(!pins.length){setStatus('未编码，没有可定位的标注');return}
    const animate=!matchMedia('(prefers-reduced-motion: reduce)').matches
    const map=L.map(el.current,{minZoom:1,maxZoom:18,zoomAnimation:animate,fadeAnimation:animate,markerZoomAnimation:animate})
    if(data.template==='https://tile.openstreetmap.org/{z}/{x}/{y}.png')L.tileLayer(data.template,{
      attribution:'© OpenStreetMap contributors',referrerPolicy:'no-referrer'
    }).addTo(map)
    const layer=L.markerClusterGroup({animate,showCoverageOnHover:false,maxClusterRadius:46,
      iconCreateFunction:group=>{
        const docs=new Set(group.getAllChildMarkers().map(m=>m.options.doc))
        return L.divIcon({className:'jv-bubble',iconSize:[64,38],html:group.getChildCount()+' 条<br>'+docs.size+' 份'})
      }})
    const coarsest=Object.keys(floors).find(key=>pins.some(p=>p.band===key))
    const fitToPins=(band=coarsest)=>{
      const rows=pins.filter(p=>p.band===band)
      const box=L.latLngBounds(rows.map(p=>[p.lat,p.x]))
      const cap=band==='country'?3:band==='state'?5:12
      const zoom=Math.max(floors[band],Math.min(cap,map.getBoundsZoom(box,false,[60,60])))
      map.setView(box.getCenter(),zoom,{animate:false})
    }
    let displayed,warning=''
    function refresh(){
      const band=bandForZoom(map.getZoom())
      const rows=pins.filter(p=>p.band===band)
      if(!rows.length){
        warning=labels[band]+'层没有数据，已返回'+labels[coarsest]+'层。'
        fitToPins()
        return
      }
      setStatus(warning+labels[band]+' · '+rows.length+' 条标注 · '+new Set(rows.map(p=>p.document)).size+' 份文书')
      warning=''
      if(displayed===band)return
      displayed=band
      layer.clearLayers()
      const markers=rows.map(pin=>{
        const marker=L.marker([pin.lat,pin.x],{doc:pin.document,title:pin.name,keyboard:true,
          icon:L.divIcon({className:'jv-pin',iconSize:[22,22]})})
        marker.on('click',()=>onFocus(pin.i))
        return marker
      })
      layer.addLayers(markers)
      if(!map.hasLayer(layer))map.addLayer(layer)
    }
    fitToPins()
    refresh()
    map.on('zoomend',refresh)
    actions.current={fitToPins,focusPin:i=>{
      const pin=pins.find(p=>p.i===i)
      if(pin)map.setView([pin.lat,pin.x],pin.band==='city'?12:floors[pin.band],{animate:false})
      onFocus(i)
    }}
    const resize=new ResizeObserver(()=>map.invalidateSize({animate:false}))
    resize.observe(el.current)
    return ()=>{resize.disconnect();actions.current=null;map.remove()}
  },[data,onFocus])
  return <section>
    <p role="status">{status}</p>
    <div ref={el} aria-label="地理标注，可按方向键平移及加减键缩放" style={{height:340,position:'relative',backgroundColor:'#eff3f6',backgroundImage:'linear-gradient(#d1dce4 1px,transparent 1px),linear-gradient(90deg,#d1dce4 1px,transparent 1px)',backgroundSize:'30px 30px'}}/>
    <button onClick={()=>actions.current?.fitToPins()}>查看全图</button>
    {Object.keys(labels).map(key=><button key={key} disabled={!data.pins.some(p=>p.band===key&&p.geocoded)} onClick={()=>actions.current.fitToPins(key)}>{labels[key]}</button>)}
    <ol>{data.pins.map((p,i)=><li key={i}>
      <button onClick={()=>p.geocoded?actions.current.focusPin(i):onFocus(i)}>{p.canonical_name} · {p.document}</button>
      {' '+p.status+' · 请求 '+p.attempts.filter(a=>a.sent).length+' '+p.attempts.map(a=>a.provider+' '+a.status).join(' / ')}
    </li>)}</ol>
  </section>
}

export function offlineHTML(data){
  const pins=positions(data.pins)
  const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
  const x=pins.map(p=>p.x),y=pins.map(p=>p.lat)
  const center=a=>(Math.min(...a)+Math.max(...a))/2
  const scale=Math.min(820/Math.max(.1,Math.max(...x)-Math.min(...x)),400/Math.max(.1,Math.max(...y)-Math.min(...y)))
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'"><title>离线地理标注</title>'+
    '<style>body{font:16px system-ui;color:#153247}#pane{overflow:auto;max-height:60vh;background:#ecf4f8}svg{width:100%;display:block}a:focus circle,:target{fill:orange;background:#fef0d3}li{white-space:pre-wrap;padding:8px}</style>'+
    '<h1>地理标注 · 离线坐标图</h1><p>北向上，向右为东。点选编号查看原文，重叠点可按 Tab 切换。</p><button id="plus">放大</button><button id="minus">缩小</button><div id="pane"><svg viewBox="0 0 960 520">'+
    pins.map((p,i)=>'<a href="#p'+i+'" tabindex="0"><g transform="translate('+(480+(p.x-center(x))*scale)+' '+(260-(p.lat-center(y))*scale)+')"><title>'+esc(p.name)+'</title><circle r="14" fill="#196698"/><text y="5" text-anchor="middle" fill="white">'+(i+1)+'</text></g></a>').join('')+
    '</svg></div><ol>'+[...pins,...data.pins.filter(p=>!p.geocoded)].map((p,i)=>'<li id="p'+i+'">'+esc(p.name+' · '+p.document+' · '+(p.geocoded?p.lat+', '+p.lng:'未定位')+'\n'+p.quote)+'</li>').join('')+
    '</ol><script>let z=100;function zoom(f){z=Math.max(50,Math.min(800,z*f));document.querySelector("svg").style.width=z+"%"}document.getElementById("plus").onclick=()=>zoom(2);document.getElementById("minus").onclick=()=>zoom(.5)</script>'
}
