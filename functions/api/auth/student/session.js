// Phase 8B: exact Preview, read-only self-session validation.
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {checkRequest,smallJson,json,requireStaging,noSecrets,failSafe,managedDemoDirectoryMode} from '../../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost,isApprovedPhase4ReleaseHost} from '../../../_shared/phase4-host-guard.mjs';
import {readVerifiedActiveDemoStudent} from '../../../_shared/synthetic-quiz.mjs';

export async function readActivePreviewStudent(db,request,options={}){
  // options only for signed offline test fixtures; the route never accepts overrides.
  const row=await readVerifiedActiveDemoStudent(db,request,options);
  if(!row||!/^test_hv_[a-f0-9]{12}$/.test(row.username||''))
    return json({error:'UNAUTHORIZED'},401);
  return json({mode:'synthetic-only',active:true,uid:row.firebase_uid,username:row.username});
}
export async function onRequestPost({request,env}){
  const url=new URL(request.url);
  const release=isApprovedPhase4ReleaseHost(request,env);
  if(release&&(env.PHASE12_MANAGED_DEMO_ENABLED!=='true'||!managedDemoDirectoryMode(env)))return json({error:'NOT_FOUND'},404);
  if(!release&&(url.hostname!==PHASE4_PILOT_PREVIEW_HOST||!isApprovedPhase4StagingHost(request,env)))
    return json({error:'NOT_FOUND'},404);
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  if(url.search)return json({error:'INVALID_REQUEST'},400);
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(Object.keys(data).length!==0)return json({error:'INVALID_REQUEST'},400);
  const bound=bindStagingDatabaseForRequest(env,request);
  try{requireStaging(bound);}catch{return noSecrets();}
  try{return await readActivePreviewStudent(bound.AUTH_DB,request,release?{releaseScope:true}:{});}
  catch(error){console.error('Preview session check category:',error?.name||'unknown');return failSafe();}
}
