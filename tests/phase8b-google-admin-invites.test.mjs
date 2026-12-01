import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as inviteEndpoint} from '../functions/api/auth/admin/preview-invite.js';
import {onRequestPost as roleEndpoint} from '../functions/api/auth/admin/preview-role.js';
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'invite-test'};
const now=Math.floor(Date.now()/1000),address='observer@example.invalid',uid='syntheticObserver52';
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
async function token(uid,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,iat:now,exp:now+3600,email:address,email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const owner=await token(ADMIN_UID),candidate=await token(uid),wrong=await token('wrongGoogle',{email:'other@example.invalid'}),sameEmailOther=await token('otherUid');
const originalFetch=globalThis.fetch;
globalThis.fetch=async url=>{
  assert.equal(url,'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com');
  return new Response(JSON.stringify({keys:[jwk]}));
};
test.after(()=>{globalThis.fetch=originalFetch;});
function fixture(){
  const sqlite=new DatabaseSync(':memory:');
  let clock=now;
  sqlite.function('unixepoch',()=>clock);
  for(const p of ['serverless/d1-phase8b-preview-google-admin-roles.sql','serverless/d1-phase8b-preview-google-admin-invites.sql'])sqlite.exec(readFileSync(p,'utf8'));
  const execute=({sql,args})=>({success:true,meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}});
  const db={prepare(sql){return {bind(...args){return {sql,args,async run(){return execute({sql,args});},async first(){return sqlite.prepare(sql).get(...args)??null;}};}};},async batch(stmts){
    sqlite.exec('BEGIN');
    try{const out=stmts.map(execute);sqlite.exec('COMMIT');return out;}
    catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:'true'};
  const request=(jwt,body,opts={})=>new Request(opts.url??'https://'+HOST+'/api/auth/admin/'+(opts.role?'preview-role':'preview-invite'),{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...(opts.origin?{origin:opts.origin}:{})},body:JSON.stringify(body)});
  const send=(jwt,body,opts={})=>(opts.role?roleEndpoint:inviteEndpoint)({request:request(jwt,body,opts),env:{...env,...opts.env}});
  const count=table=>sqlite.prepare('SELECT COUNT(*) n FROM '+table).get().n;
  const create=async()=>{const r=await send(owner,{action:'create',email:address});assert.equal(r.status,200);return r.json();};
  const accept=(i,jwt=candidate)=>send(jwt,{action:'accept',inviteId:i.inviteId,code:i.code});
  const approve=(i,overrides={})=>send(owner,{action:'approve',inviteId:i.inviteId,candidateUid:uid,email:address,...overrides});
  return {sqlite,db,request,send,count,create,accept,approve,advance:n=>{clock+=n;}};
}
const roles='preview_google_admin_roles',invites='preview_google_admin_invites';
test('owner invites, signed candidate accepts without grant, explicit approval grants only observer',async()=>{
  const f=fixture();try{
    assert.equal((await f.send(candidate,{}, {role:true})).status,403);
    const i=await f.create();
    assert.match(i.inviteId,/^[a-f0-9]{32}$/);assert.match(i.code,/^[A-Za-z0-9_-]{43}$/);
    const row=f.sqlite.prepare('SELECT * FROM '+invites).get();
    assert.equal(row.code_hash.length,64);assert.equal(row.email_hash.length,64);
    assert.equal(JSON.stringify(row).includes(i.code),false);assert.equal(JSON.stringify(row).includes(address),false);
    assert.equal((await f.approve(i)).status,409);
    const accepted=await f.accept(i);assert.equal(accepted.status,200);assert.match(accepted.headers.get('cache-control'),/no-store/);
    assert.equal(f.count(roles),0);assert.equal((await f.send(candidate,{}, {role:true})).status,403);
    assert.equal((await f.accept(i)).status,409);
    const status=await (await f.send(owner,{action:'status',inviteId:i.inviteId})).json();
    assert.equal(status.candidateUid,uid);assert.equal(status.state,'accepted');assert.equal(status.expired,false);
    assert.equal(JSON.stringify(status).includes(i.code),false);
    assert.equal((await f.approve(i,{email:'other@example.invalid'})).status,409);
    assert.equal((await f.approve(i,{candidateUid:'otherUid'})).status,409);
    assert.equal((await f.approve(i)).status,200);assert.equal(f.count(roles),1);
    const grant=f.sqlite.prepare('SELECT * FROM '+roles).get();assert.equal(grant.role,'observer');assert.equal(grant.active,1);assert.equal(grant.firebase_uid,uid);assert.equal(grant.granted_by,ADMIN_UID);
    assert.equal((await (await f.send(candidate,{}, {role:true})).json()).role,'observer');
    assert.equal(await verifiedGoogleAdmin(f.request(candidate,{})),false);
    assert.equal((await f.approve(i)).status,409);
    assert.equal((await f.send(owner,{action:'cancel',inviteId:i.inviteId})).status,409);
    assert.equal((await (await f.send(owner,{}, {role:true})).json()).role,'owner');
  }finally{f.sqlite.close();}
});
test('wrong email, wrong code, wrong provider, unverified email and unauthorized owner actions denied',async()=>{
  const f=fixture();try{
    const i=await f.create();
    assert.equal((await f.accept(i,wrong)).status,409);
    assert.equal((await f.accept({...i,code:'A'.repeat(43)})).status,409);
    for(const jwt of [owner,await token(uid,{email_verified:false}),await token(uid,{firebase:{sign_in_provider:'custom'}}),await token('student_'+'a'.repeat(32)),await token(uid,{aud:'other'}),null])assert.equal((await f.accept(i,jwt)).status,403);
    for(const action of ['create','status','approve','cancel'])assert.equal((await f.send(candidate,{action,inviteId:i.inviteId,email:address,candidateUid:uid})).status,403);
    assert.equal((await f.send(candidate,{action:'accept',inviteId:i.inviteId,code:i.code,uid:'otherUid'})).status,400);
    assert.equal((await f.accept(i)).status,200);
    assert.equal((await f.accept(i,sameEmailOther)).status,409);
    assert.equal(f.count(roles),0);
  }finally{f.sqlite.close();}
});
test('expiry and cancellation block acceptance or approval; cap outstanding invitations',async()=>{
  const f=fixture();try{
    const i=await f.create();f.advance(1800);
    assert.equal((await f.accept(i)).status,409);
    const j=await f.create();assert.equal((await f.accept(j)).status,200);f.advance(1800);
    assert.equal((await f.approve(j)).status,409);
    const k=await f.create();assert.equal((await f.send(owner,{action:'cancel',inviteId:k.inviteId})).status,200);
    assert.equal((await f.accept(k)).status,409);
    for(let n=0;n<10;n++)await f.create();
    assert.equal((await f.send(owner,{action:'create',email:address})).status,409);
    assert.equal(f.count(roles),0);
  }finally{f.sqlite.close();}
});
test('approval race has one winner, duplicate candidate blocked, failed insert rolls back',async()=>{
  const f=fixture();try{
    const a=await f.create(),b=await f.create();assert.equal((await f.accept(a)).status,200);assert.equal((await f.accept(b)).status,200);
    f.sqlite.exec("CREATE TRIGGER fail_grant BEFORE INSERT ON "+roles+" BEGIN SELECT RAISE(ABORT,'test rollback'); END;");
    assert.equal((await f.approve(a)).status,503);
    assert.equal(f.sqlite.prepare('SELECT state FROM '+invites+' WHERE invite_id=?').get(a.inviteId).state,'accepted');
    f.sqlite.exec('DROP TRIGGER fail_grant');
    const rs=await Promise.all([f.approve(a),f.approve(a),f.approve(b)]);
    assert.deepEqual(rs.map(x=>x.status).sort(),[200,409,409]);
    assert.equal(f.count(roles),1);assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM "+invites+" WHERE state='approved'").get().n,1);
    const c=await f.create();assert.equal((await f.accept(c)).status,409);
  }finally{f.sqlite.close();}
});
test('default off and exact host/binding; no UI changes to legacy authorization',async()=>{
  const f=fixture();try{
    for(const opts of [{env:{PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:undefined}},{env:{PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'false'}},{env:{PHASE4_PREVIEW_HOST_OPT_IN:'false'}},{url:'https://duongtrcnhiem-test.pages.dev/api/auth/admin/preview-invite'}])assert.equal((await f.send(owner,{action:'create',email:address},opts)).status,404);
    assert.equal((await f.send(owner,{action:'create',email:address},{env:{AUTH_DB_PREVIEW:undefined}})).status,503);
    assert.equal((await f.send(owner,{action:'create',email:address},{origin:'https://evil.invalid'})).status,403);
    assert.equal(f.count(invites),0);
    f.sqlite.exec('DROP TABLE '+invites);
    assert.equal((await f.send(owner,{action:'create',email:address})).status,503);
    assert.equal((await f.send(owner,{}, {role:true})).status,200);
  }finally{f.sqlite.close();}
  const ui=readFileSync('src/components/Phase8bGoogleInvitePanel.tsx','utf8');
  assert.match(ui,/inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver/);
  assert.match(ui,/VITE_PHASE8B_GOOGLE_ADMIN_INVITE_UI==='true'/);
  assert.doesNotMatch(ui,/localStorage|sessionStorage|console\.log|saveSessionUserId/);
  assert.match(readFileSync('src/utils/phase8aDirectGoogleAdmin.ts','utf8'),/user.uid!==expectedUid/);
});

