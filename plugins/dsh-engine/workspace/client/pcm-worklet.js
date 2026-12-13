// Browser AudioWorklet source, isolated from the page and bundled without a network request.
export const pcmWorklet=String.raw`
class LocalPCM extends AudioWorkletProcessor{
  constructor(){
    super()
    this.samples=new Float32Array(32)
    this.taps=Float64Array.from({length:32},(_,i)=>{
      const x=i-15.5
      return Math.sin(2*Math.PI*Math.min(7200/sampleRate,.45)*x)/(Math.PI*x)*(.54-.46*Math.cos(2*Math.PI*i/31))
    })
    this.scale=this.taps.reduce((a,b)=>a+b,0)
    this.phase=0;this.n=0;this.chunk=[]
    this.port.onmessage=({data})=>{
      if(data!=='stop'||this.done)return
      for(let i=0;i<16;i++)this.feed(0)
      this.flush()
      this.done=true
      this.port.postMessage('end')
    }
  }
  flush(){
    if(!this.chunk.length)return
    const out=Float32Array.from(this.chunk)
    this.port.postMessage(out,[out.buffer]);this.chunk=[]
  }
  feed(x){
    this.samples[this.n++%32]=x
    this.phase+=16000
    if(this.phase<sampleRate)return
    this.phase-=sampleRate
    let sum=0
    for(let i=0;i<32;i++)sum+=this.taps[i]*this.samples[(this.n+i)%32]
    this.chunk.push(Math.max(-1,Math.min(1,sum/this.scale)))
    if(this.chunk.length===1600)this.flush()
  }
  process([channels]){
    if(this.done)return false
    if(channels?.length)for(let i=0;i<channels[0].length;i++){
      let mix=0
      for(const channel of channels)mix+=channel[i]
      this.feed(mix/channels.length)
    }
    return true
  }
}
registerProcessor('local-pcm',LocalPCM)
`
