process.once('disconnect',()=>process.exit(1))
process.once('message',({requestId,events})=>{
  try {
    const rows=events.map(event=>{
      if(!event.id||!event.author||typeof event.author!=='string')throw Error('invalid_event')
      const text=String(event.text||'')
      if(text.length>64000)throw Error('too_long')
      return {id:String(event.id),author:event.author,kind:event.kind,replyTo:event.replyTo,
        chatType:event.chatType||'private',chatId:event.chatId||event.author,text,
        file:event.file,attachments:event.attachments||[]}
    })
    process.once('message',ack=>process.exit(ack.stored&&ack.requestId===requestId?0:1))
    process.send({requestId,events:rows})
  }catch{
    process.send({requestId,error:true},()=>process.exit(1))
  }
})
