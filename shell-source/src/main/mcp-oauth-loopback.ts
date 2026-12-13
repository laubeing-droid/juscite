import { createServer } from 'node:http';

export async function startMcpOauthLoopback({redirectPath='/mcp/callback', state, timeoutMs=120000}:
  {redirectPath?:string;state?:string;timeoutMs?:number}={}) {
  type Callback={code:string;state:string};
  let resolveCallback!:(input:Callback)=>void, rejectCallback!:(error:Error)=>void;
  const promise=new Promise<Callback>((resolve,reject)=>{resolveCallback=resolve;rejectCallback=reject});
  const result={promise,resolve:resolveCallback,reject:rejectCallback};
  // A cancellation can arrive before the discovery request has settled.
  void result.promise.catch(()=>undefined);
  let finished=false;
  const server=createServer((req,res)=>{
    let url: URL;
    try {url=new URL('http://localhost'+(req.url || '/'));} catch {res.writeHead(400).end();return;}
    if (finished || req.method!=='GET' || !state || url.pathname!==redirectPath ||
        url.searchParams.getAll('state').length!==1 || url.searchParams.get('state')!==state) {
      res.writeHead(400,{connection:'close'}).end();
      return;
    }
    const code=url.searchParams.get('code');
    res.writeHead(200,{'Cache-Control':'no-store',connection:'close','Content-Type':'text/plain; charset=utf-8'})
      .end('授权处理完毕，请回到 Juscite 查看。');
    if (!code || url.searchParams.has('error') || url.searchParams.getAll('code').length!==1) cancel('oauth_denied');
    else { stop();result.resolve({code,state}); }
  });
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',()=>{server.off('error',reject);resolve();});
  });
  const address=server.address();
  if (!address || typeof address==='string') {server.close();throw Error('oauth_listener_failed');}
  const timer=setTimeout(()=>cancel('oauth_timeout'),timeoutMs);
  function stop() {
    finished=true;
    clearTimeout(timer);
    server.close();
    server.closeIdleConnections();
  }
  function cancel(reason='oauth_cancelled') {
    if (!finished) {stop();server.closeAllConnections();result.reject(Error(reason));}
  }
  server.once('error',()=>cancel('oauth_listener_failed'));
  return {redirectUri:'http://127.0.0.1:'+address.port+redirectPath, result:result.promise, cancel,
    bind(value:string) { if (finished||!value||state) throw Error('oauth_cancelled'); state=value; }};
}
export type McpLoopback=Awaited<ReturnType<typeof startMcpOauthLoopback>>;
export function cancelMcpOauthLoopback(handle:McpLoopback) { handle.cancel(); }
