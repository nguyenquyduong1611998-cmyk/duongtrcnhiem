// Offline only: no runtime endpoint or live authority grants.
import {createHash} from 'node:crypto';
import {PROJECT_ID,decodeSegment,verifiedGoogleIdentity} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST as HOST,isApprovedPhase4StagingHost} from '../../functions/_shared/phase4-host-guard.mjs';
import {inspectOwnerEpochProof} from './phase8b-owner-epoch-fence.mjs';
import {MAX_AUTH_AGE} from './phase8b-owner-fresh-auth.mjs';
const pos=n=>Number.isSafeInteger(n)&&n>0;
const id=x=>typeof x==='string'&&/^[a-f0-9]{32}$/.test(x);
const uidOK=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&!x.startsWith('student_');
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const hash=(i,e)=>createHash('sha256').update('preview-owner-nomination-email-v1:'+i+':'+e).digest('hex');
async function candidateEvidence(request,env,options){
  if(env?.PHASE4_STAGING_HOSTNAME!==HOST||!isApprovedPhase4StagingHost(request,env))return null;
  const authorization=request.headers.get('authorization')||'';
  const m=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
  if(!m||m[1].length>8192||m[1].split('.').length!==3)return null;
  const identity=await verifiedGoogleIdentity(new Request(request.url,{headers:{authorization}}));
  if(!identity?.emailVerified||!uidOK(identity.uid)||!email(identity.email))return null;
  const c=decodeSegment(m[1].split('.')[1]),start=options.clock();
  const fresh=t=>pos(t)&&[c.auth_time,c.iat,c.exp].every(pos)&&c.auth_time<=c.iat&&c.iat<=t&&t<c.exp&&t-c.auth_time<MAX_AUTH_AGE;
  if(c.sub!==identity.uid||Object.hasOwn(c.firebase,'tenant')||!fresh(start))return null;
  const a=await options.lookupAccount(identity.uid),end=options.clock();
  if(!fresh(end)||end<start||end-start>5||!a||a.projectId!==PROJECT_ID||a.uid!==identity.uid||a.disabled!==false||
    !pos(a.validSince)||a.validSince>=c.auth_time||!pos(a.checkedAt)||a.checkedAt<start||a.checkedAt>end||end-a.checkedAt>5)return null;
  return {uid:identity.uid,email:email(identity.email),authTime:c.auth_time,deadline:Math.min(start+5,c.exp-1,c.auth_time+MAX_AUTH_AGE-1)};
}
// The synthetic receipt is both an audit event and a one-time consumption marker.
// Do not change the real nomination state machine to call a consumed row cancelled.
export async function rehearseOwnerTransfer(ownerRequest,candidateRequest,env,proof,nominationId,operationId,options={}){
  try{
    if(!id(nominationId)||!id(operationId)||env?.PHASE8B_OWNER_NOMINATION_ENABLED!=='true'||
      env?.PHASE8B_GOOGLE_ADMIN_ROLE_ENABLED!=='true')return null;
    const a=await inspectOwnerEpochProof(ownerRequest,env,proof,options);
    if(!a||a.authorityGranted!==false||a.epoch>=Number.MAX_SAFE_INTEGER)return null;
    const candidate=await candidateEvidence(candidateRequest,env,options);
    if(!candidate||candidate.uid===a.uid)return null;
    const deadline=Math.min(a.deadline,candidate.deadline);
    if(options.clock()>deadline)return null;
    const db=env.AUTH_DB_PREVIEW;
    const r=await db.batch([
      db.prepare(`INSERT INTO synthetic_owner_transfer_receipts(operation_id,nomination_id,old_uid,new_uid,old_epoch,new_epoch,transferred_at,allowed)
        SELECT ?,?,?,?,?,?,unixepoch(),CASE WHEN
          (SELECT COUNT(*) FROM preview_owner_authority)=1 AND
          EXISTS(SELECT 1 FROM preview_owner_authority WHERE singleton_id=1 AND owner_uid=? AND authority_epoch=? AND changed_at=?) AND
          EXISTS(SELECT 1 FROM preview_owner_nominations WHERE nomination_id=? AND nominated_by=? AND candidate_uid=? AND email_hash=?
            AND state='accepted' AND created_at>? AND accepted_at>=created_at AND accepted_at<expires_at
            AND accepted_at<? AND expires_at>unixepoch()) AND
          unixepoch()<=? AND unixepoch()>? THEN 1 ELSE 0 END`)
        .bind(operationId,nominationId,a.uid,candidate.uid,a.epoch,a.epoch+1,
          a.uid,a.epoch,a.changedAt,nominationId,a.uid,candidate.uid,hash(nominationId,candidate.email),a.changedAt,candidate.authTime,deadline,a.changedAt),
      db.prepare(`UPDATE preview_owner_authority SET owner_uid=?,authority_epoch=?,changed_at=(SELECT transferred_at FROM synthetic_owner_transfer_receipts WHERE operation_id=?)
        WHERE singleton_id=1`).bind(candidate.uid,a.epoch+1,operationId)
    ]);
    if(!Array.isArray(r)||r.length!==2||!r.every(x=>x.success===true&&x.meta?.changes===1))return null;
    return Object.freeze({syntheticTransfer:true,nominationConsumed:true,epoch:a.epoch+1,authorityGranted:false});
  }catch{return null;}
}
