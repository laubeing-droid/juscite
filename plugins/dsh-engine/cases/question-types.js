// Shared by the case form and the service. Decimal arithmetic uses scaled integers.
export const types = 'text password email integer number currency range date time datetime boolean threestate radio dropdown combobox multiselect checkboxes object object_radio object_multiselect object_checkboxes file files camera user environment area settrue'.split(' ')
export const media = t => ['file','files','camera','user','environment'].includes(t)
export const many = t => ['multiselect','checkboxes','object_multiselect','object_checkboxes','files'].includes(t)
const decimal = /^-?\d{1,22}(?:\.\d{1,12})?$/
const scale = input => {
  const [whole,fraction=''] = String(input).split('.')
  return BigInt(whole+fraction.padEnd(12,'0'))
}
export function validate(f,value) {
  const type=f.datatype
  const invalid = msg => {throw Error((f.label||f.key)+' · '+msg)}
  if(!types.includes(type))invalid('不支持此类型')
  if(value===null && type==='threestate')return null
  if(value==null || value==='' || Array.isArray(value)&&!value.length){
    if(f.required)invalid('请填写此项')
    return null
  }
  if(type==='settrue'&&value!==true)invalid('请明确确认')
  if(['boolean','threestate','settrue'].includes(type)){
    if(typeof value!=='boolean')invalid('请选择是或否')
    return value
  }
  if(many(type)&&(!Array.isArray(value)||new Set(value).size!==value.length))invalid('多选项不能重复')
  const items=many(type)?value:[value]
  if(media(type)){
    if(items.some(v=>typeof v!=='string'||!v))invalid('请手动选取文件')
    return value
  }
  if(f.choices || type.startsWith('object')||many(type)||['radio','dropdown','combobox'].includes(type)){
    if(items.some(v=>!f.choices?.some(c=>c.value===v)))invalid('选项无效或已失效')
    return value
  }
  if(type==='integer'&&Number.isSafeInteger(value))value=String(value)
  if(typeof value!=='string'||!value.trim()||value.length>32000)invalid('请填写有效文本')
  if(value.length<Number(f.minlength)||value.length>Number(f.maxlength))invalid('长度超出限制')
  if(['number','currency','range','integer'].includes(type)){
    if(!decimal.test(value))invalid('请输入十进制数字')
    if(type==='integer'&&(!/^-?\d+$/.test(value)||!Number.isSafeInteger(Number(value))))invalid('请输入整数')
    if(f.min!=null&&scale(value)<scale(f.min)||f.max!=null&&scale(value)>scale(f.max))invalid('不在范围内')
    if(f.step!=null&&(scale(f.step)<=0n||(scale(value)-scale(f.min??0))%scale(f.step)!==0n))invalid('不符合步长 '+f.step)
    return type==='integer'?Number(value):value
  }
  if(type==='email'&&!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/u.test(value))invalid('邮箱格式错误')
  if(type==='date'||type==='datetime'){
    const day=value.substring(0,10)
    if(!/^\d{4}-\d\d-\d\d$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day||type==='date'&&value!==day)invalid('日期无效')
    if(f.min&&value<f.min||f.max&&value>f.max)invalid('日期超出范围')
  }
  if(type==='datetime'&&value[10]!=='T'||['time','datetime'].includes(type)&&!/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(value.slice(type==='time'?0:11)))invalid('时间无效')
  return value
}

