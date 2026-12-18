import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read=(p:string)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('tenant gemini settings secure wiring',()=>{
  const svc=read('server/services/gemini-tenant.ts');
  assert.match(svc,/encryptByocSecret/); assert.match(svc,/maskSecret/);
  assert.match(svc,/GEMINI_AI/);
  const route=read('server/routes/ai-bi.ts');
  assert.match(route,/gemini-settings/); assert.match(route,/adminOnly/);
  const ui=read('src/components/AiBusinessIntelligenceHub.tsx');
  assert.match(ui,/Gemini API Settings/); assert.match(ui,/type="password"/);
  const srv=read('server.ts');
  assert.equal((srv.match(/resolveGeminiCreds/g)||[]).length>=4,true);
});
