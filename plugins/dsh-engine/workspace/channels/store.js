import {DatabaseSync} from 'node:sqlite'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

export function openChannelStore(dataDir){
  const directory=join(dataDir,'modules')
  mkdirSync(directory,{recursive:true})
  const db=new DatabaseSync(join(directory,'channels.sqlite'))
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS channel_accounts(
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, provider TEXT NOT NULL,label TEXT NOT NULL,
      status TEXT CHECK(status IN ('uninstalled','installing','ready','needs_reconnect','disabled')),
      credentialsRef TEXT NOT NULL,threadBinding TEXT,caseId TEXT,peer TEXT,cursor TEXT,sourceVersion INTEGER,createdAt INTEGER);
    CREATE TABLE IF NOT EXISTS channel_messages(
      id TEXT PRIMARY KEY,accountId TEXT NOT NULL,direction TEXT CHECK(direction IN('inbox','outbox')),
      externalMsgId TEXT,threadId TEXT NOT NULL,caseId TEXT NOT NULL,summaryJson TEXT,status TEXT,createdAt INTEGER,
      UNIQUE(accountId,externalMsgId));
    UPDATE channel_messages SET status='unknown' WHERE status='sending';
    UPDATE channel_accounts SET status='needs_reconnect' WHERE status='installing';`)
  return {
    run:(sql,...args)=>db.prepare(sql).run(...args),
    get:(sql,...args)=>db.prepare(sql).get(...args),
    all:(sql,...args)=>db.prepare(sql).all(...args),
    close:()=>db.close()
  }
}
