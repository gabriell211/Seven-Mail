import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const app=readFileSync(new URL("../src/App.tsx",import.meta.url),"utf8");
const filters=readFileSync(new URL("../src/lib/mail-search.ts",import.meta.url),"utf8");
test("mail list has no redundant advanced filters or invisible filter state",()=>{
 assert.doesNotMatch(app,/mail-advanced-filters|advancedFiltersOpen|periodFilter|senderFilter|priorityFilter/);
 assert.match(app,/quickFilterFolder\(messages,folder,quickFilter,/);
 assert.match(filters,/matchesQuickFilter\(message,filter\)/);
 assert.match(app,/chooseQuickFilter\("unread"\)/);
 assert.match(app,/setQuickFilter\(filter\)/);
});
