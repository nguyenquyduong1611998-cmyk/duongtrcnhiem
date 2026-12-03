// PR62: offline rehearsal only. Not imported by any runtime endpoint.
// A match is diagnostic, not an authorization grant, transfer, or session.
import {ADMIN_UID,requireStaging,verifiedGoogleIdentity} from './auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost} from './phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from './staging-db-binding.mjs';

const validUid=uid=>typeof uid==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(uid)&&!uid.startsWith('student_');
const validEpoch=epoch=>Number.isSafeInteger(epoch)&&epoch>=1;

// expectedEpoch is a mandatory server-side rehearsal input, NEVER a client
// claim. Future runtime writers must fence the epoch inside their mutation.
export async function inspectPreviewOwnerAuthorityShadow(request,env,expectedEpoch){
  try{
    if(env?.PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED!=='true'||
      env.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST||
      !isApprovedPhase4StagingHost(request,env)||!validEpoch(expectedEpoch))return null;
    const bound=bindStagingDatabaseForRequest(env,request);
    requireStaging(bound);
    if(!bound.AUTH_DB?.prepare)return null;
    const identity=await verifiedGoogleIdentity(request);
    if(!identity||identity.emailVerified!==true||!validUid(identity.uid))return null;

    // Do not use first(): even an unexpectedly malformed table with duplicate
    // rows must fail closed. No writes, no bootstrap fallback or cache.
    const result=await bound.AUTH_DB.prepare(`SELECT singleton_id,owner_uid,authority_epoch,changed_at
      FROM preview_owner_authority LIMIT 2`).all();
    if(result?.success!==true||!Array.isArray(result.results)||result.results.length!==1)return null;
    const row=result.results[0];
    if(!row||row.singleton_id!==1||!validUid(row.owner_uid)||
      !validEpoch(row.authority_epoch)||
      !Number.isSafeInteger(row.changed_at)||row.changed_at<=0||
      (row.authority_epoch===1&&row.owner_uid!==ADMIN_UID)||
      row.owner_uid!==identity.uid||row.authority_epoch!==expectedEpoch)return null;
    return Object.freeze({matches:true,authorityEpoch:row.authority_epoch,authorityGranted:false});
  }catch{return null;}
}
