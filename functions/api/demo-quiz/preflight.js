import {normalizeOwnerRuntimeConfig} from '../../_shared/phase12b-packed-config.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse,verifyOwnerDraftWriteContext} from '../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {bindStagingDatabaseForRequest} from '../../_shared/staging-db-binding.mjs';
import {
  requireStaging,json,checkRequest,smallJson,
  verifiedGoogleAdmin,noSecrets,failSafe,
} from '../../_shared/auth.mjs';
import {inspectStagingDemoQuizSchema}
  from '../../_shared/phase4-staging-preflight.mjs';
import {isApprovedPhase4StagingHost,PHASE4_PILOT_PREVIEW_HOST}
  from '../../_shared/phase4-host-guard.mjs';

// Read-only, Admin-only and OFF until independently approved in staging.
// NO migration execution, SQL input, table rows, credentials or identifiers.
export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  const pilot=env?.PHASE8B_OWNER_AUTHORITY_MODE==='draft-write-pilot'&&
    env.PHASE8B_OWNER_DRAFT_WRITE_ENABLED==='true'&&
    env.PHASE8B_OWNER_CUTOVER_LOCK==='locked'&&
    typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT==='string'&&env.PHASE8B_OWNER_CUTOVER_CHECKPOINT.length>0;
  if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
  const rawEnv=env;
  env=bindStagingDatabaseForRequest(env,request);
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  if(env?.PHASE4_STAGING_PREFLIGHT_ENABLED!=='true')
    return json({error:'NOT_FOUND'},404);
  if(!isApprovedPhase4StagingHost(request,env))
    return json({error:'NOT_FOUND'},404);
  try{requireStaging(env);}catch{return noSecrets();}
  if(pilot&&(new URL(request.url).hostname!==PHASE4_PILOT_PREVIEW_HOST||rawEnv.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST))return ownerMaintenanceResponse();
  if(!pilot&&!await verifiedGoogleAdmin(request))
    return json({error:'ADMIN_AUTH_REQUIRED'},403);
  let input;
  try{input=await smallJson(request);}
  catch{return json({error:'INVALID_REQUEST'},400);}
  if(pilot){
    if(new URL(request.url).search||Object.keys(input).sort().join(',')!=='action,proof'||input.action!=='inspect')
      return json({error:'INVALID_REQUEST'},400);
    const fence=await verifyOwnerDraftWriteContext(request,rawEnv,input.proof);
    if(!fence)return json({error:'ADMIN_AUTH_REQUIRED'},403);
    try{
      const report=await inspectStagingDemoQuizSchema(env.AUTH_DB,{profile:'preview-demo',fence});
      return report===null?json({error:'ADMIN_AUTH_REQUIRED'},403):json(report);
    }catch{return failSafe();}
  }
  if(Object.keys(input).length!==1||input.action!=='inspect')
    return json({error:'INVALID_REQUEST'},400);
  // Only the approved, opted-in branch alias may use the two-table
  // Preview profile; canonical staging retains its stricter check.
  const profile=new URL(request.url).hostname===PHASE4_PILOT_PREVIEW_HOST
    ? 'preview-demo':'canonical';
  try{return json(await inspectStagingDemoQuizSchema(env.AUTH_DB,{profile}));}
  catch(error){
    console.error('Phase4 preflight error type:',error?.name||'unknown');
    return failSafe();
  }
}
