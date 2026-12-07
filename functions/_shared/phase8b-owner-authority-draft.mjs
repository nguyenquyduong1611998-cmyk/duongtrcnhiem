// PR58 offline-only consistency check; deliberately not imported by any
// runtime endpoint. This result is NOT authentication or authorization.
// A missing, malformed, changed, or unavailable row is never a fallback grant.
import {ADMIN_UID} from './auth.mjs';

export async function inspectBootstrapAuthorityDraft(db){
  try{
    if(!db?.prepare)return null;
    const row=await db.prepare(`SELECT singleton_id,owner_uid,authority_epoch,changed_at
      FROM preview_owner_authority WHERE singleton_id=?`).bind(1).first();
    if(!row||row.singleton_id!==1||row.owner_uid!==ADMIN_UID||
      row.authority_epoch!==1||!Number.isSafeInteger(row.changed_at)||row.changed_at<=0)return null;
    return Object.freeze({bootstrapConsistent:true,authorityEpoch:1});
  }catch{return null;}
}
