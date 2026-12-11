import {normalizePhase12cRuntimeConfig} from '../../_shared/phase12b-packed-config.mjs';
// PR100: authenticated active DEMO students only, read-only catalog, no answer data.
import {json,checkRequest,requireStaging,noSecrets,failSafe,managedDemoDirectoryMode} from '../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost,isApprovedPhase4ReleaseHost} from '../../_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../_shared/staging-db-binding.mjs';
import {readBoundedDraftRequest} from '../../_shared/phase9-question-bank-draft.mjs';
import {readVerifiedActiveDemoStudent} from '../../_shared/synthetic-quiz.mjs';
import {handlePhase9StudentCatalog,handlePhase9StudentCatalogPage} from '../../_shared/phase9-exam-publication.mjs';
export async function onRequestPost({request,env}){
 const release=isApprovedPhase4ReleaseHost(request,env);
 if(release&&(env.PHASE12_MANAGED_DEMO_ENABLED!=='true'||!managedDemoDirectoryMode(env)))return json({error:'NOT_FOUND'},404);
 if(env?.PHASE12C_RUNTIME_CONFIG!==undefined){
  env=normalizePhase12cRuntimeConfig(env);
  if(!env)return json({error:'RUNTIME_CONFIG_INVALID'},503);
 }
 if(env?.PHASE9_EXAM_PUBLICATION_ENABLED!=='true'||env.PHASE9_STUDENT_CATALOG_ENABLED!=='true'||(!release&&(env.PHASE4_STAGING_HOSTNAME!==HOST||!isApprovedPhase4StagingHost(request,env))))return json({error:'NOT_FOUND'},404);
 const url=new URL(request.url);
 if(url.search)return json({error:'INVALID_REQUEST'},400);
 const bad=checkRequest(request);if(bad)return bad;
 const bound=bindStagingDatabaseForRequest(env,request);
 try{requireStaging(bound);}catch{return noSecrets();}
 try{
  const identity=await readVerifiedActiveDemoStudent(bound.AUTH_DB,request,release?{releaseScope:true}:{});
  if(!identity)return json({error:'UNAUTHORIZED'},401);
  let data;try{data=await readBoundedDraftRequest(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(data?.action==='catalog-page'){
   if(env.PHASE12C_STUDENT_CATALOG_PAGE_ENABLED!=='true')return json({error:'NOT_FOUND'},404);
   return await handlePhase9StudentCatalogPage(bound.AUTH_DB,identity,data);
  }
  return await handlePhase9StudentCatalog(bound.AUTH_DB,data);
 }catch{return failSafe();}
}
