// PR131: offline operator evidence only. No network, D1 writes, credentials,
// automatic environment updates, or authorization. Never trust a target
// export as the source of the predecessor checkpoint or reservation.
import {readFileSync,writeFileSync,statSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {ADMIN_UID} from '../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,PHASE4_PINNED_STAGING_HOST} from '../functions/_shared/phase4-host-guard.mjs';
import {inspectTransferHistory86} from './phase12b-owner-checkpoint-history.mjs';
const tag='preview-owner-transfer-reservation-v1';
const pos=x=>Number.isSafeInteger(x)&&x>0;
const uid=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const cpText=h=>[h.epoch,h.uid,h.changedAt,h.historyDigest].join(':');
function parseCheckpoint(raw){
 if(typeof raw!=='string'||raw.length>256)return null;
 const parts=raw.split(':');if(parts.length!==4)return null;
 const [e,u,c,d]=parts,epoch=Number(e),changedAt=Number(c);
 if(!pos(epoch)||epoch>100||String(epoch)!==e||!uid(u)||!pos(changedAt)||String(changedAt)!==c||!hash(d)||
    (epoch===1&&u!==ADMIN_UID))return null;
 return {epoch,uid:u,changedAt,historyDigest:d};
}
function parseReservation(value){
 if(!Array.isArray(value)||value.length!==6||value[0]!==tag)return null;
 const [,checkpoint,operationId,nominationId,candidateUid,acceptedAt]=value,prior=parseCheckpoint(checkpoint);
 if(!prior||prior.epoch>=100||!id(operationId)||!id(nominationId)||!uid(candidateUid)||
    candidateUid===prior.uid||(candidateUid===ADMIN_UID&&prior.epoch<2)||!pos(acceptedAt)||acceptedAt<=prior.changedAt)return null;
 return {prior,checkpoint,operationId,nominationId,candidateUid,acceptedAt};
}
async function inspect(rows,host){
 if(!Array.isArray(rows)||rows.length<1||rows.length>99)return null;
 // Fixed read-only snapshot adapter, not a remote binding. Export order must
 // match the documented SELECT; all fields are validated by PR86.
 return inspectTransferHistory86({prepare(){return {async all(){return {success:true,results:rows};}}}},
   {includeRecoveryEvidence:true,host});
}
export async function reserveCheckpoint131(intent,rows,host=HOST){
 if(!intent||typeof intent!=='object'||Array.isArray(intent)||
    Object.keys(intent).sort().join(',')!=='acceptedAt,candidateUid,checkpoint,nominationId,operationId')return null;
 const value=[tag,intent.checkpoint,intent.operationId,intent.nominationId,intent.candidateUid,intent.acceptedAt];
 const p=parseReservation(value),h=await inspect(rows,host);
 if(!p||!h||cpText(h)!==p.checkpoint||p.acceptedAt>Math.floor(Date.now()/1000))return null;
 return Object.freeze(value);
}
export async function recoverCheckpoint131(reservation,rows,host=HOST){
 const p=parseReservation(reservation),h=await inspect(rows,host);
 if(!p||!h||h.epoch!==p.prior.epoch+1||h.uid!==p.candidateUid||
    h.changedAt<=p.prior.changedAt||h.changedAt>Math.floor(Date.now()/1000)||
    h.previousHistoryDigest!==p.prior.historyDigest||h.lastOperationId!==p.operationId||
    h.lastNominationId!==p.nominationId||rows.at(-1).accepted_at!==p.acceptedAt)return null;
 return Object.freeze({previousCheckpoint:p.checkpoint,nextCheckpoint:cpText(h),
   operationId:p.operationId,nominationId:p.nominationId,epoch:h.epoch,
   authorityGranted:false,configurationChanged:false,operatorApprovalRequired:true});
}
function readJson(path){
 const st=statSync(path);
 if(!st.isFile()||st.size>1024*1024)throw Error('INPUT_INVALID');
 return JSON.parse(readFileSync(path,'utf8'));
}
async function main(){
 const [action,input,snapshot,output,host=HOST,...extra]=process.argv.slice(2);
 if(extra.length||(host!==HOST&&host!==PHASE4_PINNED_STAGING_HOST)||!['reserve','recover'].includes(action)||!input||!snapshot||!output||
    new Set([input,snapshot,output].map(x=>resolve(x))).size!==3)throw Error('USAGE');
 const value=await (action==='reserve'?reserveCheckpoint131:recoverCheckpoint131)(readJson(input),readJson(snapshot),host);
 if(!value)throw Error('EVIDENCE_MISMATCH');
 // Exclusive output, never overwrite a retained record. A successful local
 // file write is not a remote checkpoint update or dispatch permission.
 writeFileSync(output,JSON.stringify(value)+'\n',{flag:'wx',mode:0o600,flush:true});
 console.log('Evidence file created; operator review required. No configuration changed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 main().catch(()=>{console.error('Checkpoint operation denied; no automatic recovery or retry.');process.exitCode=1;});
}
