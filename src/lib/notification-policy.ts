export type NotificationMessage={id:string;accountId:string;folder:string;isRead:boolean;isMuted?:boolean|null;from:{name?:string|null;email:string};subject:string;receivedAt?:string};
export function freshNotificationMessages<T extends NotificationMessage>(messages:readonly T[],seen:Set<string>):T[]{
 const fresh:T[]=[];
 for(const message of messages){
  if(message.folder!=="Caixa de entrada"||message.isRead!==false||message.isMuted)continue;
  const key=JSON.stringify([message.accountId,message.id]);
  if(seen.has(key))continue;
  seen.add(key);fresh.push(message);
 }
 while(seen.size>4096){const first=seen.values().next();if(first.done)break;seen.delete(first.value);}
 return fresh;
}
/** Historical backfill is visible in the inbox without flooding desktop alerts. */
export function recentNotificationMessages<T extends NotificationMessage>(messages:readonly T[], now:number):T[]{
 return messages.filter(message=>{
  const received=Date.parse(message.receivedAt??"");
  return Number.isFinite(received)&&received>=now-30*60_000&&received<=now+5*60_000;
 });
}
export function notificationPayloads(messages:readonly NotificationMessage[]):{title:string;body:string}[]{
 const unread=freshNotificationMessages(messages,new Set());
 if(unread.length===0)return [];
 if(unread.length===1){const message=unread[0];return [{title:message.from.name?.trim()||message.from.email||"Nova mensagem",body:message.subject.trim()||"(sem assunto)"}];}
 return [{title:"Seven Mail",body:`${unread.length} novas mensagens`}];
}
