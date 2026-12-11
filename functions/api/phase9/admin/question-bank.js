import {normalizeOwnerRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
// PR93: opt-in Preview only, interim fixed Google Admin authority, default OFF.
import {verifiedGoogleAdmin,requireStaging,json,failSafe,noSecrets} from '../../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,PHASE4_PINNED_STAGING_HOST,approvedOwnerRuntimeHost,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse,verifyOwnerDraftWriteContext} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {handlePhase9QuestionBankDraft,readBoundedDraftRequest,MAX_DRAFT_REQUEST_BYTES} from '../../../_shared/phase9-question-bank-draft.mjs';

export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
 // No new variable: use the existing locked, checkpoint-bound Owner pilot.
 const pilot=env?.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&
   env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true'&&
   env.PHASE8B_OWNER_CUTOVER_LOCK==='locked'&&
   typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT==='string'&&env.PHASE8B_OWNER_CUTOVER_CHECKPOINT.length>0;
 if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
 // Canonical release is locked Owner only. Preserve the exact existing Preview path.
 const release=pilot&&approvedOwnerRuntimeHost(request,env)===PHASE4_PINNED_STAGING_HOST;
 if(env?.PHASE9_QUESTION_BANK_DRAFT_ENABLED!=='true'||(!release&&(env.PHASE4_STAGING_HOSTNAME!==HOST||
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
  if(pilot){
   if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.proof!=='string')return json({error:'ADMIN_AUTH_REQUIRED'},403);
   const {proof,...draft}=data;
   const fence=await verifyOwnerDraftWriteContext(request,env,proof);
   if(!fence)return json({error:'ADMIN_AUTH_REQUIRED'},403);
   return await handlePhase9QuestionBankDraft(bound.AUTH_DB,draft,fence);
  }
  return await handlePhase9QuestionBankDraft(bound.AUTH_DB,data);
 }catch{return failSafe();}
}
