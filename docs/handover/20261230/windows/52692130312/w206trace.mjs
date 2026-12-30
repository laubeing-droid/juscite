import diagnostics from 'node:diagnostics_channel'
for (const event of ['create','headers','error','bodySent']) diagnostics.channel('undici:request:'+event).subscribe(({request, response, error})=>{
 if(request.method==='POST')console.log(event, request.path.split('?')[0],request.contentLength,response?.statusCode,error?.name,error?.code,error?.message)
})
