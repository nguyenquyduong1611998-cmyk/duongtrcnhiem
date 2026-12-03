// Preview-only runtime diagnostic, not a permission grant.
// All legacy Owner-related handlers are fenced while this mode is selected.
// Do not activate until operator approves a maintenance window and prerequisites.
import {ADMIN_UID,decodeSegment,verifiedGoogleIdentity,requireStaging,json,checkRequest,smallJson} from './auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost} from './phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from './staging-db-binding.mjs';
export function legacyOwnerRoutesAllowed(env){
  const mode=env?.PHASE8B_OWNER_AUTHORITY_MODE;
  return mode===undefined||mode==='off';
}
export function ownerMaintenanceResponse(){
  return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
}
const positive=n=>Number.isSafeInteger(n)&&n>0;
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const now=()=>Math.floor(Date.now()/1000);
function diagnosticEnabled(request,env){
  return env?.PHASE8B_OWNER_AUTHORITY_MODE==='diagnostic'&&
    env.PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED==='true'&&
    env.PHASE4_STAGING_HOSTNAME===HOST&&isApprovedPhase4StagingHost(request,env);
}
async function inspectRuntimeOwner(request,env){
  try{
    if(!diagnosticEnabled(request,env))return null;
    const bound=bindStagingDatabaseForRequest(env,request);
    requireStaging(bound);
    if(!bound.AUTH_DB?.prepare)return null;
    const authorization=request.headers.get('authorization')||'';
    const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
    if(!m||m[1].length>8192||m[1].split('.').length!==3)return null;
    const snapshot=new Request(request.url,{headers:{authorization}});
    const identity=await verifiedGoogleIdentity(snapshot);
    if(!identity||identity.emailVerified!==true||!uidOK(identity.uid))return null;
    const c=decodeSegment(m[1].split('.')[1]);
    const fresh=t=>[c.auth_time,c.iat,c.exp,t].every(positive)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<=300;
    const start=now();
    if(c.sub!==identity.uid||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return null;
    const result=await bound.AUTH_DB.prepare('SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2').all();
    const end=now();
    if(result?.success!==true||!Array.isArray(result.results)||result.results.length!==1||end<start||end-start>5||!fresh(end))return null;
    const r=result.results[0];
    if(!r||r.singleton_id!==1||!uidOK(r.owner_uid)||r.owner_uid!==identity.uid||
      !positive(r.authority_epoch)||!positive(r.changed_at)||r.changed_at>=c.auth_time||
      (r.authority_epoch===1&&r.owner_uid!==ADMIN_UID))return null;
    return Object.freeze({matches:true,authorityEpoch:r.authority_epoch,authorityGranted:false,revocationCheck:'not-performed'});
  }catch{return null;}
}
// Only the existing schema preflight endpoint may call this. No schema data,
// UID, session or permission is returned; no actual Firebase account lookup.
export async function handleRuntimeOwnerDiagnostic(request,env){
  if(!diagnosticEnabled(request,env))return ownerMaintenanceResponse();
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  if(new URL(request.url).search)return json({error:'INVALID_REQUEST'},400);
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(Object.keys(data).length!==1||data.action!=='inspect-owner')return ownerMaintenanceResponse();
  const result=await inspectRuntimeOwner(request,env);
  return result?json({mode:'owner-authority-diagnostic',...result}):json({error:'ADMIN_AUTH_REQUIRED'},403);
}
