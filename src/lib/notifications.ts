import {invoke} from "@tauri-apps/api/core";
import type {CalendarEvent,ContactItem,MailMessage,TaskItem} from "../types";
import {bridge} from "./bridge";
import {mailToastPayload,contactAvatar} from "./mail-toast";


// Native submission is not proof of display: the OS can suppress a toast.
async function submit(title:string,body:string):Promise<boolean>{
 try{await invoke("show_native_notification",{title,body});return true;}catch{return false;}
}
export async function notifyNewMessages(messages:MailMessage[]):Promise<boolean>{
 const payload=mailToastPayload(messages);
 if(!payload)return false;
 if(payload.accountId&&payload.messageId){
   const message=messages.find(item=>item.accountId===payload.accountId&&item.id===payload.messageId);
   if(message){
     const contacts=await bridge.listWorkspace<ContactItem>("contact").catch(()=>[]);
     payload.avatarDataUrl=contactAvatar(message,contacts.map(item=>item.payload));
   }
 }
 try{await invoke("show_mail_notification",{payload});return true;}catch{return false;}
}
export async function notifyTaskReminder(task:TaskItem):Promise<boolean>{
 const date=task.dueAt?new Date(task.dueAt):null;
 const due=date&&Number.isFinite(date.getTime())?date.toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):null;
 return submit("Lembrete de tarefa",due?`${task.title} · vence ${due}`:task.title);
}
export async function notifyCalendarReminder(event:CalendarEvent):Promise<boolean>{
 const date=new Date(event.startAt);
 const starts=Number.isFinite(date.getTime())?date.toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}):"";
 return submit("Lembrete de evento",starts?`${event.title} · ${starts}`:event.title);
}
