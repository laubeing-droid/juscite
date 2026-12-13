import {createHash} from 'node:crypto'
import {readFileSync,realpathSync,statSync} from 'node:fs'
import {join} from 'node:path'

let loaded
// Offline only. The complete local assets, including tokenizer, define one shared query/document profile.
export async function rawModel(){
  const dir=join(process.env.KNOWLEDGE_DATA_DIR,'models','granite-english-384')
  const files=['tokenizer.json','tokenizer_config.json','model_quantized.onnx']
  const identity=files.map(name=>{
    const path=join(dir,name)
    if(realpathSync(path)!==path)throw Error('model_path_rejected')
    const {size,ino,ctimeNs,mtimeNs}=statSync(path,{bigint:true})
    return [dir,size,ino,ctimeNs,mtimeNs].join(':')
  }).join('|')
  if(loaded?.identity===identity)return loaded
  const digest=createHash('sha256')
  const read=name=>{
    const path=join(dir,name)
    if(realpathSync(path)!==path)throw Error('model_path_rejected')
    const bytes=readFileSync(path)
    digest.update(name).update(bytes)
    return bytes
  }
  const tokenizer=JSON.parse(read('tokenizer.json'))
  const config=JSON.parse(read('tokenizer_config.json'))
  const weights=read('model_quantized.onnx')
  const signature='granite-english-384:CLS:q8:'+digest.digest('hex')
  if(loaded?.signature===signature){loaded.identity=identity;return loaded}
  // Load the plugin's pinned native binding before the tokenizer's transitive runtime on Windows.
  const ort=await import('onnxruntime-node')
  const {PreTrainedTokenizer}=await import('@xenova/transformers/src/tokenizers.js')
  const tokenize=new PreTrainedTokenizer(tokenizer,config)
  const session=await ort.InferenceSession.create(weights,{executionProviders:['cpu'],intraOpNumThreads:1})
  async function encode(text){
    const inputs=tokenize(text,{truncation:true,max_length:512})
    const feeds={}
    for(const name of session.inputNames){
      const item=inputs[name]??(name==='token_type_ids'?{dims:inputs.input_ids.dims,data:new BigInt64Array(inputs.input_ids.data.length)}:null)
      if(!item)throw Error('unknown_model_input')
      feeds[name]=new ort.Tensor('int64',item.data,item.dims)
    }
    const result=await session.run(feeds)
    const tensor=result.last_hidden_state??result[session.outputNames[0]]
    if(tensor.dims.length!==3||tensor.dims[0]!==1||tensor.dims[2]!==384)throw Error('expected_cls_384')
    const cls=Array.from(tensor.data.slice(0,384)),norm=Math.hypot(...cls)
    if(!Number.isFinite(norm)||!norm)throw Error('invalid_cls')
    return cls.map(v=>v/norm)
  }
  loaded={signature,identity,encode}
  return loaded
}
