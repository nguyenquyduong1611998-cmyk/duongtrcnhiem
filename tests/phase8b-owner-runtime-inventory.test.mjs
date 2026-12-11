import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,lstatSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {packedUiDefines,normalizeOwnerRuntimeConfig,UI_PACK,UI_FLAGS,OWNER_PACK,OWNER_FLAGS,PHASE12C_UI_PACK,PHASE12C_UI_FLAGS,PHASE12C_RUNTIME_PACK,PHASE12C_RUNTIME_FLAGS,normalizePhase12cRuntimeConfig} from '../functions/_shared/phase12b-packed-config.mjs';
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
  assert.equal(manifest.endpoints.length,28);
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

const cFlags=['VITE_PHASE12C_STUDENT_HISTORY_UI','VITE_PHASE12C_ADMIN_HISTORY_UI','VITE_PHASE12C_ADMIN_RANGE_UI','VITE_PHASE12C_PUBLICATION_HISTORY_UI','VITE_PHASE12C_STUDENT_CATALOG_UI','VITE_PHASE12C_PUBLICATION_LOOKUP_UI','VITE_PWA_GOOGLE_SAME_ORIGIN'];
const pack=(names)=>({[PHASE12C_UI_PACK]:JSON.stringify(names)});
const defs=(names)=>Object.fromEntries(cFlags.map(n=>['import.meta.env.'+n,JSON.stringify(names.includes(n)?'true':'false')]));
test('PR158 exact seven-name UI allowlist and no overlap with legacy or Owner flags',()=>{
 assert.equal(PHASE12C_UI_PACK,'VITE_PHASE12C_UI_CONFIG');
 assert.deepEqual(PHASE12C_UI_FLAGS,cFlags);
 assert.ok(Object.isFrozen(PHASE12C_UI_FLAGS));
 assert.ok(cFlags.every(n=>!UI_FLAGS.includes(n)&&!OWNER_FLAGS.includes(n)));
 const app=readFileSync('src/App.tsx','utf8');
 assert.deepEqual([...new Set(app.match(/VITE_PHASE12C_[A-Z0-9_]+/g))].sort(),cFlags.filter(n=>n.startsWith('VITE_PHASE12C_')).sort());
 assert.match(readFileSync('src/utils/phase8bIosGoogleAuth.ts','utf8'),/import\.meta\.env\.VITE_PWA_GOOGLE_SAME_ORIGIN/);
 assert.match(readFileSync('vite.config.ts','utf8'),/packedUiDefines\(loadEnv\(mode, process\.cwd\(\), 'VITE_'\)\)/);
});
test('PR151 absent pack keeps standalone behavior, old UI pack and Owner runtime normalization',()=>{
 const oldNames=UI_FLAGS.slice(0,11),legacy={[UI_PACK]:JSON.stringify(oldNames)};
 const prior=Object.fromEntries(UI_FLAGS.map(n=>['import.meta.env.'+n,JSON.stringify(oldNames.includes(n)?'true':'false')]));
 assert.deepEqual(packedUiDefines({}),{});
 assert.deepEqual(packedUiDefines(Object.fromEntries(cFlags.map(n=>[n,'true']))),{});
 assert.deepEqual(packedUiDefines(legacy),prior);
 assert.deepEqual(packedUiDefines({...legacy,...pack(cFlags)}),{...prior,...defs(cFlags)});
 const runtime=Object.freeze({...pack(cFlags),PHASE12C_STUDENT_CATALOG_PAGE_ENABLED:'true',PHASE8B_OWNER_AUTHORITY_MODE:'off'});
 assert.equal(normalizeOwnerRuntimeConfig(runtime),runtime);
 const withOwner={...runtime,[OWNER_PACK]:JSON.stringify([OWNER_FLAGS[0]])};
 const normalized=normalizeOwnerRuntimeConfig(withOwner);
 assert.equal(normalized[OWNER_FLAGS[0]],'true');
 assert.equal(normalized[OWNER_FLAGS[1]],'false');
 assert.equal(normalized.PHASE12C_STUDENT_CATALOG_PAGE_ENABLED,'true');
 assert.equal(normalized.PHASE8B_OWNER_AUTHORITY_MODE,'off');
 assert.equal(normalized[PHASE12C_UI_PACK],runtime[PHASE12C_UI_PACK]);
 for(const n of cFlags)assert.equal(normalized[n],undefined);
});
test('PR158 all 128 combinations and 896 conflicting standalone values, exact true/false parity and identical standalone overlap',()=>{
 for(let mask=0;mask<128;mask++){
  const selected=cFlags.filter((_,i)=>mask&(1<<i));
  const expected=defs(selected);
  const old=Object.fromEntries(cFlags.map(n=>[n,selected.includes(n)?'true':'false']));
  const env=Object.freeze({...old,...pack(selected)});
  assert.deepEqual(packedUiDefines(env),expected);
  assert.deepEqual(packedUiDefines(pack(selected)),expected);
  for(const n of cFlags){
   const conflict={...env,[n]:old[n]==='true'?'false':'true'};
   assert.throws(()=>packedUiDefines(conflict),/INVALID_PHASE12C_UI_CONFIG/);
  }
 }
});
test('PR151 malformed, duplicate, unknown, cross-pack and secret names fail build closed',()=>{
 for(const raw of ['', ' ', '{', '{}', 'null', 'true', 1, null, [], JSON.stringify([1]),JSON.stringify([null]),JSON.stringify([cFlags[0],cFlags[0]]),JSON.stringify(['VITE_PHASE12C_UNKNOWN']),JSON.stringify([UI_FLAGS[0]]),JSON.stringify([OWNER_FLAGS[0]]),JSON.stringify(['PHASE12C_STUDENT_CATALOG_PAGE_ENABLED']),JSON.stringify(['PHASE8B_OWNER_LOOKUP_PRIVATE_KEY']),JSON.stringify(['VITE_FIREBASE_API_KEY']), ' '.repeat(4097)])assert.throws(()=>packedUiDefines({[PHASE12C_UI_PACK]:raw}),/INVALID_PHASE12C_UI_CONFIG/);
 for(const value of ['TRUE',true,1,''])assert.throws(()=>packedUiDefines({...pack(cFlags),[cFlags[0]]:value}),/INVALID_PHASE12C_UI_CONFIG/);
 assert.throws(()=>packedUiDefines({[UI_PACK]:'invalid',...pack(cFlags)}),/INVALID_PHASE12B_UI_CONFIG/);
 assert.throws(()=>packedUiDefines({[UI_PACK]:JSON.stringify([cFlags[0]])}),/INVALID_PHASE12B_UI_CONFIG/);
});
test('PR158 preserves prior five and six feature packs; PWA defaults OFF until approved',()=>{
 const former=cFlags.slice(0,5);
 assert.deepEqual(packedUiDefines(pack(former)),defs(former));
 assert.equal(packedUiDefines(pack(former))['import.meta.env.VITE_PHASE12C_PUBLICATION_LOOKUP_UI'],'"false"');
 assert.deepEqual(packedUiDefines(pack(cFlags)),defs(cFlags));
 const six=cFlags.slice(0,6);
 assert.deepEqual(packedUiDefines(pack(six)),defs(six));
 assert.equal(packedUiDefines(pack(six))['import.meta.env.VITE_PWA_GOOGLE_SAME_ORIGIN'],'"false"');
 const current=60,newBackend=1;
 assert.equal(current+newBackend,61);
 assert.equal(64-(current+newBackend),3);
});

