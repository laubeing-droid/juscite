import {readFileSync,writeFileSync} from 'node:fs'
for(const dir of ['reduced','reduced-linux']){
  const path = dir + '/package.json'
  const pkg = JSON.parse(readFileSync(path, 'utf8'))
  const id = '@huggingface/transformers'
  if(pkg.dependencies[id]!=='4.2.0' || id in pkg.devDependencies) throw Error('unexpected closure')
  pkg.devDependencies[id]=pkg.dependencies[id]
  delete pkg.dependencies[id]
  writeFileSync(path,JSON.stringify(pkg,null,2)+'\n')
}
