import {ADMIN_UID,json,encodeB64,verifiedGoogleIdentity} from './auth.mjs';
const MODE='preview-google-observer-invite';
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const denied=()=>json({error:'ADMIN_AUTH_REQUIRED'},403);
const blocked=()=>json({error:'INVITE_UNAVAILABLE'},409);
const exact=(x,keys)=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const isId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const isCode=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{43}$/.test(x);
const isCandidate=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&x!==ADMIN_UID&&!x.startsWith('student_');
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const bytes=n=>crypto.getRandomValues(new Uint8Array(n));
const hex=b=>Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
const hash=async s=>hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))));
const emailHash=(id,address)=>hash('preview-invite-email-v1:'+id+':'+address);
const changes=r=>{if(r?.success!==true||!Number.isSafeInteger(r.meta?.changes))throw Error('D1_WRITE_FAILED');return r.meta.changes;};
const ok=x=>json({mode:MODE,...x});
export async function handlePreviewGoogleAdminInvite(request,db,data){
  const identity=await verifiedGoogleIdentity(request);
  if(!identity)return denied();
  const action=data.action;
  if(action==='accept'){
    if(!identity.emailVerified||!isCandidate(identity.uid))return denied();
    if(!exact(data,['action','inviteId','code'])||!isId(data.inviteId)||!isCode(data.code))return invalid();
    const address=email(identity.email);
    if(!address)return denied();
    const r=await db.prepare(`UPDATE preview_google_admin_invites SET state='accepted',candidate_uid=?
      WHERE invite_id=? AND code_hash=? AND email_hash=? AND created_by=? AND state='pending'
      AND expires_at>unixepoch() AND NOT EXISTS(SELECT 1 FROM preview_google_admin_roles WHERE firebase_uid=?)`)
      .bind(identity.uid,data.inviteId,await hash(data.code),await emailHash(data.inviteId,address),ADMIN_UID,identity.uid).run();
    return changes(r)===1?ok({state:'accepted',inviteId:data.inviteId}):blocked();
  }
  if(identity.uid!==ADMIN_UID)return denied();
  if(action==='create'){
    if(!exact(data,['action','email'])||!email(data.email))return invalid();
    const inviteId=hex(bytes(16)),code=encodeB64(bytes(32));
    const r=await db.prepare(`INSERT INTO preview_google_admin_invites
      (invite_id,code_hash,email_hash,created_by,created_at,expires_at)
      SELECT ?,?,?,?,unixepoch(),unixepoch()+1800
      WHERE (SELECT COUNT(*) FROM preview_google_admin_invites WHERE created_by=? AND state IN ('pending','accepted') AND expires_at>unixepoch())<10`)
      .bind(inviteId,await hash(code),await emailHash(inviteId,email(data.email)),ADMIN_UID,ADMIN_UID).run();
    return changes(r)===1?ok({inviteId,code,state:'pending',ttlSeconds:1800}):blocked();
  }
  if(action==='status'){
    if(!exact(data,['action','inviteId'])||!isId(data.inviteId))return invalid();
    const row=await db.prepare(`SELECT state,candidate_uid,expires_at,CASE WHEN expires_at<=unixepoch() THEN 1 ELSE 0 END expired
      FROM preview_google_admin_invites WHERE invite_id=? AND created_by=?`).bind(data.inviteId,ADMIN_UID).first();
    return row?ok({inviteId:data.inviteId,state:row.state,candidateUid:row.candidate_uid??null,expiresAt:row.expires_at,expired:row.expired===1}):blocked();
  }
  if(action==='cancel'){
    if(!exact(data,['action','inviteId'])||!isId(data.inviteId))return invalid();
    const r=await db.prepare(`UPDATE preview_google_admin_invites SET state='cancelled'
      WHERE invite_id=? AND created_by=? AND state IN ('pending','accepted')`).bind(data.inviteId,ADMIN_UID).run();
    return changes(r)===1?ok({inviteId:data.inviteId,state:'cancelled'}):blocked();
  }
  if(action==='approve'){
    if(!exact(data,['action','inviteId','candidateUid','email'])||!isId(data.inviteId)||!isCandidate(data.candidateUid)||!email(data.email))return invalid();
    const nonce=hex(bytes(16));
    // D1 batch is transactional. Only the exact winner's nonce can insert.
    // A uniqueness violation rolls back the entire batch; no partial grant.
    const results=await db.batch([
      db.prepare(`UPDATE preview_google_admin_invites SET state='approved',approval_nonce=?,approved_at=unixepoch()
        WHERE invite_id=? AND created_by=? AND candidate_uid=? AND email_hash=? AND state='accepted' AND expires_at>unixepoch()
        AND NOT EXISTS(SELECT 1 FROM preview_google_admin_roles WHERE firebase_uid=?)`)
        .bind(nonce,data.inviteId,ADMIN_UID,data.candidateUid,await emailHash(data.inviteId,email(data.email)),data.candidateUid),
      db.prepare(`INSERT INTO preview_google_admin_roles(firebase_uid,role,active,granted_by,granted_at)
        SELECT candidate_uid,'observer',1,created_by,approved_at FROM preview_google_admin_invites
        WHERE invite_id=? AND created_by=? AND state='approved' AND approval_nonce=?`)
        .bind(data.inviteId,ADMIN_UID,nonce)
    ]);
    const a=changes(results?.[0]),b=changes(results?.[1]);
    if(a===0&&b===0)return blocked();
    if(a!==1||b!==1)throw Error('D1_APPROVAL_INVARIANT');
    return ok({inviteId:data.inviteId,state:'approved',role:'observer'});
  }
  return invalid();
}
