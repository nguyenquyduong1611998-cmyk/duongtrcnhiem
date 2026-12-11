import {normalizeOwnerRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
import {ownerRoleDiscoveryPilot,discoverOwnerRole} from '../../../_shared/phase8b-owner-role-discovery.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
// Phase 8B.4a: default-OFF, read-only role discovery. No grants or mutations.
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,PHASE4_PINNED_STAGING_HOST,approvedOwnerRuntimeHost,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {checkRequest,smallJson,json,requireStaging,noSecrets,failSafe} from '../../../_shared/auth.mjs';
import {readPreviewGoogleAdminRole} from '../../../_shared/phase8b-google-admin-roles.mjs';

export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  const pilot=ownerRoleDiscoveryPilot(env);
  if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
  const release=pilot&&approvedOwnerRuntimeHost(request,env)===PHASE4_PINNED_STAGING_HOST;
  if(env?.PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED!=='true'||
     (!release&&(env?.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST||!isApprovedPhase4StagingHost(request,env))))return json({error:'NOT_FOUND'},404);
  const bad=checkRequest(request);
  if(bad)return bad;
  if(new URL(request.url).search)return json({error:'INVALID_REQUEST'},400);
  const bound=bindStagingDatabaseForRequest(env,request);
  try{requireStaging(bound);}catch{return noSecrets();}
  try{
    let data;
    try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
    if(pilot)return await discoverOwnerRole(request,env,bound.AUTH_DB,data);
    if(Object.keys(data).length!==0)return json({error:'INVALID_REQUEST'},400);
    const role=await readPreviewGoogleAdminRole(request,bound.AUTH_DB);
    if(!role)return json({error:'ADMIN_AUTH_REQUIRED'},403);
    return json({mode:'preview-google-role-discovery',role});
  }catch{return failSafe();}
}
