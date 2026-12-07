import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matchesQuickFilter, quickFilterFolder } from "../src/lib/mail-search.ts";
import { mailboxMessages } from "../src/lib/mailbox-navigation.ts";

const inbox={name:"Caixa de entrada",role:"inbox"} as const;
const base={accountId:"a",folder:inbox.name,isRead:true,isFlagged:false,isPinned:false,hasAttachments:false,from:{email:"user@example.test"}};
const items=[
  {...base,id:"read"},
  {...base,id:"unread",isRead:false},
  {...base,id:"flagged",isFlagged:true,snoozedUntil:"2099-01-01"},
  {...base,id:"pinned",isPinned:true},
  {...base,id:"attachment",hasAttachments:true},
  {...base,id:"other-account",accountId:"b",isRead:false,isFlagged:true},
  {...base,id:"trash",folder:"Lixeira",isRead:false,isPinned:true},
];
const scope=mailboxMessages(items,["a","b"],"a");
const ids=(list:typeof items)=>list.map(item=>item.id);
test("each explicit tab shows every matching message in the current folder and account",()=>{
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"unread","focused",true)),["unread"]);
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"flagged","other",true)),["flagged"]);
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"pinned","other",true)),["pinned"]);
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"attachments","focused",true)),["attachment"]);
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"all","all",false)),["read","unread","pinned","attachment"]);
  assert.deepEqual(ids(quickFilterFolder(scope,inbox,"all","focused",true)),["pinned"]);
});
test("counts and matches update when native message flags change",()=>{
  assert.equal(quickFilterFolder(scope,inbox,"unread","all",false).length,1);
  const updated=scope.map(item=>item.id==="unread"?{...item,isRead:true,isFlagged:true,isPinned:true}:item);
  assert.equal(quickFilterFolder(updated,inbox,"unread","all",false).length,0);
  assert.deepEqual(ids(quickFilterFolder(updated,inbox,"flagged","all",false)),["unread","flagged"]);
  assert.deepEqual(ids(quickFilterFolder(updated,inbox,"pinned","all",false)),["unread","pinned"]);
  assert.equal(matchesQuickFilter({...base,isRead:undefined} as unknown as typeof base,"unread"),false);
});
test("the reader uses one predicate for unread count and list, and all tabs use a flat list",()=>{
  const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
  assert.ok(app.includes('visibleUnreadCount=quickFilterFolder(messages,folder,"unread","all",false).length'));
  assert.ok(app.includes('baseFolderMessages=quickFilterFolder(messages,folder,quickFilter'));
  assert.ok(app.includes('conversationView&&quickFilter==="all"'));
  assert.ok(app.includes('items={folderMessages}'));
  assert.ok(app.includes('renderItem={renderMessageRow}'));
  assert.doesNotMatch(app,/collapsedGroups|messageGroups|message-group-header/);
  for(const filter of ["all","unread","flagged","pinned","attachments"]){
    assert.ok(app.includes('aria-pressed={quickFilter==="'+filter+'"} onClick={()=>chooseQuickFilter("'+filter+'")}'));
  }
});
