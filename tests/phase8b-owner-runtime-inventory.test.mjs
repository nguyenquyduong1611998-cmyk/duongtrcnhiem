import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
const manifest=JSON.parse(readFileSync(new URL('./fixtures/phase8b-owner-runtime-inventory.json',import.meta.url),'utf8'));
const scope=p=>/^(functions|src|serverless|public|scripts)\//.test(p)||!p.includes('/');
const tracked=()=>execFileSync('git',['ls-files','-z'],{encoding:'utf8',maxBuffer:8*1024*1024}).split('\0').filter(Boolean).filter(scope).sort();
const hash=bytes=>createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
test('review inventory covers every tracked runtime-scope file and exact Git blob content',()=>{
  assert.deepEqual(tracked(),Object.keys(manifest.blobs).sort(),'New or removed runtime files require inventory review');
  for(const [path,expected] of Object.entries(manifest.blobs)){
    assert.equal(lstatSync(path).isFile(),true,path);
    assert.equal(hash(readFileSync(path)),expected,'Source changed: review '+path+' before updating the inventory');
  }
});
test('every API route has explicit method, principal, effect, actions and integration gate',()=>{
  const paths=tracked().filter(p=>p.startsWith('functions/api/'));
  assert.equal(manifest.endpoints.length,26);
  assert.deepEqual(manifest.endpoints.map(x=>x.path).sort(),paths);
  for(const x of manifest.endpoints){
    assert.ok(['GET','POST'].includes(x.method),x.path);
    assert.ok(['read','write','mixed'].includes(x.effect),x.path);
    assert.ok(x.principal&&x.actions&&x.gate,x.path);
    const body=readFileSync(x.path,'utf8');
    assert.match(body,new RegExp('export async function onRequest'+(x.method==='GET'?'Get':'Post')+'\\b'),x.path);
    if(x.principal==='fixed-owner')assert.match(body,/await verifiedGoogleAdmin\(request\)/,x.path);
  }
  assert.equal(manifest.endpoints.filter(x=>x.principal==='fixed-owner').length,11);
  assert.equal(manifest.endpoints.filter(x=>x.principal.startsWith('fixed-owner')).length,15);
});
test('current fixed UID and legacy browser/Firestore dependencies remain explicit NO-GO items',()=>{
  const auth=readFileSync('functions/_shared/auth.mjs','utf8');
  assert.match(auth,/verifiedGoogleIdentity\(request,ADMIN_UID\)/);
  assert.match(readFileSync('functions/_shared/phase8b-google-admin-roles.mjs','utf8'),/identity\.uid===ADMIN_UID/);
  assert.match(readFileSync('functions/_shared/phase8b-google-admin-invites.mjs','utf8'),/identity\.uid!==ADMIN_UID/);
  assert.match(readFileSync('functions/_shared/phase8b-owner-nominations.mjs','utf8'),/identity\.uid!==ADMIN_UID/);
  assert.match(readFileSync('src/App.tsx','utf8'),/BOOTSTRAPPED_ADMIN_UID/);
  assert.match(readFileSync('src/utils/firebaseSync.ts','utf8'),/assertLegacySyncEnabled/);
  for(const file of ['firestore.rules','firestore.staging.rules'])assert.match(readFileSync(file,'utf8'),/isBootstrappedAdmin\(/,file);
});
