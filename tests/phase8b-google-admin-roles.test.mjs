import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as endpoint} from '../functions/api/auth/admin/preview-role.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'role-test'};
const now=Math.floor(Date.now()/1000);
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,email:'demo@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const owner=await token(ADMIN_UID),delegate=await token('syntheticGoogleObserver'),unknown=await token('unlistedGoogle'),student=await token('student_'+'a'.repeat(32));
const originalFetch=globalThis.fetch;
globalThis.fetch=async url=>{
  assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  return new Response(JSON.stringify({keys:[jwk]}));
};
test.after(()=>{globalThis.fetch=originalFetch;});
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('serverless/d1-phase8b-preview-google-admin-roles.sql','utf8'));
  sqlite.exec(readFileSync('serverless/d1-phase8b-preview-google-admin-invites.sql','utf8'));
  const queries=[];
  const db={prepare(sql){queries.push(sql);return {bind(...args){return {async first(){return sqlite.prepare(sql).get(...args)??null;}};}};}};
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true'};
  const request=(jwt,opts={})=>new Request(opts.url??'https://'+HOST+'/api/auth/admin/preview-role',{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...(opts.origin?{origin:opts.origin}:{})},body:JSON.stringify(opts.body??{})});
  const send=(jwt,opts={})=>endpoint({request:request(jwt,opts),env:{...env,...opts.env}});
  const insert=(uid,active=1,by=ADMIN_UID)=>sqlite.prepare("INSERT INTO preview_google_admin_roles VALUES (?,'observer',?,?,?)").run(uid,active,by,now);
  return {sqlite,queries,request,send,insert};
}
test('signed bootstrap owner stays authorized; empty registry grants nobody else',async()=>{
  const f=fixture();try{
    const r=await f.send(owner);assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
    assert.deepEqual(await r.json(),{mode:'preview-google-role-discovery',role:'owner'});
    assert.equal(f.queries.length,0);
    assert.equal(await verifiedGoogleAdmin(f.request(owner)),true);
    for(const jwt of [delegate,unknown,student,null])assert.equal((await f.send(jwt)).status,403);
    assert.equal(await verifiedGoogleAdmin(f.request(delegate)),false);
  }finally{f.sqlite.close();}
});
test('only active owner-granted verified Google observer can discover own role; no privilege expansion',async()=>{
  const f=fixture();try{
    f.insert('syntheticGoogleObserver');
    f.insert('unlistedGoogle',1,'differentGrantor');
    const before=f.sqlite.prepare('SELECT * FROM preview_google_admin_roles ORDER BY firebase_uid').all();
    const r=await f.send(delegate);assert.equal(r.status,200);
    assert.deepEqual(await r.json(),{mode:'preview-google-role-discovery',role:'observer'});
    assert.equal(await verifiedGoogleAdmin(f.request(delegate)),false);
    assert.equal((await f.send(unknown)).status,403);
    for(const changes of [{email_verified:false},{email_verified:'true'},{email:undefined},{firebase:{sign_in_provider:'custom'}},{aud:'wrong'},{iss:'wrong'},{user_id:'mismatch'},{exp:now-1},{iat:now+60}]){
      assert.equal((await f.send(await token('syntheticGoogleObserver',changes))).status,403);
    }
    assert.equal((await f.send(delegate,{body:{uid:ADMIN_UID}})).status,400);
    assert.deepEqual(f.sqlite.prepare('SELECT * FROM preview_google_admin_roles ORDER BY firebase_uid').all(),before);
    f.sqlite.prepare('UPDATE preview_google_admin_roles SET active=0 WHERE firebase_uid=?').run('syntheticGoogleObserver');
    assert.equal((await f.send(delegate)).status,403);
    assert.throws(()=>f.insert('student_'+'a'.repeat(32)));
    assert.throws(()=>f.sqlite.prepare("UPDATE preview_google_admin_roles SET role='owner'").run());
  }finally{f.sqlite.close();}
});
test('default off, wrong host, wrong origin, missing Preview DB, missing table and forged signature fail closed',async()=>{
  const f=fixture();try{
    for(const opts of [{env:{PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:undefined}},{env:{PHASE4_PREVIEW_HOST_OPT_IN:'false'}},{url:'https://duongtrcnhiem-test.pages.dev/api/auth/admin/preview-role'},{url:'https://other.duongtrcnhiem-test.pages.dev/api/auth/admin/preview-role'}])assert.equal((await f.send(owner,opts)).status,404);
    assert.equal((await f.send(owner,{origin:'https://evil.invalid'})).status,403);
    assert.equal((await f.send(owner,{url:'https://'+HOST+'/api/auth/admin/preview-role?uid=x'})).status,400);
    assert.equal((await f.send(owner,{env:{AUTH_DB_PREVIEW:undefined}})).status,503);
    assert.equal((await f.send(delegate.slice(0,delegate.lastIndexOf('.')+1)+'AAAA')).status,403);
    f.sqlite.exec('DROP TABLE preview_google_admin_roles');
    assert.equal((await f.send(delegate)).status,503);
    assert.equal((await f.send(owner)).status,200);
    assert.equal(await verifiedGoogleAdmin(f.request(owner)),true);
  }finally{f.sqlite.close();}
});
test('existing Admin authorization and frontend gates remain separate',()=>{
  for(const path of ['functions/api/auth/admin/demo.js','functions/api/auth/admin/unit-accounts.js','functions/api/demo-quiz/admin.js','functions/api/demo-quiz/preflight.js','functions/api/phase7/preflight.js','functions/api/phase5/attempts/admin.js','functions/api/phase6/admin/drafts.js','functions/api/phase6/admin/publish.js','functions/api/phase6/results/admin.js']){
    const source=readFileSync(path,'utf8');assert.match(source,/verifiedGoogleAdmin\(request\)/);assert.doesNotMatch(source,/readPreviewGoogleAdminRole/);
  }
  assert.match(readFileSync('src/utils/phase8aPreviewSession.ts','utf8'),/verifiedAdminUid===adminUid/);
  assert.match(readFileSync('src/utils/phase8aDirectGoogleAdmin.ts','utf8'),/user.uid!==expectedUid/);
});

test('legacy role discovery excludes retained pilot provenance, fails closed if invite history unavailable',async()=>{
 const f=fixture();try{
  f.insert('syntheticGoogleObserver');
  f.sqlite.prepare("INSERT INTO preview_google_admin_invites(invite_id,code_hash,email_hash,created_by,created_at,expires_at,state,candidate_uid,approval_nonce,approved_at) VALUES (?,?,?,?,?,?,'approved',?,?,?)").run('a'.repeat(32),'b'.repeat(64),'c'.repeat(64),ADMIN_UID,now-10,now+100,'syntheticGoogleObserver','t82_'+'d'.repeat(32),now);
  assert.equal((await f.send(delegate)).status,403);
  f.sqlite.exec('DROP TABLE preview_google_admin_invites');
  assert.equal((await f.send(delegate)).status,503);
  assert.equal((await f.send(owner)).status,200);
 }finally{f.sqlite.close();}
});
