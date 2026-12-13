import {normalizeOwnerRuntimeConfig,normalizePhase12cRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
// PR97: opt-in Preview only, interim fixed Google Admin authority, default OFF.
import {verifiedGoogleAdmin,requireStaging,json,failSafe,noSecrets} from '../../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,PHASE4_PINNED_STAGING_HOST,approvedOwnerRuntimeHost,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse,verifyOwnerDraftWriteContext} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {readBoundedDraftRequest,MAX_DRAFT_REQUEST_BYTES} from '../../../_shared/phase9-question-bank-draft.mjs';
import {handlePhase10AdminResults} from '../../../_shared/phase10-admin-results.mjs';
import {handlePhase9Publication} from '../../../_shared/phase9-exam-publication.mjs';
import {handlePhase9ExamDraft} from '../../../_shared/phase9-exam-draft.mjs';

export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  env=normalizePhase12cRuntimeConfig(env);
  if(!env)return json({error:'RUNTIME_CONFIG_INVALID'},503);
 const pilot=env?.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&
   env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true'&&
   env.PHASE8B_OWNER_CUTOVER_LOCK==='locked'&&
   typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT==='string'&&env.PHASE8B_OWNER_CUTOVER_CHECKPOINT.length>0;
 if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
 // Canonical release is locked Owner only. Preserve the exact existing Preview path.
 const release=pilot&&approvedOwnerRuntimeHost(request,env)===PHASE4_PINNED_STAGING_HOST;
 if(env?.PHASE9_EXAM_DRAFT_ENABLED!=='true'||(!release&&(env.PHASE4_STAGING_HOSTNAME!==HOST||
    !isApprovedPhase4StagingHost(request,env))))return json({error:'NOT_FOUND'},404);
 const url=new URL(request.url);
 if(url.search)return json({error:'INVALID_REQUEST'},400);
 if(request.method!=='POST')return json({error:'METHOD_NOT_ALLOWED'},405);
 if((request.headers.get('content-type')||'').split(';')[0].trim().toLowerCase()!=='application/json')
  return json({error:'CONTENT_TYPE_REQUIRED'},415);
 const origin=request.headers.get('origin');
 if(origin!==null&&origin!==url.origin)return json({error:'FORBIDDEN_ORIGIN'},403);
 const length=request.headers.get('content-length');
 if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_DRAFT_REQUEST_BYTES))
  return json({error:'BODY_TOO_LARGE'},413);
 const bound=bindStagingDatabaseForRequest(env,request);
 try{requireStaging(bound);}catch{return noSecrets();}
 try{
  if(!pilot&&!await verifiedGoogleAdmin(request))return json({error:'ADMIN_AUTH_REQUIRED'},403);
  let data;
  try{data=await readBoundedDraftRequest(request);}
  catch(e){return e?.message==='BODY_TOO_LARGE'?json({error:'BODY_TOO_LARGE'},413):json({error:'INVALID_REQUEST'},400);}
  let fence;
  if(pilot){
   if(!['list','get','create','manage-get','edit','copy','delete','publication-list','publish','publish-configured','withdraw','results-list','results-page',...(release?['results-range','publication-page','publication-get']:[])].includes(data?.action))return ownerMaintenanceResponse();
   if(typeof data.proof!=='string')return json({error:'ADMIN_AUTH_REQUIRED'},403);
   const {proof,...draft}=data;
   fence=await verifyOwnerDraftWriteContext(request,env,proof);
   if(!fence)return json({error:'ADMIN_AUTH_REQUIRED'},403);
   data=draft;
  }
  if(data?.action==='results-list'||data?.action==='results-page'||data?.action==='results-range'){
   // PR145 fixed Admin only. Locked Owner pilot deliberately does not allow this action yet.
   if(data.action==='results-range'&&((pilot&&!release)||env.PHASE12C_REPORT_RANGE_ENABLED!=='true'||env.PHASE12C_HISTORY_PAGE_ENABLED!=='true'))return json({error:'NOT_FOUND'},404);
   if(data.action==='results-page'&&env.PHASE12C_HISTORY_PAGE_ENABLED!=='true')return json({error:'NOT_FOUND'},404);
   if(env.PHASE10_ADMIN_RESULTS_ENABLED!=='true'||env.PHASE10_EXAM_SESSION_ENABLED!=='true'||env.PHASE10_EXAM_SUBMISSION_ENABLED!=='true')return json({error:'NOT_FOUND'},404);
   return await handlePhase10AdminResults(bound.AUTH_DB,data,fence,release);
  }
  if(['publication-list','publication-page','publication-get','publish','publish-configured','withdraw'].includes(data?.action)){
   // PR147 fixed Admin only; locked Owner proof allowlist is deliberately unchanged.
   if(data.action==='publication-page'&&((pilot&&!release)||env.PHASE12C_PUBLICATION_PAGE_ENABLED!=='true'))return json({error:'NOT_FOUND'},404);
   // PR152: separate default-OFF exact lookup; no locked Owner proof admission.
   if(data.action==='publication-get'&&((pilot&&!release)||env.PHASE12C_PUBLICATION_LOOKUP_ENABLED!=='true'))return json({error:'NOT_FOUND'},404);
   if(env.PHASE9_EXAM_PUBLICATION_ENABLED!=='true')return json({error:'NOT_FOUND'},404);
   return await handlePhase9Publication(bound.AUTH_DB,data,env.PHASE10_EXAM_POLICY_ENABLED==='true'&&env.PHASE10_EXAM_SESSION_ENABLED==='true'&&env.PHASE10_EXAM_SUBMISSION_ENABLED==='true',fence,release);
  }
  return await handlePhase9ExamDraft(bound.AUTH_DB,data,env.PHASE9_EXAM_MANAGE_ENABLED==='true',fence);
 }catch{return failSafe();}
}
