// PR89 OFFLINE ONLY. No runtime routes import this module.
// Explicit coordinator gate, independent store and durable single-dispatch
// claim. It does not implement a remote checkpoint service or live transfer.
import {json,smallJson} from '../../functions/_shared/auth.mjs';
import {claimDispatch89,reconcile87} from './phase8b-owner-checkpoint-recovery.mjs';
import {rehearseRuntimeTransfer85} from './phase8b-owner-transfer-receipt-rehearsal.mjs';
import {bindStagingDatabaseForRequest} from '../../functions/_shared/staging-db-binding.mjs';
const deny=()=>json({error:'RESERVATION_REQUIRED'},403);
export async function rehearseReservedTransfer89({request,env},store,revision){
 try{
  if(env?.TEST_ONLY_OWNER_RESERVED_TRANSFER_REHEARSAL!=='true'||!store||!Number.isSafeInteger(revision)||revision<2)return deny();
  const d=await smallJson(request.clone());
  if(d.action!=='commit')return deny();
  const cp=store.read();
  if(!cp||cp.phase!=='transition'||cp.revision!==revision||cp.intent.operationId!==d.operationId||cp.intent.nominationId!==d.nominationId)return deny();
  const checkpoint=[cp.epoch,cp.uid,cp.changedAt,cp.historyDigest].join(':');
  // A trusted retained checkpoint must match configuration. Do not derive
  // configuration from the target (potentially restored) database.
  if(env.PHASE8B_OWNER_CUTOVER_LOCK!=='locked'||env.PHASE8B_OWNER_CUTOVER_CHECKPOINT!==checkpoint)return deny();
  const db=bindStagingDatabaseForRequest(env,request).AUTH_DB;
  if(!db||db!==env.AUTH_DB_PREVIEW)return deny();
  let claimed=null;
  const response=await rehearseRuntimeTransfer85({request,env},async expected=>{
   claimed=await claimDispatch89(store,db,revision,expected);
   return !!claimed;
  });
  if(response.status!==200)return response;
  if(!claimed)return json({error:'TRANSFER_UNCONFIRMED'},503);
  const recovered=await reconcile87(store,db,claimed.revision);
  if(!recovered)return json({error:'TRANSFER_UNCONFIRMED'},503);
  return json({mode:'offline-reserved-transfer-rehearsal',authorityGranted:false,transferRecorded:true,checkpointReconciled:true,epoch:recovered.epoch,revision:recovered.revision});
 }catch{return json({error:'TRANSFER_UNCONFIRMED'},503);}
}
