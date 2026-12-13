export class PreRollBuffer{
  constructor(size=32*16000){this.data=new Float32Array(size);this.reset()}
  reset(){this.end=0;this.floor=0;this.data.fill(0)}
  append(samples){
    const n=this.data.length
    this.end+=samples.length
    const tail=samples.subarray(-n),at=(this.end-tail.length)%n
    this.data.set(tail.subarray(0,n-at),at)
    this.data.set(tail.subarray(n-at))
  }
  range(start,end){
    const n=this.data.length
    start=Math.max(0,start,this.end-n,this.floor)
    end=Math.min(end,this.end)
    const out=new Float32Array(Math.max(0,end-start))
    for(let i=0;i<out.length;i++)out[i]=this.data[(start+i)%n]
    return {start,samples:out}
  }
}
