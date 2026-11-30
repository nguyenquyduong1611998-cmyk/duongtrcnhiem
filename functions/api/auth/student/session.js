// Phase 8B: exact Preview, read-only self-session validation.
import {bindStagingDatabaseForRequest} from '../../../_shared/staging-db-binding.mjs';
import {checkRequest,smallJson,json,requireStaging,noSecrets,failSafe} from '../../../_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost} from '../../../_shared/phase4-host-guard.mjs';
import {verifyDemoQuizIdToken} from '../../../_shared/synthetic-quiz.mjs';
import {bearerToken} from '../../../_shared/demo-quiz-token.mjs';

export async function readActivePreviewStudent(db,request,options={}){
  // options only for signed offline test fixtures; the route never accepts overrides.
  const uid=await verifyDemoQuizIdToken(bearerToken(request),options);
  if(!uid)return json({error:'UNAUTHORIZED'},401);
  const row=await db.prepare('SELECT username,firebase_uid FROM demo_students WHERE firebase_uid=? AND active=1').bind(uid).first();
  if(row?.firebase_uid!==uid||!/^test_hv_[a-f0-9]{12}$/.test(row.username||''))
    return json({error:'UNAUTHORIZED'},401);
  return json({mode:'synthetic-only',active:true,uid,username:row.username});
}
export async function onRequestPost({request,env}){
  const url=new URL(request.url);
  if(url.hostname!==PHASE4_PILOT_PREVIEW_HOST||!isApprovedPhase4StagingHost(request,env))
    return json({error:'NOT_FOUND'},404);
  const invalid=checkRequest(request);
  if(invalid)return invalid;
  if(url.search)return json({error:'INVALID_REQUEST'},400);
  let data;
  try{data=await smallJson(request);}catch{return json({error:'INVALID_REQUEST'},400);}
  if(Object.keys(data).length!==0)return json({error:'INVALID_REQUEST'},400);
  const bound=bindStagingDatabaseForRequest(env,request);
  try{requireStaging(bound);}catch{return noSecrets();}
  try{return await readActivePreviewStudent(bound.AUTH_DB,request);}
  catch(error){console.error('Preview session check category:',error?.name||'unknown');return failSafe();}
}