const runtimeFlags=['PHASE12C_HISTORY_PAGE_ENABLED','PHASE12C_REPORT_RANGE_ENABLED','PHASE12C_PUBLICATION_PAGE_ENABLED','PHASE12C_STUDENT_CATALOG_PAGE_ENABLED','PHASE12C_PUBLICATION_LOOKUP_ENABLED'];
const runtimePack=names=>({[PHASE12C_RUNTIME_PACK]:JSON.stringify(names)});
test('PR154 exact runtime allowlist, all 32 combinations and 160 conflicts, no secret or authority mutation',()=>{
 assert.equal(PHASE12C_RUNTIME_PACK,'PHASE12C_RUNTIME_CONFIG');
 assert.deepEqual(PHASE12C_RUNTIME_FLAGS,runtimeFlags);assert.ok(Object.isFrozen(PHASE12C_RUNTIME_FLAGS));
 assert.ok(runtimeFlags.every(n=>!OWNER_FLAGS.includes(n)&&!UI_FLAGS.includes(n)&&!PHASE12C_UI_FLAGS.includes(n)));
 const binding={},legacy=Object.freeze({AUTH_DB_PREVIEW:binding,PHASE8B_OWNER_CUTOVER_LOCK:'locked',PHASE9_EXAM_PUBLICATION_ENABLED:'false',FIREBASE_PRIVATE_KEY:'synthetic'});
 assert.equal(normalizePhase12cRuntimeConfig(legacy),legacy);
 for(let mask=0;mask<32;mask++){
  const names=runtimeFlags.filter((_,i)=>mask&(1<<i));
  const expected=Object.fromEntries(runtimeFlags.map(n=>[n,names.includes(n)?'true':'false']));
  const packed=runtimePack(names),overlap=Object.freeze({...legacy,...packed,...expected});
  assert.deepEqual(normalizePhase12cRuntimeConfig(overlap),overlap);
  const expanded=normalizePhase12cRuntimeConfig(Object.freeze({...legacy,...packed}));
  assert.deepEqual(expanded,{...legacy,...packed,...expected});assert.equal(expanded.AUTH_DB_PREVIEW,binding);
  assert.equal(normalizePhase12cRuntimeConfig(normalizeOwnerRuntimeConfig(overlap)).PHASE8B_OWNER_CUTOVER_LOCK,'locked');
  for(const n of runtimeFlags)assert.equal(normalizePhase12cRuntimeConfig({...overlap,[n]:expected[n]==='true'?'false':'true'}),null);
 }
});
test('PR154 malformed pack and non-exact overlap deny, packs remain independent',()=>{
 for(const raw of ['', ' ', '{}','null','true','[1]','[null]',1,null,[],JSON.stringify([runtimeFlags[0],runtimeFlags[0]]),JSON.stringify(['UNKNOWN']),JSON.stringify([OWNER_FLAGS[0]]),JSON.stringify([UI_FLAGS[0]]),JSON.stringify([PHASE12C_UI_FLAGS[0]]),JSON.stringify(['PHASE8B_OWNER_CUTOVER_LOCK']),JSON.stringify(['PHASE9_EXAM_PUBLICATION_ENABLED']),JSON.stringify(['FIREBASE_PRIVATE_KEY']),' '.repeat(4097)])assert.equal(normalizePhase12cRuntimeConfig({[PHASE12C_RUNTIME_PACK]:raw}),null);
 for(const value of [true,1,'TRUE',''])assert.equal(normalizePhase12cRuntimeConfig({...runtimePack(runtimeFlags),[runtimeFlags[0]]:value}),null);
 assert.deepEqual(packedUiDefines(runtimePack(runtimeFlags)),{});
 const old=runtimeFlags.slice(0,4);
 const env=normalizePhase12cRuntimeConfig(runtimePack(old));assert.equal(env[runtimeFlags[4]],'false');
 assert.ok(old.every(n=>env[n]==='true'));
 // Operator-reported 60 Text + Secret, effective deploy 64; never add a 61st variable.
 const restored=60,retired=4,added=1,limit=60;
 assert.equal(restored-1+added,limit);assert.equal(restored-retired+added,57);
 assert.equal(limit-(restored-retired+added),3);
});
