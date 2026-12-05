// PR100: authenticated active DEMO students only, read-only catalog, no answer data.
import {json,checkRequest,requireStaging,noSecrets,failSafe} from '../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost} from '../../_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../_shared/staging-db-binding.mjs';
import {readBoundedDraftRequest} from '../../_shared/phase9-question-bank-draft.mjs';
import {verifyActiveDemoQuizStudent} from '../../_shared/synthetic-quiz.mjs';
import {handlePhase9StudentCatalog} from '../../_shared/phase9-exam-publication.mjs';
export async function onRequestPost({request,env}){
 if(env?.PHASE9_EXAM_PUBLICATION_ENABLED!=='true'||env.PHASE9_STUDENT_CATALOG_ENABLED!=='true'||env.PHASE4_STAGING_HOSTNAME!==HOST||!isApprovedPhase4StagingHost(request,env))return json({error:'NOT_FOUND'},404);
 const url=new URL(request.url);
 if(url.search)return json({error:'INVALID_REQUEST'},400);
 const bad=checkRequest(request);if(bad)return bad;
 const bound=bindStagingDatabaseForRequest(env,request);
 try{requireStaging(bound);}catch{return noSecrets();}
 try{
  if(!await verifyActiveDemoQuizStudent(bound.AUTH_DB,request))return json({error:'UNAUTHORIZED'},401);
  let data;try{data=await readBoundedDraftRequest(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  return await handlePhase9StudentCatalog(bound.AUTH_DB,data);
 }catch{return failSafe();}
}
