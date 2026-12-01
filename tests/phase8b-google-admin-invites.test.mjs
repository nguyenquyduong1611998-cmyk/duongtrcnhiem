import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import {ADMIN_UID,PROJECT_ID,verifiedGoogleAdmin} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {onRequestPost as inviteEndpoint} from '../functions/api/auth/admin/preview-invite.js';
import {onRequestPost as roleEndpoint} from '../functions/api/auth/admin/preview-role.js';
import {onRequestPost as managementEndpoint} from '../functions/api/auth/admin/preview-observers.js';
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
  const db={prepare(sql){return {bind(...args){return {sql,args,async run(){return execute({sql,args});},async first(){return sqlite.prepare(sql).get(...args)??null;},async all(){return {success:true,results:sqlite.prepare(sql).all(...args)};}};}};},async batch(stmts){
    sqlite.exec('BEGIN');
    try{const out=stmts.map(execute);sqlite.exec('COMMIT');return out;}
    catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
  const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){throw Error('WRONG DB');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:'true',PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED:'true'};
  const request=(jwt,body,opts={})=>new Request(opts.url??'https://'+HOST+'/api/auth/admin/'+(opts.management?'preview-observers':opts.role?'preview-role':'preview-invite'),{method:'POST',headers:{'content-type':'application/json',...(jwt?{authorization:'Bearer '+jwt}:{}),...(opts.origin?{origin:opts.origin}:{})},body:JSON.stringify(body)});
  const send=(jwt,body,opts={})=>(opts.management?managementEndpoint:opts.role?roleEndpoint:inviteEndpoint)({request:request(jwt,body,opts),env:{...env,...opts.env}});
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

const management={management:true};
const listBody={action:'list',afterUid:''};
test('PR54 owner lists and revokes exact active grant, same previously signed token denied, history retained',async()=>{
  const f=fixture();try{
    const send=(jwt,body,opts={})=>f.send(jwt,body,{...management,...opts});
    const empty=await send(owner,listBody);
    assert.equal(empty.status,200);assert.deepEqual((await empty.json()).observers,[]);
    assert.match(empty.headers.get('cache-control'),/no-store/);
    const i=await f.create();assert.equal((await f.accept(i)).status,200);assert.equal((await f.approve(i)).status,200);
    const before=f.sqlite.prepare('SELECT * FROM '+roles).get();
    const inviteBefore=f.sqlite.prepare('SELECT * FROM '+invites).get();
    const response=await send(owner,listBody);assert.equal(response.status,200);
    const data=await response.json();
    assert.deepEqual(data,{mode:'preview-google-observer-management',observers:[{uid,role:'observer',active:true,grantedAt:before.granted_at}],nextAfterUid:null});
    assert.equal(JSON.stringify(data).includes(i.code),false);assert.equal(JSON.stringify(data).includes(address),false);
    const revoke={action:'revoke',uid,expectedGrantedAt:before.granted_at};
    assert.equal((await send(owner,{...revoke,expectedGrantedAt:before.granted_at+1})).status,409);
    assert.equal((await f.send(candidate,{}, {role:true})).status,200);
    const rs=await Promise.all([send(owner,revoke),send(owner,revoke)]);
    assert.deepEqual(rs.map(x=>x.status).sort(),[200,409]);
    assert.deepEqual(await rs.find(x=>x.status===200).json(),{mode:'preview-google-observer-management',uid,role:'observer',active:false,grantedAt:before.granted_at});
    assert.deepEqual({...f.sqlite.prepare('SELECT * FROM '+roles).get()},{...before,active:0});
    assert.deepEqual(f.sqlite.prepare('SELECT * FROM '+invites).get(),inviteBefore);
    assert.equal((await f.send(candidate,{}, {role:true})).status,403);
    assert.equal((await f.send(await token(uid,{auth_time:now-1}),{}, {role:true})).status,403);
    assert.equal((await (await f.send(owner,{}, {role:true})).json()).role,'owner');
    assert.equal((await send(owner,revoke)).status,409);
    assert.equal((await f.accept(i)).status,409);
    const again=await f.create();assert.equal((await f.accept(again)).status,409);
    assert.equal(f.count(roles),1);
    const after=await (await send(owner,listBody)).json();
    assert.deepEqual(after.observers,[{uid,role:'observer',active:false,grantedAt:before.granted_at}]);
  }finally{f.sqlite.close();}
});
test('PR54 only verified bootstrap Owner may list or revoke; malicious and stale inputs rejected',async()=>{
  const f=fixture();try{
    const i=await f.create();assert.equal((await f.accept(i)).status,200);assert.equal((await f.approve(i)).status,200);
    const row=f.sqlite.prepare('SELECT * FROM '+roles).get();
    const revoke={action:'revoke',uid,expectedGrantedAt:row.granted_at};
    for(const jwt of [candidate,wrong,null,await token(ADMIN_UID,{firebase:{sign_in_provider:'custom'}}),await token(ADMIN_UID,{aud:'wrong'}),await token(ADMIN_UID,{exp:now-1}),await token('student_'+'a'.repeat(32))]){
      assert.equal((await f.send(jwt,listBody,management)).status,403);
      assert.equal((await f.send(jwt,revoke,management)).status,403);
    }
    for(const body of [{...revoke,uid:ADMIN_UID},{...revoke,uid:'student_'+'a'.repeat(32)},{...revoke,uid:"' OR 1=1 --"},{...revoke,expectedGrantedAt:'123'},{...revoke,active:true},{action:'reactivate',uid},{action:'delete',uid},{...listBody,limit:1000},{...listBody,afterUid:ADMIN_UID}]){
      assert.equal((await f.send(owner,body,management)).status,400);
    }
    assert.equal((await f.send(owner,{...revoke,uid:'notPresent'},management)).status,409);
    assert.deepEqual(f.sqlite.prepare('SELECT * FROM '+roles).get(),row);
    assert.equal((await f.send(candidate,{}, {role:true})).status,200);
  }finally{f.sqlite.close();}
});
test('PR54 pagination is bounded and never lists foreign grants or Owner rows',async()=>{
  const f=fixture();try{
    const add=f.sqlite.prepare("INSERT INTO "+roles+"(firebase_uid,role,active,granted_by,granted_at) VALUES(?,'observer',?,?,?)");
    for(let i=0;i<27;i++)add.run('synthetic_'+String(i).padStart(2,'0'),i%2,ADMIN_UID,now);
    add.run('foreignGrant',1,'anotherGrantor',now);
    add.run(ADMIN_UID,1,'anotherGrantor',now);
    const a=await (await f.send(owner,listBody,management)).json();
    assert.equal(a.observers.length,25);assert.equal(a.nextAfterUid,'synthetic_24');
    const b=await (await f.send(owner,{action:'list',afterUid:a.nextAfterUid},management)).json();
    assert.deepEqual(b.observers.map(x=>x.uid),['synthetic_25','synthetic_26']);assert.equal(b.nextAfterUid,null);
    assert.equal((await f.send(owner,{action:'revoke',uid:'foreignGrant',expectedGrantedAt:now},management)).status,409);
    assert.equal(f.count(roles),29);
  }finally{f.sqlite.close();}
});
test('PR54 management default-off, exact Preview host, no fallback DB, independent from invitations',async()=>{
  const f=fixture();try{
    for(const opts of [
      {env:{PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_ENABLED:undefined}},
      {env:{PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'false'}},
      {env:{PHASE4_PREVIEW_HOST_OPT_IN:'false'}},
      {url:'https://duongtrcnhiem-test.pages.dev/api/auth/admin/preview-observers'},
      {url:'https://other.duongtrcnhiem-test.pages.dev/api/auth/admin/preview-observers'}
    ])assert.equal((await f.send(owner,listBody,{...management,...opts})).status,404);
    assert.equal((await f.send(owner,listBody,{...management,env:{AUTH_DB_PREVIEW:undefined}})).status,503);
    assert.equal((await f.send(owner,listBody,{...management,origin:'https://evil.invalid'})).status,403);
    assert.equal((await f.send(owner,listBody,{...management,url:'https://'+HOST+'/api/auth/admin/preview-observers?debug=1'})).status,400);
    assert.equal((await f.send(owner,listBody,{...management,env:{PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED:'false'}})).status,200);
    f.sqlite.exec('DROP TABLE '+roles);
    assert.equal((await f.send(owner,listBody,management)).status,503);
    assert.equal((await f.send(owner,{}, {role:true})).status,200);
  }finally{f.sqlite.close();}
});
test('PR54 owner UI has independent Preview flag, explicit confirmation and no persistence',()=>{
  const ui=readFileSync('src/components/Phase8bObserverManagementPanel.tsx','utf8');
  assert.match(ui,/VITE_PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_UI==='true'/);
  assert.match(ui,/isDirectGoogleAdminEnabled\(IS_FIREBASE_STAGING,window.location.hostname\)/);
  assert.match(ui,/auth.currentUser!==user/);
  assert.match(ui,/window.confirm\(/);
  assert.match(ui,/expectedGrantedAt:target.grantedAt/);
  assert.doesNotMatch(ui,/localStorage|sessionStorage|console\.log|saveSessionUserId/);
  const app=readFileSync('src/App.tsx','utf8');
  assert.match(app,/adminAccessAllowed && firebaseUser && firebaseUser.uid===BOOTSTRAPPED_ADMIN_UID && isObserverManagementUiEnabled\(\)/);
});
