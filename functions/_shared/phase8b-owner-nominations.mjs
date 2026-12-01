import {ADMIN_UID,verifiedGoogleIdentity,json,encodeB64} from './auth.mjs';
const mode='preview-owner-nomination';
const ok=x=>json({mode,...x});
const denied=()=>json({error:'ADMIN_AUTH_REQUIRED'},403);
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const blocked=()=>json({error:'NOMINATION_UNAVAILABLE'},409);
const exact=(d,keys)=>Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k));
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const code=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const hash=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
const addressHash=(i,e)=>hash('preview-owner-nomination-email-v1:'+i+':'+e);
const codeHash=c=>hash('preview-owner-nomination-code-v1:'+c);
function changed(r){if(r?.success!==true||!Number.isSafeInteger(r.meta?.changes))throw Error('D1_WRITE_FAILED');return r.meta.changes===1;}
export async function handlePreviewOwnerNomination(request,db,d){
 const identity=await verifiedGoogleIdentity(request);
 if(!identity||!identity.emailVerified||!email(identity.email)||identity.uid.startsWith('student_'))return denied();
 if(d.action==='accept'){
  if(identity.uid===ADMIN_UID)return denied();
  if(!exact(d,['action','nominationId','code'])||!id(d.nominationId)||!code(d.code))return invalid();
  const r=await db.prepare(`UPDATE preview_owner_nominations SET state='accepted',candidate_uid=?,accepted_at=unixepoch()
   WHERE nomination_id=? AND nominated_by=? AND state='pending' AND expires_at>unixepoch() AND code_hash=? AND email_hash=?`)
   .bind(identity.uid,d.nominationId,ADMIN_UID,await codeHash(d.code),await addressHash(d.nominationId,email(identity.email))).run();
  return changed(r)?ok({nominationId:d.nominationId,state:'accepted',authorityGranted:false}):blocked();
 }
 if(identity.uid!==ADMIN_UID)return denied();
 if(d.action==='create'){
  if(!exact(d,['action','email'])||!email(d.email)||email(d.email)===email(identity.email))return invalid();
  const nominationId=hex(random(16)),secret=encodeB64(random(32));
  const r=await db.prepare(`INSERT INTO preview_owner_nominations(nomination_id,code_hash,email_hash,nominated_by,created_at,expires_at)
   SELECT ?,?,?,?,unixepoch(),unixepoch()+1800 WHERE NOT EXISTS(SELECT 1 FROM preview_owner_nominations WHERE nominated_by=? AND state IN ('pending','accepted') AND expires_at>unixepoch())`)
   .bind(nominationId,await codeHash(secret),await addressHash(nominationId,email(d.email)),ADMIN_UID,ADMIN_UID).run();
  return changed(r)?ok({nominationId,code:secret,state:'pending',ttlSeconds:1800,authorityGranted:false}):blocked();
 }
 if(d.action==='status'){
  if(!exact(d,['action','nominationId'])||!id(d.nominationId))return invalid();
  const row=await db.prepare(`SELECT state,candidate_uid,expires_at,accepted_at,CASE WHEN expires_at<=unixepoch() THEN 1 ELSE 0 END expired FROM preview_owner_nominations WHERE nomination_id=? AND nominated_by=?`).bind(d.nominationId,ADMIN_UID).first();
  return row?ok({nominationId:d.nominationId,state:row.state,candidateUid:row.candidate_uid??null,expiresAt:row.expires_at,acceptedAt:row.accepted_at??null,expired:row.expired===1,authorityGranted:false}):blocked();
 }
 if(d.action==='cancel'){
  if(!exact(d,['action','nominationId'])||!id(d.nominationId))return invalid();
  const r=await db.prepare(`UPDATE preview_owner_nominations SET state='cancelled' WHERE nomination_id=? AND nominated_by=? AND state IN ('pending','accepted')`).bind(d.nominationId,ADMIN_UID).run();
  return changed(r)?ok({nominationId:d.nominationId,state:'cancelled',authorityGranted:false}):blocked();
 }
 // Deliberately NO commit/transfer/approve action. No existing role or Owner mutation.
 return invalid();
}
