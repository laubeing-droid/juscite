// Typed transport only. The workspace owns report selection, visibility and the frozen row set.
import {utils,write} from 'xlsx'

export function mountDocsReportExport(ctx) {
  ctx.effect(()=>ctx.connection.fetch.register({path:'/api/juscite-docs/reports/export',methods:['POST'],requestBody:'buffered',
    async fetch(request){
      const {format,headers,rows,numericColumns,encoding,metadata}=await request.json()
      if(!['xlsx','ods'].includes(format)||!Array.isArray(headers)||!headers.length||headers.length>64||
        !headers.every(s=>typeof s==='string')||!Array.isArray(numericColumns)||
        numericColumns.some(n=>!Number.isInteger(n)||n<0||n>=headers.length)||
        !Array.isArray(rows)||rows.length>50000||rows.some(r=>!Array.isArray(r)||r.length!==headers.length||
          r.some((value,i)=>numericColumns.includes(i)?!Number.isFinite(value):typeof value!=='string')))
        return Response.json({error:'report_cells_invalid'},{status:400})
      const book=utils.book_new()
      // String cells are deliberately not parsed as formulas, including values beginning "=".
      utils.book_append_sheet(book,utils.aoa_to_sheet([headers,...rows]),'明细')
      if(metadata&&typeof metadata==='object'){
        const values=Object.entries(metadata).map(([k,v])=>[k,typeof v==='number'?v:String(v)])
        utils.book_append_sheet(book,utils.aoa_to_sheet(values),'范围与汇总')
      }
      const bytes=write(book,{bookType:format,type:'buffer'})
      const cache={'cache-control':'no-store'}
      if(encoding==='base64')return Response.json({base64:bytes.toString('base64')},{headers:cache})
      return new Response(bytes,{headers:{...cache,'content-type':format==='ods'?'application/vnd.oasis.opendocument.spreadsheet':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','content-disposition':'attachment; filename="report.'+format+'"' }})
    }}))
}

