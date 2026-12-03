// Offline-only diagnostic fixture. Never imported by an application endpoint.
// The lookup and clock are trusted server-side test adapters, not client inputs.
import {PROJECT_ID,decodeSegment,verifiedGoogleIdentity,requireStaging} from '../../functions/_shared/auth.mjs';
import {PHASE4_PILOT_PREVIEW_HOST,isApprovedPhase4StagingHost} from '../../functions/_shared/phase4-host-guard.mjs';
import {bindStagingDatabaseForRequest} from '../../functions/_shared/staging-db-binding.mjs';
import {inspectPreviewOwnerAuthorityShadow} from '../../functions/_shared/phase8b-owner-authority-shadow.mjs';

const positiveInt=x=>Number.isSafeInteger(x)&&x>0;
const validEpoch=positiveInt;
export const MAX_AUTH_AGE=300;
const MAX_LOOKUP_AGE=15;
const fresh=(p,now)=>positiveInt(now)&&positiveInt(p?.auth_time)&&positiveInt(p?.iat)&&positiveInt(p?.exp)&&
  p.auth_time<=p.iat&&p.iat<=now&&now<p.exp&&now-p.auth_time<=MAX_AUTH_AGE;

export async function inspectFreshOwner(request,env,expectedEpoch,{lookupAccount,clock}={}){
  try{
    if(env?.PHASE8B_OWNER_AUTHORITY_SHADOW_ENABLED!=='true'||
      env.PHASE4_STAGING_HOSTNAME!==PHASE4_PILOT_PREVIEW_HOST||
      !isApprovedPhase4StagingHost(request,env)||!validEpoch(expectedEpoch)||
      typeof lookupAccount!=='function'||typeof clock!=='function')return null;
    const bound=bindStagingDatabaseForRequest(env,request);
    requireStaging(bound);
    if(!bound.AUTH_DB?.prepare)return null;
    const authorization=request.headers.get('authorization')||'';
    const match=/^Bearer ([A-Za-z0-9_.-]+)$/.exec(authorization);
    if(!match||match[1].length>8192||match[1].split('.').length!==3)return null;
    // Verify and decode exactly the same immutable token string, not a second
    // read from mutable request headers or a client-supplied claims object.
    const snapshot=new Request(request.url,{headers:{authorization}});
    const identity=await verifiedGoogleIdentity(snapshot);
    if(!identity||identity.emailVerified!==true||identity.uid.startsWith('student_'))return null;
    const claims=decodeSegment(match[1].split('.')[1]);
    const start=clock();
    if(claims.sub!==identity.uid||Object.hasOwn(claims.firebase,'tenant')||!fresh(claims,start))return null;
    const account=await lookupAccount(identity.uid);
    const checked=clock();
    if(!fresh(claims,checked)||checked<start||!account||
      account.projectId!==PROJECT_ID||account.uid!==identity.uid||
      account.disabled!==false||!positiveInt(account.validSince)||
      !positiveInt(account.checkedAt)||account.checkedAt<start||account.checkedAt>checked||
      checked-account.checkedAt>MAX_LOOKUP_AGE||account.validSince>checked||
      // Conservatively deny same-second equality as well as older auth.
      claims.auth_time<=account.validSince)return null;
    const result=await inspectPreviewOwnerAuthorityShadow(snapshot,env,expectedEpoch);
    const end=clock();
    if(!result||result.authorityGranted!==false||result.authorityEpoch!==expectedEpoch||
      !fresh(claims,end)||end<checked||end-account.checkedAt>MAX_LOOKUP_AGE)return null;
    return Object.freeze({freshAuth:true,revocationCheck:'mock-verified',authorityEpoch:expectedEpoch,authorityGranted:false});
  }catch{return null;}
}
