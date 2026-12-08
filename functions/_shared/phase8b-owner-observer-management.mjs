// PR80: bounded management of existing grants/invites, never issue or grant.
import {json,ADMIN_UID} from './auth.mjs';
import {OWNER_FENCE,ownerDraftFenceBindings} from './phase6-synthetic-admin-drafts.mjs';
import {readOwnerDirectoryRows,ownerDirectoryResultsPilot,verifyOwnerDirectoryRead,ownerReadDenied} from './phase8b-owner-directory-results-read.mjs';
export const ownerObserverManagementPilot=env=>ownerDirectoryResultsPilot(env)&&env.PHASE8B_OWNER_OBSERVER_MANAGEMENT_PILOT_ENABLED==='true';
const validTime=x=>Number.isSafeInteger(x)&&x>0;
const validId=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const validUid=(x,fence)=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&x!==ADMIN_UID&&x!==fence.uid&&!x.startsWith('student_');
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const blocked=()=>json({error:'OWNER_OR_OBSERVER_CONFLICT'},409);
function changed(r){
 if(r?.success!==true||![0,1].includes(r.meta?.changes))throw Error('OBSERVER_WRITE_UNCONFIRMED');
 return r.meta.changes===1;
}
export async function handleOwnerObserverManagement(request,env,db,data,kind){
 if(!ownerObserverManagementPilot(env))return ownerReadDenied();
 const invite=kind==='invite';
 if(!invite&&kind!=='observer')return invalid();
 const actions=invite?{status:['action','inviteId'],cancel:['action','inviteId']}:
 {list:['action','afterUid'],revoke:['action','uid','expectedGrantedAt']};
 const verified=await verifyOwnerDirectoryRead(request,env,data,actions);
 if(!verified)return ownerReadDenied();
 const {payload,fence}=verified,args=ownerDraftFenceBindings(fence);
 if(!args||!db?.prepare)return ownerReadDenied();
 const locked=env.PHASE8B_OWNER_CUTOVER_LOCK==='locked';
 const since=locked?' AND created_at>?':'',sinceGrant=locked?' AND granted_at>?':'',tenureArgs=locked?[fence.changedAt]:[];
 const mode=invite?'preview-google-observer-invite':'preview-google-observer-management';
 const ok=x=>json({mode,...x});
 // Preserve grantor scoping. Inherited grants require a separately reviewed
 // transfer policy; no implicit expansion from existing fixed-owner behavior.
 if(invite){
  if(!validId(payload.inviteId))return invalid();
  if(payload.action==='status'){
   const rows=await readOwnerDirectoryRows(db,
     "SELECT state,candidate_uid,expires_at,CASE WHEN expires_at<=unixepoch() THEN 1 ELSE 0 END expired FROM preview_google_admin_invites WHERE invite_id=? AND created_by=?"+since,
     [payload.inviteId,fence.uid,...tenureArgs],'',fence);
   if(!rows)return ownerReadDenied();
   if(!rows.length)return blocked();
   const row=rows[0];
   if(rows.length!==1||!['pending','accepted','approved','cancelled'].includes(row.state)||!validTime(row.expires_at)||![0,1].includes(row.expired)||
      (row.candidate_uid!==null&&!validUid(row.candidate_uid,fence)))throw Error('INVITE_ROW_INVALID');
   return ok({inviteId:payload.inviteId,state:row.state,candidateUid:row.candidate_uid,expiresAt:row.expires_at,expired:row.expired===1});
  }
  const result=await db.prepare(`UPDATE preview_google_admin_invites SET state='cancelled'
    WHERE invite_id=? AND created_by=?${since} AND state IN ('pending','accepted') AND ${OWNER_FENCE}`)
    .bind(payload.inviteId,fence.uid,...tenureArgs,...args).run();
  return changed(result)?ok({inviteId:payload.inviteId,state:'cancelled'}):blocked();
 }
 if(payload.action==='list'){
  if(!(payload.afterUid===''||validUid(payload.afterUid,fence)))return invalid();
  const rows=await readOwnerDirectoryRows(db,
   "SELECT firebase_uid,role,active,granted_at FROM preview_google_admin_roles WHERE granted_by=? AND role='observer' AND firebase_uid<>? AND firebase_uid<>? AND substr(firebase_uid,1,8)<>'student_' AND firebase_uid>?"+sinceGrant+" ORDER BY firebase_uid LIMIT 26",
   [fence.uid,fence.uid,ADMIN_UID,payload.afterUid,...tenureArgs],'firebase_uid ASC',fence);
  if(!rows)return ownerReadDenied();
  if(rows.length>26||rows.some(r=>!validUid(r.firebase_uid,fence)||r.role!=='observer'||![0,1].includes(r.active)||!validTime(r.granted_at)))throw Error('OBSERVER_ROW_INVALID');
  const observers=rows.slice(0,25).map(r=>({uid:r.firebase_uid,role:'observer',active:r.active===1,grantedAt:r.granted_at}));
  return ok({observers,nextAfterUid:rows.length>25?observers[24].uid:null});
 }
 if(!validUid(payload.uid,fence)||!validTime(payload.expectedGrantedAt))return invalid();
 const result=await db.prepare(`UPDATE preview_google_admin_roles SET active=0
   WHERE firebase_uid=? AND granted_by=? AND role='observer' AND active=1 AND granted_at=?${sinceGrant} AND ${OWNER_FENCE}`)
   .bind(payload.uid,fence.uid,payload.expectedGrantedAt,...tenureArgs,...args).run();
 return changed(result)?ok({uid:payload.uid,role:'observer',active:false,grantedAt:payload.expectedGrantedAt}):blocked();
}
