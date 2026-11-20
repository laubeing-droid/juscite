window.__ModuleLoader__.load({id:`dsh-ui-five-slots`,factory:e=>{
// 批4-01 验收载荷 client 半端：DSH client 插件真形态（合成内容）。
// wire 格式 = window.__ModuleLoader__.load({id, factory}) + 模块导出
// {name, inject:['slots'], apply(ctx)}——逐位对照生态真包 dsh-context@0.86.0
// lib/client.js 的 load 形状与 ctx.slots.inject→ctx.slots.register 两段式
// （2026-11-21 解剖，PROVENANCE.md）。UI 只消费 ds-* 语义令牌（§7.3）。
let u=e("react");
function chip(text, extra){return u.createElement('span', Object.assign({
  'data-slot-ui': text,
  style:{border:'1px solid var(--ds-border)',background:'var(--ds-surface-card)',color:'var(--ds-text)',borderRadius:'12px',padding:'2px 10px',fontSize:'13px',lineHeight:'1.5',display:'inline-flex',alignItems:'center',gap:'6px',maxWidth:'100%'}
}, extra||{}), text)}
const dict={'slot.page':'插件页冒烟'};
return {
  name: `dsh-ui-five-slots`,
  inject: [`slots`],
  apply: function(ctx){
    // SLOT-1 会话头动作（conversation.session.header.actions，list）
    ctx.slots.inject(`conversation.session.header.actions`,()=>ctx.slots.register(
      {name:`conversation.session.header.actions`,id:`five-slots-action`,order:20,locale:`dsh-ui-five-slots`},
      function(){return chip('five-slots-header-action',{'data-testid':'slot-header-action'})}
    ));
    // 错误围栏验收载荷：同族第二登记项渲染即抛（崩溃只塌自己卡位，
    // 宿主兜底中性错误条；第一登记项不受影响）。
    ctx.slots.inject(`conversation.session.header.actions`,()=>ctx.slots.register(
      {name:`conversation.session.header.actions`,id:`five-slots-crasher`,order:30},
      function(){throw new Error('probe: intentional render crash')}
    ));
    // SLOT-2 工具卡视图（tool.call.toolview，keyed by wire 工具名）
    ctx.slots.inject(`tool.call.toolview`,()=>ctx.slots.register(
      {name:`tool.call.toolview`,key:`probe_echo`,id:`five-slots-toolview`,order:20},
      function(props){return u.createElement('div',{'data-slot-ui':'five-slots-toolview','data-testid':'slot-toolview','data-tool-name':String(props&&props.toolName||''),style:{border:'1px solid var(--ds-border)',borderRadius:'12px',padding:'4px 10px',fontSize:'12.5px',color:'var(--ds-text-muted)',background:'var(--ds-surface-subtle)'}},'probe toolview: '+String(props&&props.toolName||''))}
    ));
    // SLOT-3 侧栏页（sidebar.pages，keyed by 页面 id）
    ctx.slots.inject(`sidebar.pages`,()=>ctx.slots.register(
      {name:`sidebar.pages`,key:`five-slots-page`,id:`five-slots-page`,order:20,label:()=>dict['slot.page']},
      function(){return u.createElement('div',{'data-slot-ui':'five-slots-page','data-testid':'slot-sidebar-page',style:{padding:'8px',fontSize:'13px',color:'var(--ds-text)'}},'插件页内容区（五族冒烟）')}
    ));
    // SLOT-4 composer 活动区（conversation.input.activity，list）
    ctx.slots.inject(`conversation.input.activity`,()=>ctx.slots.register(
      {name:`conversation.input.activity`,id:`five-slots-chip`,order:20},
      function(){return chip('five-slots-composer-chip',{'data-testid':'slot-composer-chip'})}
    ));
    // SLOT-5 审批详情（approval.detail，list，只读；审批按钮永归宿主）
    ctx.slots.inject(`approval.detail`,()=>ctx.slots.register(
      {name:`approval.detail`,id:`five-slots-approval`,order:20},
      function(props){return u.createElement('div',{'data-slot-ui':'five-slots-approval-detail','data-testid':'slot-approval-detail','data-approval-id':String(props&&props.approvalId||''),style:{marginTop:'8px',border:'1px dashed var(--ds-border-muted)',borderRadius:'12px',padding:'4px 10px',fontSize:'12px',color:'var(--ds-text-muted)'}},'插件只读详情（approval: '+String(props&&props.toolName||'-')+'）')}
    ));
  }
}
}});
