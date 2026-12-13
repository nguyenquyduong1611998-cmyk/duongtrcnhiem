// Preview-only runtime diagnostic, not a permission grant.
// All legacy Owner-related handlers are fenced while this mode is selected.
// Do not activate until operator approves a maintenance window and prerequisites.
import {PROJECT_ID,ADMIN_UID,decodeSegment,verifiedGoogleIdentity,requireStaging,json,checkRequest,smallJson} from './auth.mjs';
import {approvedOwnerRuntimeHost,ownerSessionMaxAge} from './phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from './staging-db-binding.mjs';
import {readRuntimeOwnerAccount} from './phase8b-owner-runtime-account.mjs';
import {issueRuntimeDiagnosticProof,verifyRuntimeDiagnosticProof} from './phase8b-owner-runtime-proof.mjs';
import {ownerCutoverConfigured,readCutoverAuthority} from './phase8b-owner-cutover-lock.mjs';
export function legacyOwnerRoutesAllowed(env){
  if(ownerCutoverConfigured(env)||env?.PHASE4_RELEASE_HOST_OPT_IN==='true')return false;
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
  return ['diagnostic','diagnostic-lookup','diagnostic-proof','draft-write-pilot'].includes(env?.PHASE8B_OWNER_AUTHORITY_MODE)&&
    (env.PHASE8B_OWNER_AUTHORITY_MODE!=='draft-write-pilot'||env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true')&&
    env.PHASE7_PREVIEW_SCHEMA_PREFLIGHT_ENABLED==='true'&&
    !!approvedOwnerRuntimeHost(request,env);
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
    const maxAge=ownerSessionMaxAge(request,env);
    const fresh=t=>[c.auth_time,c.iat,c.exp,t].every(positive)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<=maxAge;
    const start=now();
    if(c.sub!==identity.uid||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return null;
    const read=()=>ownerCutoverConfigured(env)?readCutoverAuthority(request,env,bound.AUTH_DB):bound.AUTH_DB.prepare('SELECT singleton_id,owner_uid,authority_epoch,changed_at FROM preview_owner_authority LIMIT 2').all();
    const result=await read();
    const end=now();
    if(result?.success!==true||!Array.isArray(result.results)||result.results.length!==1||end<start||end-start>5||!fresh(end))return null;
    const r=result.results[0];
    if(!r||r.singleton_id!==1||!uidOK(r.owner_uid)||r.owner_uid!==identity.uid||
      !positive(r.authority_epoch)||!positive(r.changed_at)||r.changed_at>=c.auth_time||
      (r.authority_epoch===1&&r.owner_uid!==ADMIN_UID))return null;
    let revocationCheck='not-performed',verifiedAt=end;
    if(['diagnostic-lookup','diagnostic-proof','draft-write-pilot'].includes(env.PHASE8B_OWNER_AUTHORITY_MODE)){
      const account=await readRuntimeOwnerAccount(snapshot,env,identity.uid);
      const checked=now();
      if(!account||account.projectId!==PROJECT_ID||account.uid!==identity.uid||
        account.disabled!==false||!positive(account.validSince)||c.auth_time<=account.validSince||
        !positive(account.checkedAt)||account.checkedAt<end||account.checkedAt>checked||
        checked<end||checked-start>5||!fresh(checked))return null;
      const again=await read(),finished=now(),row=again?.results?.[0];
      if(again?.success!==true||!Array.isArray(again.results)||again.results.length!==1||
        !row||row.singleton_id!==1||row.owner_uid!==r.owner_uid||
        row.authority_epoch!==r.authority_epoch||row.changed_at!==r.changed_at||
        finished<checked||finished-start>5||!fresh(finished))return null;
      revocationCheck='verified';verifiedAt=finished;
    }
    return Object.freeze({matches:true,authorityEpoch:r.authority_epoch,authorityGranted:false,revocationCheck,uid:identity.uid,changedAt:r.changed_at,authTime:c.auth_time,tokenExp:c.exp,token:m[1],startedAt:start,verifiedAt});
  }catch{return null;}
}
// Only the existing schema preflight endpoint may call this. No schema data,
// No UID, Google token or permission is returned in the diagnostic JSON.
// Proof mode issues a signed, short-lived non-authorizing diagnostic artifact.
export async function handleRuntimeOwnerDiagnostic(request,env){
  if(!diagnosticEnabled(request,env))return ownerMaintenanceResponse();
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  if(new URL(request.url).search)return json({error:'INVALID_REQUEST'},400);
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  const fields=Object.keys(data).sort().join(',');
  const proofMode=['diagnostic-proof','draft-write-pilot'].includes(env.PHASE8B_OWNER_AUTHORITY_MODE);
  const inspect=fields==='action'&&data.action==='inspect-owner'&&!proofMode;
  const lockedIssue=proofMode&&fields==='action'&&data.action==='issue-locked-owner-proof'&&
    env.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&env.PHASE8B_OWNER_CUTOVER_LOCK==='locked'&&
    typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT==='string'&&!!env.PHASE8B_OWNER_CUTOVER_CHECKPOINT;
  const issue=proofMode&&fields==='action'&&(data.action==='issue-owner-proof'||lockedIssue);
  const verify=proofMode&&fields==='action,proof'&&data.action==='verify-owner-proof'&&
    typeof data.proof==='string'&&data.proof.length>0&&data.proof.length<=2048;
  if(!inspect&&!issue&&!verify)return ownerMaintenanceResponse();
  const denied=()=>json({error:'ADMIN_AUTH_REQUIRED'},403);
  const result=await inspectRuntimeOwner(request,env);
  if(!result)return denied();
  const safe={mode:'owner-authority-diagnostic',matches:true,authorityEpoch:result.authorityEpoch,authorityGranted:false,revocationCheck:result.revocationCheck};
  if(inspect)return json(safe);
  const proofResult=issue?await issueRuntimeDiagnosticProof(request,env,result):
    await verifyRuntimeDiagnosticProof(request,env,data.proof,result);
  return proofResult?json({...safe,...proofResult,...(lockedIssue?{cutoverLocked:true}:{})}):denied();
}

// Server-only: a proof by itself never grants a write. This context is valid
// only for the restricted draft save pilot; SQL must check the tuple again.
export async function verifyOwnerDraftWriteContext(request,env,proof,requireFresh=false){
  try{
    if(env?.PHASE8B_OWNER_AUTHORITY_MODE!=='draft-write-pilot'||
      env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED!=='true'||
      env.PHASE6_ADMIN_DRAFTS_ENABLED!=='true'||
      typeof proof!=='string'||proof.length<1||proof.length>2048)return null;
    const a=await inspectRuntimeOwner(request,env);
    if(!a||a.revocationCheck!=='verified')return null;
    const result=await verifyRuntimeDiagnosticProof(request,env,proof,a);
    if(!result?.proofVerified)return null;
    const maxAge=requireFresh?300:ownerSessionMaxAge(request,env);
    const deadline=Math.min(result.expiresAt-1,a.startedAt+5,a.tokenExp-1,a.authTime+maxAge-1);
    const t=now();
    if(t<a.verifiedAt||t>deadline)return null;
    return Object.freeze({uid:a.uid,epoch:a.authorityEpoch,changedAt:a.changedAt,notBefore:a.verifiedAt,deadline});
  }catch{return null;}
}
