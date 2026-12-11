import {normalizeOwnerRuntimeConfig} from '../../../_shared/phase12b-packed-config.mjs';
import {ownerInviteTenurePilot,handleOwnerTenureInvitation} from '../../../_shared/phase8b-owner-invite-tenure.mjs';
import {ownerObserverManagementPilot,handleOwnerObserverManagement} from '../../../_shared/phase8b-owner-observer-management.mjs';
import {legacyOwnerRoutesAllowed,ownerMaintenanceResponse} from '../../../_shared/phase8b-owner-runtime-diagnostic.mjs';
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,PHASE4_PINNED_STAGING_HOST,approvedOwnerRuntimeHost,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {checkRequest,smallJson,json,requireStaging,noSecrets,failSafe} from '../../../_shared/auth.mjs';
import {handlePreviewGoogleAdminInvite} from '../../../_shared/phase8b-google-admin-invites.mjs';
export async function onRequestPost({request,env}){
  env=normalizeOwnerRuntimeConfig(env);
  if(!env)return json({error:'OWNER_AUTHORITY_NOT_ENABLED'},503);
  const pilot=ownerObserverManagementPilot(env);
  if(!legacyOwnerRoutesAllowed(env)&&!pilot)return ownerMaintenanceResponse();
  const release=pilot&&approvedOwnerRuntimeHost(request,env)===PHASE4_PINNED_STAGING_HOST;
  if(env?.PHASE8B_GOOGLE_ADMIN_INVITE_ENABLED!=='true'||env?.PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED!=='true'||
     (!release&&(env?.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST||!isApprovedPhase4StagingHost(request,env))))
    return json({error:'NOT_FOUND'},404);
  const bad=checkRequest(request);
  if(bad)return bad;
  if(new URL(request.url).search)return json({error:'INVALID_REQUEST'},400);
  const bound=bindStagingDatabaseForRequest(env,request);
  try{requireStaging(bound);}catch{return noSecrets();}
  try{
    let data;
    try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
    // Explicit locked-only candidate contract. Never fall back to legacy acceptance.
    if(['accept-locked','prepare-locked-approval'].includes(data?.action)){
      if(!pilot||!ownerInviteTenurePilot(env)||env.PHASE8B_OWNER_CUTOVER_LOCK!=='locked'||typeof env.PHASE8B_OWNER_CUTOVER_CHECKPOINT!=='string'||!env.PHASE8B_OWNER_CUTOVER_CHECKPOINT)return json({error:'ADMIN_AUTH_REQUIRED'},403);
      return await handleOwnerTenureInvitation(request,env,bound.AUTH_DB,{...data,action:data.action==='accept-locked'?'accept':'prepare-approval'});
    }
    if(pilot&&ownerInviteTenurePilot(env)&&['create','accept','prepare-approval','approve'].includes(data.action))
      return await handleOwnerTenureInvitation(request,env,bound.AUTH_DB,data);
    if(pilot)return await handleOwnerObserverManagement(request,env,bound.AUTH_DB,data,'invite');
    return await handlePreviewGoogleAdminInvite(request,bound.AUTH_DB,data);
  }catch{return failSafe();}
}
