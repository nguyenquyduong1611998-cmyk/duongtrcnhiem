import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {webcrypto,randomBytes,createHash} from 'node:crypto';
import {Miniflare} from 'miniflare';
import {ADMIN_UID,PROJECT_ID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {lookupOwnerAccount} from './fixtures/phase8b-owner-account-lookup.mjs';
import {issueOwnerEpochProof as issue,inspectOwnerEpochProof as inspect} from './fixtures/phase8b-owner-epoch-fence.mjs';
import {rehearseOwnerTransfer as transfer} from './fixtures/phase8b-owner-transfer-atomic.mjs';

if(!globalThis.crypto)globalThis.crypto=webcrypto;
const pair=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])},true,['sign','verify']);
const jwk={...await crypto.subtle.exportKey('jwk',pair.publicKey),kid:'epoch-fixture'};
const pem='-----BEGIN PRIVATE KEY-----\n'+Buffer.from(await crypto.subtle.exportKey('pkcs8',pair.privateKey)).toString('base64')+'\n-----END PRIVATE KEY-----';
const realFetch=globalThis.fetch;
globalThis.fetch=async (input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url??input.href);
  if(url.href==='https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
    return new Response(JSON.stringify({keys:[jwk]}));
  if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return realFetch(input,init);
  throw Error('UNEXPECTED_NETWORK');
};
test.after(()=>{globalThis.fetch=realFetch;});
const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
const epochNow=()=>Math.floor(Date.now()/1000);
const next='syntheticFutureOwner', other='syntheticOtherOwner', address='candidate@example.invalid';
const nominationSQL=readFileSync(new URL('./fixtures/d1-phase8b-preview-owner-nominations.sql',import.meta.url),'utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n').trim().replace(/;$/,'');
const addressHash=(i,e)=>createHash('sha256').update('preview-owner-nomination-email-v1:'+i+':'+e).digest('hex');
const id=n=>n.toString(16).padStart(32,'0');
const req=(jwt,url='https://'+HOST+'/api/offline-epoch')=>new Request(url,{headers:{authorization:'Bearer '+jwt}});
const json=x=>new Response(JSON.stringify(x),{headers:{'content-type':'application/json'}});
async function token(uid,authTime,changes={}){
  const msg=enc({alg:'RS256',kid:jwk.kid})+'.'+enc({iss:'https://securetoken.google.com/'+PROJECT_ID,aud:PROJECT_ID,sub:uid,user_id:uid,auth_time:authTime,iat:epochNow()-1,exp:epochNow()+600,email:'synthetic@example.invalid',email_verified:true,firebase:{sign_in_provider:'google.com'},...changes});
  return msg+'.'+Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(msg))).toString('base64url');
}
const statements=readFileSync(new URL('./fixtures/phase8b-owner-bootstrap-once.sql',import.meta.url),'utf8').split('\n').filter(s=>!s.trimStart().startsWith('--')).join('\n').split(';').map(s=>s.trim()).filter(Boolean);
async function fixture(fn){
  const mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('offline only',{status:404})}}",host:'127.0.0.1',port:0,cf:false,compatibilityDate:'2026-01-28',d1Persist:false,d1Databases:{TARGET:'00000000-0000-4000-8000-000000000070',CONTROL:'00000000-0000-4000-8000-000000000071'}});
  try{
    const db=await mf.getD1Database('TARGET'),control=await mf.getD1Database('CONTROL');
    const t=epochNow(),auth=t-40,changed=t-100,key=randomBytes(32);
    for(const d of [db,control]){
      await d.batch([...statements.map(s=>d.prepare(s)),
        d.prepare('UPDATE preview_owner_authority SET changed_at=?').bind(changed),
        d.prepare(nominationSQL),
        d.prepare('CREATE TABLE synthetic_owner_transfer_receipts(operation_id TEXT PRIMARY KEY NOT NULL,nomination_id TEXT NOT NULL UNIQUE,old_uid TEXT NOT NULL,new_uid TEXT NOT NULL,old_epoch INTEGER NOT NULL,new_epoch INTEGER NOT NULL CHECK(new_epoch=old_epoch+1),transferred_at INTEGER NOT NULL,allowed INTEGER NOT NULL CHECK(allowed=1))')
      ]);
    }
    let wrong=0,lookups=0,cutoff=t-500,disabled=false;
    const env={AUTH_DB_PREVIEW:db,AUTH_DB:{prepare(){wrong++;throw Error('WRONG_BINDING');},batch(){wrong++;throw Error('WRONG_BINDING');}},STAGING_AUTH_ENABLED:'true',FIREBASE_PROJECT_ID:PROJECT_ID,FIREBASE_SERVICE_ACCOUNT_EMAIL:'fake@example.invalid',FIREBASE_PRIVATE_KEY:'FAKE',PHASE4_STAGING_HOSTNAME:HOST,PHASE4_PREVIEW_HOST_OPT_IN:'true',PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:'true',PHASE8B_OWNER_NOMINATION_ENABLED:'true',PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'true'};
    const lookupAccount=async uid=>{
      lookups++;
      return lookupOwnerAccount(uid,{projectId:PROJECT_ID,serviceAccountEmail:'test-reader@duongtrcnhiem-staging.iam.gserviceaccount.com',privateKey:pem},{
        clock:epochNow,transport:async(url,init)=>{
          if(url==='https://oauth2.googleapis.com/token')return json({access_token:'fake-token',token_type:'Bearer',expires_in:3600});
          assert.equal(url,'https://identitytoolkit.googleapis.com/v1/projects/'+PROJECT_ID+'/accounts:lookup');
          assert.deepEqual(JSON.parse(init.body),{localId:[uid]});
          return json({users:[{localId:uid,disabled,validSince:String(cutoff)}]});
        }
      });
    };
    const options={key,clock:epochNow,lookupAccount};
    const jwt=await token(ADMIN_UID,auth),request=req(jwt);
    const snapshot=async(d=db)=>({
      authority:(await d.prepare('SELECT * FROM preview_owner_authority').all()).results,
      nominations:(await d.prepare('SELECT * FROM preview_owner_nominations ORDER BY nomination_id').all()).results,
      receipts:(await d.prepare('SELECT * FROM synthetic_owner_transfer_receipts ORDER BY operation_id').all()).results});
    const nominate=async(n=1,changes={})=>{
      const i=id(n),r={nominationId:i,codeHash:createHash('sha256').update('synthetic-code-'+i).digest('hex'),emailHash:addressHash(i,address),owner:ADMIN_UID,created:t-70,expires:t+1730,state:'accepted',candidate:next,accepted:t-30,...changes};
      await db.prepare('INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at,state,candidate_uid,accepted_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(r.nominationId,r.codeHash,r.emailHash,r.owner,r.created,r.expires,r.state,r.candidate,r.accepted).run();
    };
    const candidate=await token(next,t-20,{email:address}),candidateRequest=req(candidate);
    const proof=await issue(request,env,1,options);assert.ok(proof);
    const run=(opts={})=>transfer(opts.owner??request,opts.candidate??candidateRequest,opts.env??env,opts.proof??proof,opts.nomination??id(1),opts.op??id(101),opts.options??options);
    await fn({db,control,env,options,auth,changed,t,jwt,request,candidateRequest,proof,snapshot,nominate,run});
    assert.equal(wrong,0);
  }finally{await mf.dispose();}
}

