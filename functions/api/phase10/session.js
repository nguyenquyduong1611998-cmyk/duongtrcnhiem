import {normalizePhase12cRuntimeConfig} from '../../_shared/phase12b-packed-config.mjs';
// PR101: exact opted-in Preview, active signed DEMO student; independent OFF gate.
import {json,checkRequest,requireStaging,noSecrets,failSafe,managedDemoDirectoryMode,smallJson} from '../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost,isApprovedPhase4ReleaseHost} from '../../_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../_shared/staging-db-binding.mjs';
import {readVerifiedActiveDemoStudent} from '../../_shared/synthetic-quiz.mjs';
import {handlePhase10Session,handlePhase10SessionPage} from '../../_shared/phase10-exam-session.mjs';
export async function onRequestPost({request,env}){
 const release=isApprovedPhase4ReleaseHost(request,env);
 if(release&&(env.PHASE12_MANAGED_DEMO_ENABLED!=='true'||!managedDemoDirectoryMode(env)))return json({error:'NOT_FOUND'},404);
 if(env?.PHASE12C_RUNTIME_CONFIG!==undefined){
  env=normalizePhase12cRuntimeConfig(env);
  if(!env)return json({error:'RUNTIME_CONFIG_INVALID'},503);
 }
 if(env?.PHASE10_EXAM_SESSION_ENABLED!=='true'||env.PHASE9_EXAM_PUBLICATION_ENABLED!=='true'||env.PHASE9_STUDENT_CATALOG_ENABLED!=='true'||(!release&&(env.PHASE4_STAGING_HOSTNAME!==HOST||!isApprovedPhase4StagingHost(request,env))))return json({error:'NOT_FOUND'},404);
 if(new URL(request.url).search)return json({error:'INVALID_REQUEST'},400);
 const bad=checkRequest(request);if(bad)return bad;
 const bound=bindStagingDatabaseForRequest(env,request);
 try{requireStaging(bound);}catch{return noSecrets();}
 try{
  const identity=await readVerifiedActiveDemoStudent(bound.AUTH_DB,request,release?{releaseScope:true}:{});
  if(!identity)return json({error:'UNAUTHORIZED'},401);
  let data;try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(data?.action==='list-page'){
   if(env.PHASE12C_HISTORY_PAGE_ENABLED!=='true'||env.PHASE10_EXAM_SUBMISSION_ENABLED!=='true')return json({error:'NOT_FOUND'},404);
   return await handlePhase10SessionPage(bound.AUTH_DB,identity,data,release);
  }
  return await handlePhase10Session(bound.AUTH_DB,identity,data,env.PHASE10_EXAM_SUBMISSION_ENABLED==='true',release);
 }catch{return failSafe();}
}
