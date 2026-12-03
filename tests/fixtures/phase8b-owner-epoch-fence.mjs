// Offline fixture only. No application endpoint, session cookie or live D1 binding.
// Trusted server-side options are supplied by the isolated test harness.
import {createHmac,createHash,timingSafeEqual} from 'node:crypto';
import {decodeSegment,PROJECT_ID} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST} from '../../functions/_shared/phase4-host-guard.mjs';
import {inspectFreshOwner,MAX_AUTH_AGE} from './phase8b-owner-fresh-auth.mjs';
const PURPOSE='offline-owner-proof-v1',TTL=120,WRITE_WINDOW=5;
const pos=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)&&!s.startsWith('student_');
const keyOK=k=>k instanceof Uint8Array&&k.byteLength===32;
const sha=s=>createHash('sha256').update(s).digest('hex');
const b64=b=>Buffer.from(b).toString('base64url');
const canonical=s=>typeof s==='string'&&/^[A-Za-z0-9_-]+$/.test(s)&&b64(Buffer.from(s,'base64url'))===s;
const mac=(key,s)=>createHmac('sha256',key).update(s).digest();
function snapshot(request){
  const authorization=request.headers.get('authorization')||'';
  const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
  if(!m||m[1].length>8192||m[1].split('.').length!==3)throw Error('DENY');
  return {request:new Request(request.url,{headers:{authorization}}),token:m[1]};
}
async function inspect(s,env,epoch,options){
  const start=options.clock();
  const verified=await inspectFreshOwner(s.request,env,epoch,options);
  if(!verified||verified.authorityGranted!==false||verified.authorityEpoch!==epoch)return null;
  // Decode only the exact token already verified by PR66.
  const claims=decodeSegment(s.token.split('.')[1]);
  const db=env.AUTH_DB_PREVIEW;
  const result=await db.prepare('SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2').all();
  const rows=result?.results,r=rows?.[0],now=options.clock();
  if(result?.success!==true||!Array.isArray(rows)||rows.length!==1||r?.singleton_id!==1||
    !uidOK(claims.sub)||r.owner_uid!==claims.sub||r.authority_epoch!==epoch||!pos(r.changed_at)||
    !pos(start)||!pos(now)||now<start||now-start>WRITE_WINDOW||!pos(claims.auth_time)||
    claims.auth_time<=r.changed_at||claims.auth_time>now||!pos(claims.exp)||now>=claims.exp||
    now-claims.auth_time>MAX_AUTH_AGE)return null;
  return {db,uid:r.owner_uid,epoch,changedAt:r.changed_at,authTime:claims.auth_time,tokenExp:claims.exp,now,start};
}
export async function issueOwnerEpochProof(request,env,epoch,options={}){
  try{
    if(!keyOK(options.key)||!pos(epoch))return null;
    const s=snapshot(request),a=await inspect(s,env,epoch,options);
    if(!a)return null;
    const exp=Math.min(a.now+TTL,a.authTime+MAX_AUTH_AGE,a.tokenExp);
    if(exp<=a.now)return null;
    const p=[PURPOSE,PROJECT_ID,HOST,a.uid,a.epoch,a.changedAt,a.authTime,sha(s.token),a.now,exp];
    const data=b64(JSON.stringify(p));
    return data+'.'+b64(mac(options.key,data));
  }catch{return null;}
}
function decodeProof(proof,key,now){
  if(!keyOK(key)||typeof proof!=='string'||proof.length>2048||!pos(now))return null;
  const parts=proof.split('.');
  if(parts.length!==2||!parts.every(canonical))return null;
  const sig=Buffer.from(parts[1],'base64url'),expected=mac(key,parts[0]);
  if(sig.length!==expected.length||!timingSafeEqual(sig,expected))return null;
  const p=JSON.parse(Buffer.from(parts[0],'base64url').toString('utf8'));
  if(!Array.isArray(p)||p.length!==10)return null;
  const [purpose,project,host,uid,epoch,changedAt,authTime,digest,issued,exp]=p;
  if(purpose!==PURPOSE||project!==PROJECT_ID||host!==HOST||!uidOK(uid)||
    ![epoch,changedAt,authTime,issued,exp].every(pos)||! /^[a-f0-9]{64}$/.test(digest)||
    !(changedAt<authTime&&authTime<=issued&&issued<=now&&now<exp)||
    exp-issued>TTL||exp-authTime>MAX_AUTH_AGE)return null;
  return {uid,epoch,changedAt,authTime,digest,issued,exp};
}
export async function inspectOwnerEpochProof(request,env,proof,options={}){
  try{
    const p=decodeProof(proof,options.key,options.clock());
    if(!p)return null;
    const s=snapshot(request);
    if(sha(s.token)!==p.digest)return null;
    const a=await inspect(s,env,p.epoch,options);
    if(!a||a.uid!==p.uid||a.changedAt!==p.changedAt||a.authTime!==p.authTime||
      a.now<p.issued||a.now>=p.exp||p.exp>a.tokenExp)return null;
    return Object.freeze({uid:p.uid,epoch:p.epoch,changedAt:p.changedAt,
      deadline:Math.min(p.exp-1,a.start+WRITE_WINDOW),authorityGranted:false});
  }catch{return null;}
}
// Synthetic write only: receipt and data update in a single D1 batch.
// CHECK(allowed=1) aborts the whole batch on any failed fence, even if SQL
// would otherwise succeed with zero affected rows. Unique op_id denies replay.
export async function rehearseFencedOwnerWrite(request,env,proof,opId,value,options={}){
  try{
    if(typeof opId!=='string'||! /^[a-f0-9]{32}$/.test(opId)||
      typeof value!=='string'||value.length<1||value.length>80)return null;
    const a=await inspectOwnerEpochProof(request,env,proof,options);
    if(!a)return null;
    const db=env.AUTH_DB_PREVIEW;
    const result=await db.batch([
      db.prepare(`INSERT INTO synthetic_owner_audit(op_id,actor,epoch,allowed)
        SELECT ?,?,?,CASE WHEN
          (SELECT COUNT(*) FROM preview_owner_authority)=1 AND
          EXISTS(SELECT 1 FROM preview_owner_authority WHERE singleton_id=1 AND owner_uid=? AND authority_epoch=? AND changed_at=?) AND
          (SELECT COUNT(*) FROM synthetic_owner_data WHERE id=1)=1 AND
          unixepoch()<=? THEN 1 ELSE 0 END`).bind(opId,a.uid,a.epoch,a.uid,a.epoch,a.changedAt,a.deadline),
      db.prepare('UPDATE synthetic_owner_data SET value=? WHERE id=1').bind(value)
    ]);
    if(!Array.isArray(result)||result.length!==2||!result.every(r=>r.success===true&&r.meta?.changes===1))return null;
    return Object.freeze({syntheticWrite:true,epoch:a.epoch,authorityGranted:false});
  }catch{return null;}
}