test('accepted candidate and current Owner transfer atomically; immutable nomination and control binding retained',async()=>fixture(async f=>{
  await f.nominate();
  const before=await f.snapshot(),control=await f.snapshot(f.control);
  assert.deepEqual(await f.run(),{syntheticTransfer:true,nominationConsumed:true,epoch:2,authorityGranted:false});
  const after=await f.snapshot();
  assert.equal(after.authority[0].owner_uid,next);assert.equal(after.authority[0].authority_epoch,2);
  assert.ok(after.authority[0].changed_at>f.changed);
  assert.deepEqual(after.nominations,before.nominations);
  assert.deepEqual(after.receipts,[{operation_id:id(101),nomination_id:id(1),old_uid:ADMIN_UID,new_uid:next,old_epoch:1,new_epoch:2,transferred_at:after.authority[0].changed_at,allowed:1}]);
  assert.equal(await inspect(f.request,f.env,f.proof,f.options),null);
  assert.equal(await issue(f.candidateRequest,f.env,2,f.options),null);
  assert.deepEqual(await f.snapshot(f.control),control);
}));
test('missing, pending, cancelled, expired and prior-tenure nominations deny unchanged',async()=>fixture(async f=>{
  const deny=async n=>{const before=await f.snapshot();assert.equal(await f.run({nomination:id(n)}),null);assert.deepEqual(await f.snapshot(),before);};
  await deny(1);
  await f.nominate(2,{state:'pending',candidate:null,accepted:null});await deny(2);
  await f.nominate(3,{state:'cancelled'});await deny(3);
  await f.nominate(4,{created:f.t-1900,expires:f.t-100,accepted:f.t-1800});await deny(4);
  await f.nominate(5,{created:f.changed-1,expires:f.changed+1799});await deny(5);
  await f.nominate(6,{owner:other});await deny(6);
}));
test('signed candidate UID, verified nominated email, recent post-acceptance auth and account status required',async()=>fixture(async f=>{
  await f.nominate();
  const before=await f.snapshot();
  for(const candidate of [req(await token(other,f.t-20,{email:address})),req(await token(next,f.t-20,{email:'wrong@example.invalid'})),req(await token(next,f.t-20,{email:address,email_verified:false})),req(await token(next,f.t-30,{email:address})),req(await token(next,f.t-301,{email:address})),req(await token(next,f.t-20,{email:address,firebase:{sign_in_provider:'google.com',tenant:'other'}})),f.request]){
    assert.equal(await f.run({candidate}),null);
  }
  for(const change of [{disabled:true},{validSince:f.t-20},{uid:other},{projectId:'wrong'}]){
    const lookupAccount=async uid=>{const a=await f.options.lookupAccount(uid);return uid===next?{...a,...change}:a;};
    assert.equal(await f.run({options:{...f.options,lookupAccount}}),null);
  }
  assert.deepEqual(await f.snapshot(),before);
}));
test('both flags and exact Preview host required; malformed IDs and wrong proof deny',async()=>fixture(async f=>{
  await f.nominate();const before=await f.snapshot();
  for(const env of [{...f.env,PHASE8B_OWNER_NOMINATION_ENABLED:undefined},{...f.env,PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED:'false'},{...f.env,PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED:'false'}])assert.equal(await f.run({env}),null);
  assert.equal(await f.run({nomination:'bad'}),null);
  assert.equal(await f.run({op:'bad'}),null);
  assert.equal(await f.run({proof:f.proof+'='}),null);
  assert.equal(await f.run({candidate:req(f.candidateRequest.headers.get('authorization').slice(7),'https://duongtrcnhiem-test.pages.dev')}),null);
  assert.deepEqual(await f.snapshot(),before);
}));
test('cancellation between authentication and transaction denies without changing authority',async()=>fixture(async f=>{
  await f.nominate();const before=await f.snapshot();let batches=0;
  const wrapped={prepare:q=>f.db.prepare(q),batch:async statements=>{batches++;await f.db.prepare("UPDATE preview_owner_nominations SET state='cancelled' WHERE nomination_id=?").bind(id(1)).run();return f.db.batch(statements);}};
  assert.equal(await f.run({env:{...f.env,AUTH_DB_PREVIEW:wrapped}}),null);assert.equal(batches,1);
  const after=await f.snapshot();assert.deepEqual(after.authority,before.authority);assert.deepEqual(after.receipts,[]);assert.equal(after.nominations[0].state,'cancelled');
}));
test('late authority update failure rolls back consumption receipt; retry only after known local rollback',async()=>fixture(async f=>{
  await f.nominate();const before=await f.snapshot();
  await f.db.prepare("CREATE TRIGGER synthetic_reject_rotation BEFORE UPDATE ON preview_owner_authority BEGIN SELECT RAISE(ABORT,'test-only failure'); END").run();
  assert.equal(await f.run(),null);assert.deepEqual(await f.snapshot(),before);
  await f.db.prepare('DROP TRIGGER synthetic_reject_rotation').run();
  assert.ok(await f.run());
}));
test('two concurrent competing nominations can rotate only once',async()=>fixture(async f=>{
  await f.nominate(1);await f.nominate(2);
  const results=await Promise.all([f.run(),f.run({nomination:id(2),op:id(102)})]);
  assert.equal(results.filter(Boolean).length,1);
  const after=await f.snapshot();assert.equal(after.authority[0].authority_epoch,2);assert.equal(after.receipts.length,1);
  assert.equal(await f.run({op:id(103)}),null);
  assert.deepEqual(await f.snapshot(),after);
}));
test('retained consumption receipt rejects replay even when authority row alone is restored',async()=>fixture(async f=>{
  await f.nominate();assert.ok(await f.run());
  await f.db.prepare('UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=1,changed_at=?').bind(ADMIN_UID,f.changed).run();
  const restored=await f.snapshot();
  assert.equal(await f.run({op:id(102)}),null);
  assert.deepEqual(await f.snapshot(),restored);
}));
test('expired verification-to-transaction window denies without receipt or rotation',async()=>fixture(async f=>{
  await f.nominate();const before=await f.snapshot();let batches=0;
  const wrapped={prepare:q=>f.db.prepare(q),batch:async statements=>{batches++;await new Promise(r=>setTimeout(r,6100));return f.db.batch(statements);}};
  assert.equal(await f.run({env:{...f.env,AUTH_DB_PREVIEW:wrapped}}),null);assert.equal(batches,1);
  assert.deepEqual(await f.snapshot(),before);
}));
