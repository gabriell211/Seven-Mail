import type {MailMessage,ContactItem} from "../types";
import {freshNotificationMessages} from "./notification-policy.ts";
export type MailToastPayload={sender:string;subject:string;preview:string;accountId?:string;messageId?:string;avatarDataUrl?:string};
type ToastMessage=Pick<MailMessage,"accountId"|"id"|"folder"|"isRead"|"isMuted"|"from"|"subject"|"preview">;
export function mailToastPayload(messages:readonly ToastMessage[]):MailToastPayload|undefined{
 const fresh=freshNotificationMessages(messages,new Set());
 if(!fresh.length)return undefined;
 if(fresh.length>1)return {sender:"Seven Mail",subject:`${fresh.length} novas mensagens`,preview:"Abra a caixa de entrada para ler."};
 const message=fresh[0];
 return {sender:message.from.name?.trim()||message.from.email||"Nova mensagem",subject:message.subject.trim()||"(sem assunto)",preview:message.preview.replace(/\s+/g," ").trim().slice(0,320),accountId:message.accountId,messageId:message.id};
}
export function contactAvatar(message:Pick<MailMessage,"accountId"|"from">,contacts:readonly ContactItem[]):string|undefined{
 const email=message.from.email.trim().toLowerCase();
 if(!email)return undefined;
 const contact=contacts.find(item=>(!item.accountId||item.accountId===message.accountId)&&[item.email,...(item.emails??[])].some(value=>value.trim().toLowerCase()===email)&&/^data:image\/(png|jpeg);base64,[a-z0-9+/=]+$/i.test(item.photoDataUrl??"")&&(item.photoDataUrl?.length??0)<=350_000);
 return contact?.photoDataUrl;
}
export function parseMailToastLink(value:string):{kind:"inbox"}|{kind:"open";accountId:string;messageId:string}|undefined{
 try{
   const url=new URL(value);
   if(url.protocol!=="seven-mail:"||url.hostname!=="notification"||url.username||url.password||url.port||url.hash)return undefined;
   if(url.pathname==="/inbox"&&!url.search)return {kind:"inbox"};
   if(url.pathname!=="/open")return undefined;
   const accountId=url.searchParams.get("account"),messageId=url.searchParams.get("message");
   if(!accountId||!messageId||accountId.length>180||messageId.length>180||url.searchParams.getAll("account").length!==1||url.searchParams.getAll("message").length!==1)return undefined;
   return {kind:"open",accountId,messageId};
 }catch{return undefined;}
}
