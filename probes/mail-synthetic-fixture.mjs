/** Local protocol fixtures only. Never contacts or credentials from outside this file. */
import {createServer} from 'node:net'
export async function mailFixture(){
 const sockets=new Set(),wire={connections:0,smtpConnections:0,imapConnections:0,dataMessages:[],recipients:[],imapCommands:[],mailCommands:0},state={reject:new Set(),rejectData:false,dropAck:false,holdGreeting:false,onData:null,onAuthenticated:null,failUid:'',validity:'5001',messages:new Map()}
 const password='SYNTHETIC-MAIL-ONLY-73',user='synthetic@example.test'
 const attach=(socket)=>{sockets.add(socket);wire.connections++;socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));socket.setEncoding('utf8')}
 const smtp=createServer(socket=>{
  attach(socket);wire.smtpConnections++;if(!state.holdGreeting)socket.write('220 synthetic.invalid ESMTP\r\n')
  let buffer='',data=false,body='',authLogin=0,recipients=[]
  socket.on('data',value=>{buffer+=value;for(let end=buffer.indexOf('\r\n');end>=0;end=buffer.indexOf('\r\n')){const line=buffer.slice(0,end);buffer=buffer.slice(end+2)
   if(data){if(line!=='.'){body+=line.replace(/^\.\./,'.')+'\r\n';continue}data=false;wire.dataMessages.push(Buffer.from(body));body='';if(state.dropAck){socket.destroy();continue}socket.write(state.rejectData?'550 synthetic explicit data refusal\r\n':'250 accepted by synthetic server\r\n');continue}
   if(authLogin){const decoded=Buffer.from(line,'base64').toString();if(authLogin===1){authLogin=2;socket.write('334 UGFzc3dvcmQ6\r\n')}else{authLogin=0;socket.write(decoded===password?'235 authenticated\r\n':'535 authentication failed\r\n');if(decoded===password)state.onAuthenticated?.()}continue}
   const [command,...rest]=line.split(' '),argument=rest.join(' ')
   switch(command.toUpperCase()){
    case 'EHLO':socket.write('250-synthetic.invalid\r\n250-AUTH PLAIN LOGIN\r\n250-SMTPUTF8\r\n250 8BITMIME\r\n');break
    case 'HELO':socket.write('250 synthetic.invalid\r\n');break
    case 'AUTH':if(argument.startsWith('PLAIN ')){const parts=Buffer.from(argument.slice(6),'base64').toString().split('\0'),valid=parts.at(-1)===password&&parts.at(-2)===user;socket.write(valid?'235 authenticated\r\n':'535 authentication failed\r\n');if(valid)state.onAuthenticated?.()}else{authLogin=1;socket.write('334 VXNlcm5hbWU6\r\n')}break
    case 'MAIL':wire.mailCommands++;recipients=[];socket.write('250 sender ok\r\n');break
    case 'RCPT':{const address=argument.match(/<([^>]+)>/)?.[1]||'';wire.recipients.push(address);if(state.reject.has(address))socket.write('550 synthetic recipient refused\r\n');else{recipients.push(address);socket.write('250 recipient ok\r\n')}break}
    case 'DATA':state.onData?.();data=true;socket.write('354 end with dot\r\n');break
    case 'RSET':socket.write('250 reset\r\n');break
    case 'QUIT':socket.end('221 bye\r\n');break
    default:socket.write('500 unsupported synthetic command\r\n')
   }
  }})
 })
 const imap=createServer(socket=>{
  attach(socket);wire.imapConnections++;socket.write('* OK synthetic IMAP4rev1\r\n');let buffer=''
  socket.on('data',value=>{buffer+=value;for(let end=buffer.indexOf('\r\n');end>=0;end=buffer.indexOf('\r\n')){const line=buffer.slice(0,end);buffer=buffer.slice(end+2);const [tag,command,...rest]=line.split(' '),argument=rest.join(' ');wire.imapCommands.push(command.toUpperCase()+(command.toUpperCase()==='UID'?' '+rest[0].toUpperCase():''))
   if(command.toUpperCase()==='CAPABILITY')socket.write('* CAPABILITY IMAP4rev1\r\n'+tag+' OK capabilities\r\n')
   else if(command.toUpperCase()==='LOGIN'){const valid=line.includes(user)&&line.includes(password);socket.write(tag+(valid?' OK authenticated\r\n':' NO authentication failed\r\n'))}
   else if(['SELECT','EXAMINE'].includes(command.toUpperCase()))socket.write('* '+state.messages.size+' EXISTS\r\n* OK [UIDVALIDITY '+state.validity+'] stable namespace\r\n'+tag+' OK [READ-ONLY] selected\r\n')
   else if(command.toUpperCase()==='UID'&&rest[0].toUpperCase()==='SEARCH')socket.write('* SEARCH '+[...state.messages.keys()].join(' ')+'\r\n'+tag+' OK searched\r\n')
   else if(command.toUpperCase()==='UID'&&rest[0].toUpperCase()==='FETCH'){const uid=rest[1],raw=state.messages.get(uid);if(state.failUid===uid||!raw)socket.write(tag+' NO synthetic fetch failure\r\n');else{socket.write('* 1 FETCH (UID '+uid+' BODY[] {'+raw.length+'}\r\n');socket.write(raw);socket.write(' FLAGS ())\r\n'+tag+' OK fetched\r\n')}}
   else if(command.toUpperCase()==='LOGOUT')socket.end('* BYE leaving\r\n'+tag+' OK logout\r\n')
   else socket.write(tag+' BAD unsupported synthetic command\r\n')
  }})
 })
 await Promise.all([new Promise(r=>smtp.listen(0,'127.0.0.1',r)),new Promise(r=>imap.listen(0,'127.0.0.1',r))])
 return{wire,state,password,user,sockets,config:{label:'合成办案邮箱',address:user,smtp_host:'127.0.0.1',smtp_port:smtp.address().port,smtp_username:user,smtp_security:'plain',smtp_password:password,imap_host:'127.0.0.1',imap_port:imap.address().port,imap_username:user,imap_security:'plain',imap_password:password,mailbox:'INBOX'},async close(){for(const socket of sockets)socket.destroy();await Promise.all([new Promise(r=>smtp.close(r)),new Promise(r=>imap.close(r))])}}
}
