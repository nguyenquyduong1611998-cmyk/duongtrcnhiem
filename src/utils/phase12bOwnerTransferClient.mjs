// PR137: preparation is read-only; a receipt is never an authority grant.
// The independently retained checkpoint and reservation are never made by this client.
const path='/api/auth/admin/preview-owner-nomination';
const mode='preview-owner-nomination-tenure-pilot';
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const pos=x=>Number.isSafeInteger(x)&&x>0;
const exact=(x,keys)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===keys;
const fail=()=>{throw Error('TRANSFER_RESPONSE_INVALID');};
/** @typedef {{operationId:string,nominationId:string,candidateUid:string,acceptedAt:number,ownerUid:string,authorityEpoch:number,changedAt:number,expiresAt:number,reservationReady:boolean}} TransferIntent */
export function validTransferBody(body){
 if(body?.action==='prepare-transfer')return exact(body,'action,nominationId,operationId')&&id(body.nominationId)&&id(body.operationId);
 return body?.action==='transfer'&&exact(body,'acceptedAt,action,candidateUid,confirmation,nominationId,operationId')&&id(body.nominationId)&&id(body.operationId)&&uid(body.candidateUid)&&pos(body.acceptedAt)&&body.confirmation==='TRANSFER_OWNER';
}
/** @param {any} d @param {any} body @param {number} epoch @param {string} ownerUid @param {number} now @returns {TransferIntent} */
export function decodeTransferIntent(d,body,epoch,ownerUid,now){
 if(!validTransferBody(body)||body.action!=='prepare-transfer'||!exact(d,'acceptedAt,authorityEpoch,authorityGranted,candidateUid,changedAt,expiresAt,mode,nominationId,operationId,ownerUid,receiptRecorded,reservationReady')||
  d.mode!==mode||d.authorityGranted!==false||d.receiptRecorded!==false||d.operationId!==body.operationId||d.nominationId!==body.nominationId||
  !pos(epoch)||epoch>=100||d.authorityEpoch!==epoch||!uid(ownerUid)||d.ownerUid!==ownerUid||!uid(d.candidateUid)||d.candidateUid===ownerUid||
  !pos(d.changedAt)||!pos(d.acceptedAt)||!pos(d.expiresAt)||!(d.changedAt<d.acceptedAt&&d.acceptedAt<=now&&now<d.expiresAt&&d.expiresAt<=d.acceptedAt+1800)||
  typeof d.reservationReady!=='boolean')return fail();
 return {operationId:d.operationId,nominationId:d.nominationId,candidateUid:d.candidateUid,acceptedAt:d.acceptedAt,ownerUid:d.ownerUid,authorityEpoch:d.authorityEpoch,changedAt:d.changedAt,expiresAt:d.expiresAt,reservationReady:d.reservationReady};
}
export function decodeTransferReceipt(d,body,epoch){
 if(!validTransferBody(body)||body.action!=='transfer'||!pos(epoch)||epoch>=100||
  !exact(d,'authorityEpoch,authorityGranted,checkpointUpdateRequired,mode,nominationId,operationId,receiptRecorded')||
  d.mode!==mode||d.authorityGranted!==false||d.receiptRecorded!==true||d.checkpointUpdateRequired!==true||
  d.operationId!==body.operationId||d.nominationId!==body.nominationId||d.authorityEpoch!==epoch+1)return fail();
 return {operationId:body.operationId,nominationId:body.nominationId,authorityEpoch:d.authorityEpoch};
}
/** @param {TransferIntent} intent @param {string} confirmation @param {number} now */
export function transferBody(intent,confirmation,now){
 if(!intent||intent.reservationReady!==true||confirmation!=='TRANSFER_OWNER'||!pos(now)||now>=intent.expiresAt||!pos(intent.authorityEpoch)||intent.authorityEpoch>=100)throw Error('TRANSFER_NOT_READY');
 const body={action:'transfer',operationId:intent.operationId,nominationId:intent.nominationId,candidateUid:intent.candidateUid,acceptedAt:intent.acceptedAt,confirmation};
 if(!validTransferBody(body))throw Error('TRANSFER_NOT_READY');
 return body;
}
/** @param {{body:Record<string,unknown>,getToken:()=>Promise<string>,isCurrent:()=>boolean,signal:AbortSignal,send:typeof fetch}} options */
export async function requestTransferPreparation({body,getToken,isCurrent,signal,send}){
 const check=()=>{if(!isCurrent()||signal.aborted)throw Error('SESSION_CHANGED');};
 check();if(!validTransferBody(body)||body.action!=='prepare-transfer'||typeof send!=='function')throw Error('TRANSFER_NOT_READY');
 const token=await getToken();check();if(typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 const r=await send(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});
 check();if(r.redirected||!r.ok||!(r.headers.get('content-type')||'').toLowerCase().startsWith('application/json'))return fail();
 const raw=await r.text();check();if(raw.length>4096)return fail();return JSON.parse(raw);
}
/** Commit returns no authority or result to the old panel. Transport closes session
 * and emits only a bounded receipt/uncertainty notice to its parent.
 * @param {{body:Record<string,unknown>,getToken:()=>Promise<string>,isCurrent:()=>boolean,signal:AbortSignal,send:typeof fetch}} options */
export async function dispatchPreparedTransfer({body,getToken,isCurrent,signal,send}){
 if(!isCurrent()||signal.aborted||!validTransferBody(body)||body.action!=='transfer'||typeof send!=='function')throw Error('TRANSFER_NOT_READY');
 const token=await getToken();
 if(!isCurrent()||signal.aborted||typeof token!=='string'||!token||token.length>8192)throw Error('SESSION_CHANGED');
 await send(path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',credentials:'same-origin',redirect:'error',signal});
}
