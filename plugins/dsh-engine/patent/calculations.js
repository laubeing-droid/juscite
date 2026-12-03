/** #131 P ownership decision: one patent arithmetic implementation, no JC copy or money ledger. */
import {invalid,object,text,date} from './drafts.js'
export const FEE_SOURCE='https://www.cnipa.gov.cn/module/download/down.jsp?colID=1518&i_ID=205552'
export const FEE_POLICY='https://www.cnipa.gov.cn/art/2024/8/6/art_2468_205759.html'
export const VERIFIED_ON='2026-12-04'
const integer=(value,label,min=0,max=100000)=>{if(!Number.isSafeInteger(value)||value<min||value>max)throw invalid(label+'须为'+min+'至'+max+'整数');return value}
const cents=(value,label)=>{if(typeof value!=='string'||!/^\d+$/.test(value))throw invalid(label+'须为非负整数分字符串');return BigInt(value)}
const round=(n,d)=>(n+d/2n)/d
const ratio=(n,d)=>Number(round(BigInt(n)*10000n,BigInt(d)))/100
const annual={invention:[[3,900],[6,1200],[9,2000],[12,4000],[15,6000],[20,8000]],utility:[[3,600],[5,900],[8,1200],[10,2000]],design:[[3,600],[5,900],[8,1200],[10,2000],[15,3000]]}
export const calculationCatalog={fees:'国内普通申请/实审/复审/年费及明确滞纳档试算',valuation:'人工假设五维评分与收益现值敏感性',mapping:'人工词项Jaccard对照启发式，非法定标准'}
export function calculatePatent(raw){
  const input=object(raw)
  if(input.method==='fees'){
    const asOf=date(input.asOf,'适用日期');if(!asOf||asOf<'2024-08-06'||asOf>VERIFIED_ON)throw Object.assign(invalid('该日期收费口径未核验，UNKNOWN，拒绝使用表内费率'),{code:'fee_authority_unknown'})
    if(!annual[input.patentType])throw invalid('专利类型无效')
    if(input.confirm_policy!==true)throw invalid('请确认这是中国国内普通专利程序；PCT/海牙/补偿期等另有政策，不能套此试算')
    if(!['none','85','70','open15'].includes(input.reduction))throw invalid('请明确获准的费减方式；未知不得推定')
    if(!['application','examination','review','annual'].includes(input.fee))throw invalid('费用类型无效')
    if(input.fee!=='annual'&&input.reduction==='open15')throw invalid('开放许可减免仅用于实施期间年费')
    if(input.reduction!=='none'&&input.confirm_reduction!==true)throw invalid('减缴须人工确认已经审批且适用于本次费种')
    const paid=input.reduction==='85'?15:input.reduction==='70'?30:input.reduction==='open15'?85:100,lines=[]
    const addCents=(name,full,reducible=true)=>{const amount=reducible?round(full*BigInt(paid),100n):full;lines.push({name,full_cents:String(full),amount_cents:String(amount),reduction:reducible?input.reduction:'none',source:FEE_SOURCE,sourcePages:'28–30',verifiedOn:VERIFIED_ON})}
    const add=(name,yuan,reducible=true)=>addCents(name,BigInt(yuan)*100n,reducible)
    if(input.fee==='application'){
      add('申请费',input.patentType==='invention'?900:500)
      if(input.patentType==='invention')add('公布印刷费',50,false)
      if(input.patentType!=='design'){
        const claims=integer(input.claims,'权利要求项数',1),pages=integer(input.pages,'说明书页数',1)
        if(claims>10)add('权利要求附加费',150*(claims-10),false)
        if(pages>30)add('说明书31–300页附加费',50*Math.min(pages-30,270),false)
        if(pages>300)add('说明书301页起附加费',100*(pages-300),false)
      }
      const priorities=integer(input.priorities??0,'优先权项数');if(priorities)add('优先权要求费',80*priorities,false)
    }else if(input.fee==='examination'){
      if(input.patentType!=='invention')throw invalid('实质审查费试算仅用于发明');add('发明实质审查费',2500)
    }else if(input.fee==='review')add('复审费',input.patentType==='invention'?1000:300)
    else{
      const year=integer(input.patentYear,'明确专利年度',1,20),entry=annual[input.patentType].find(([end])=>year<=end)
      if(!entry)throw invalid('此专利类型的年度超出当前收费表')
      if(input.patentType==='design'&&year>10){const filed=date(input.applicationDate,'外观设计实际申请日');if(!filed||filed<'2021-06-01')throw invalid('外观设计第11–15年度须核对2021-06-01起的实际申请日；旧制不套用')}
      if(['85','70'].includes(input.reduction)){const grant=integer(input.grantPatentYear,'授权时所在专利年度',1,year);if(year-grant>=10)throw invalid('授权当年起十年减缴范围已超出，不能套用费减')}
      add('第'+year+'年度年费',entry[1]);const bracket=integer(input.lateBracket,'人核滞纳档（0无，1至5对应5%至25%）',0,5)
      if(bracket){const grant=integer(input.grantPatentYear,'人核授权所在专利年度',1,year);if(grant===year)throw invalid('授权当年不适用本滞纳试算')}
      if(bracket)addCents('人核滞纳档 '+bracket*5+'%（以全额年费计）',BigInt(entry[1])*100n*BigInt(bracket*5)/100n,false)
    }
    return{method:'fees',asOf,total_cents:String(lines.reduce((sum,row)=>sum+BigInt(row.amount_cents),0n)),lines,authority:{source:FEE_SOURCE,policy:FEE_POLICY,verifiedOn:VERIFIED_ON},scope:'仅所选国内普通费种；不推定费减资格/专利年度/法定缴费期限，不含代理费。滞纳档须按实际通知人工核对，超六月不试算恢复程序。',legalApplicability:'HUMAN_CONFIRMATION_REQUIRED'}
  }
  if(input.method==='mapping'){
    const terms=(value,label)=>{if(!Array.isArray(value)||!value.length||value.some(v=>typeof v!=='string'||!v.trim()))throw invalid(label+'须为非空人工词项数组');return new Set(value.map(v=>v.trim().normalize('NFKC').toLocaleLowerCase()))},a=terms(input.claimTerms,'权要词项'),b=terms(input.targetTerms,'对照词项'),intersection=[...a].filter(t=>b.has(t)),union=new Set([...a,...b]);return{method:'mapping',intersection,union:[...union],numerator:intersection.length,denominator:union.size,similarityPercent:ratio(intersection.length,union.size),legalStatus:'UNKNOWN',scope:'Jaccard仅提示文字集合重叠，不判断技术特征等同、侵权、新颖性或创造性。'}
  }
  if(input.method==='valuation'){
    const assumptions=text(input.assumptions,'人工参数假设',true),keys=['technology','legal','market','economic','strategy'],weights=[25,25,25,15,10],scores=object(input.scores),contributions=keys.map((key,index)=>({key,score:integer(scores[key],key+'评分',0,100),weight:weights[index]})),score=contributions.reduce((sum,row)=>sum+row.score*row.weight,0)/100
    if(!Array.isArray(input.cashflows)||!input.cashflows.length||input.cashflows.length>100)throw invalid('逐年净现金流须为1至100年数组')
    const flows=input.cashflows.map((value,index)=>cents(value,'第'+(index+1)+'年净现金流')),rate=integer(input.discountBasisPoints,'年折现率基点',0,100000)
    const npv=bp=>flows.reduce((sum,value,index)=>sum+round(value*10000n**BigInt(index+1),BigInt(10000+bp)**BigInt(index+1)),0n)
    return{method:'valuation',score,contributions,assumptions,npv_cents:String(npv(rate)),discountBasisPoints:rate,sensitivity:[...new Set([Math.max(0,rate-100),rate,rate+100])].map(bp=>({discountBasisPoints:bp,npv_cents:String(npv(bp))})),scope:'五维25/25/25/15/10为自设启发式权重，非法律/行业认证或交易价格。现金流与折现率均人工假设；每期按分四舍五入后求和。',legalStatus:'UNKNOWN'}
  }
  throw invalid('未知专利试算方法')
}
