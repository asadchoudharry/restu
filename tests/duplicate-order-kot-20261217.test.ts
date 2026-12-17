import test from 'node:test';
import assert from 'node:assert/strict';
import { deltaOrderItems, findRecentDuplicateOrder, orderItemsFingerprint } from '../server/services/order-dedupe.ts';
import fs from 'node:fs';
const items=[{itemId:'a',qty:2,courseNo:1,seatNo:1},{itemId:'b',qty:1,courseNo:1,seatNo:2}];
test('same table identical FIRE within window is duplicate',()=>{
 const o={channel:'DINE_IN',tableId:'t1',status:'FIRED',createdAt:new Date().toISOString(),items};
 assert.equal(findRecentDuplicateOrder([o],{channel:'DINE_IN',tableId:'t1',mode:'FIRE',items:[...items].reverse()}),o);
 assert.equal(findRecentDuplicateOrder([o],{channel:'DINE_IN',tableId:'t1',mode:'FIRE',items:[{itemId:'c',qty:1}]}),undefined);
 assert.equal(findRecentDuplicateOrder([{...o,createdAt:new Date(Date.now()-120000).toISOString()}],{channel:'DINE_IN',tableId:'t1',mode:'FIRE',items}),undefined);
});
test('delta only new/changed qty',()=>{
 assert.deepEqual(deltaOrderItems(items,[{itemId:'a',qty:3,courseNo:1,seatNo:1},{itemId:'b',qty:1,courseNo:1,seatNo:2},{itemId:'c',qty:1}]).map(i=>[i.itemId,i.qty]),[['a',1],['c',1]]);
 assert.equal(orderItemsFingerprint(items),orderItemsFingerprint([...items].reverse()));
});
test('client locks and stable keys wired',()=>{
 const w=fs.readFileSync('src/components/WaiterHandheldWorkspace.tsx','utf8');
 const t=fs.readFileSync('src/components/TillWorkspace.tsx','utf8');
 const s=fs.readFileSync('server.ts','utf8');
 assert.match(w,/sendingRef\.current/); assert.match(w,/idempotencyKey: submissionRef/); assert.match(w,/duplicate blocked/);
 assert.match(t,/submittingRef\.current/); assert.match(t,/already sent to kitchen/);
 assert.match(s,/findRecentDuplicateOrder/); assert.match(s,/kotItems: \[\]/);
});