test('PR53 candidate dialog is opt-in, modal, unmounts form on close and blocks close while verifying',()=>{
  const screen=readFileSync('src/components/LoginScreen.tsx','utf8');
  const ui=readFileSync('src/components/Phase8bGoogleInvitePanel.tsx','utf8');
  assert.match(screen,/observerInviteEnabled && <Phase8bCandidateInviteDialog disabled=\{submitting\}/);
  assert.doesNotMatch(screen,/<Phase8bCandidateInvitePanel/);
  const modal=ui.slice(ui.indexOf('export function Phase8bCandidateInviteDialog'));
  assert.match(modal,/useState\(false\)/);
  assert.match(modal,/Bạn có lời mời quản trị\?/);
  assert.match(modal,/if\(!isGoogleInviteUiEnabled\(\)\)return null/);
  assert.match(modal,/aria-haspopup="dialog"/);
  assert.match(modal,/dialog.showModal\(\)/);
  assert.match(modal,/\{open&&<Phase8bCandidateInvitePanel/);
  assert.match(modal,/if\(busyRef.current\)return;/);
  assert.match(modal,/onCancel=\{e=>\{if\(busyRef.current\)e.preventDefault\(\);\}\}/);
  assert.match(modal,/onClose=\{\(\)=>\{\s*setOpen\(false\)/);
  assert.match(modal,/triggerRef.current\?\.focus\(\)/);
  const candidate=ui.slice(ui.indexOf('function Phase8bCandidateInvitePanel'),ui.indexOf('export function Phase8bCandidateInviteDialog'));
  assert.match(candidate,/pending.current=true;onBusyChange\(true\)/);
  assert.match(candidate,/finally\{\s*setCode\(''\);/);
  assert.ok(candidate.indexOf('await deleteApp(app)')<candidate.indexOf('onBusyChange(false)'));
  assert.match(candidate,/type="password"/);
});
