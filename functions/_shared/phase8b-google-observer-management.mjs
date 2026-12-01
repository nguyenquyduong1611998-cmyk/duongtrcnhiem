import {ADMIN_UID,verifiedGoogleAdmin,json} from './auth.mjs';
const MODE='preview-google-observer-management';
const PAGE=25;
const validUid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&x!==ADMIN_UID&&!x.startsWith('student_');
const exact=(x,keys)=>Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const invalid=()=>json({error:'INVALID_REQUEST'},400);
const ok=x=>json({mode:MODE,...x});
const validTime=x=>Number.isSafeInteger(x)&&x>0;
// Owner-only management. No grant, delete, reactivation, Firebase revocation,
// or widening of existing Admin authorization.
export async function managePreviewGoogleObservers(request,db,data){
  if(!await verifiedGoogleAdmin(request))return json({error:'ADMIN_AUTH_REQUIRED'},403);
  if(data.action==='list'){
    if(!exact(data,['action','afterUid'])||!(data.afterUid===''||validUid(data.afterUid)))return invalid();
    const result=await db.prepare(`SELECT firebase_uid,role,active,granted_at
      FROM preview_google_admin_roles
      WHERE granted_by=? AND role='observer' AND firebase_uid<>?
        AND substr(firebase_uid,1,8)<>'student_' AND firebase_uid>?
      ORDER BY firebase_uid LIMIT ?`).bind(ADMIN_UID,ADMIN_UID,data.afterUid,PAGE+1).all();
    if(result?.success!==true||!Array.isArray(result.results)||result.results.length>PAGE+1)throw Error('D1_READ_FAILED');
    const rows=result.results.slice(0,PAGE).map(row=>{
      if(!validUid(row.firebase_uid)||row.role!=='observer'||![0,1].includes(row.active)||!validTime(row.granted_at))throw Error('INVALID_ROLE_ROW');
      return {uid:row.firebase_uid,role:'observer',active:row.active===1,grantedAt:row.granted_at};
    });
    return ok({observers:rows,nextAfterUid:result.results.length>PAGE?rows[rows.length-1].uid:null});
  }
  if(data.action==='revoke'){
    if(!exact(data,['action','uid','expectedGrantedAt'])||!validUid(data.uid)||!validTime(data.expectedGrantedAt))return invalid();
    // Single conditional write: only the selected, still-active grant can change.
    const result=await db.prepare(`UPDATE preview_google_admin_roles SET active=0
      WHERE firebase_uid=? AND granted_by=? AND role='observer' AND active=1 AND granted_at=?`)
      .bind(data.uid,ADMIN_UID,data.expectedGrantedAt).run();
    if(result?.success!==true||![0,1].includes(result.meta?.changes))throw Error('D1_WRITE_FAILED');
    if(result.meta.changes===0)return json({error:'OBSERVER_UNAVAILABLE'},409);
    return ok({uid:data.uid,role:'observer',active:false,grantedAt:data.expectedGrantedAt});
  }
  return invalid();
}
