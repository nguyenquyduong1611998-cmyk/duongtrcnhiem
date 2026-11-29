// Phase 8A.3: fail closed on the exact protected Preview.
// Local account data and stored session IDs never establish authorization.
import type {UserAccount} from '../types';
import {selectAuthenticatedDemoSession} from './phase8aDemoSession';
export function selectPreviewSession(
  account:UserAccount|null,strictPreview:boolean,staging:boolean,authReady:boolean,
  firebaseUid:string|null,currentAuthUid:string|null,adminUid:string,
  verifiedAdminUid:string|null,
):UserAccount|null{
  const candidate=selectAuthenticatedDemoSession(account,staging,authReady,firebaseUid,currentAuthUid);
  if(!strictPreview)return candidate;
  if(!candidate||!authReady)return null;
  if(candidate.role==='student'){
    if(!/^student_[a-f0-9]{32}$/.test(candidate.id)||
       !/^test_hv_[a-f0-9]{12}$/.test(candidate.username))return null;
    return candidate;
  }
  return candidate.role==='admin'&&candidate.username.trim().toLowerCase()==='admin'&&
    !!adminUid&&firebaseUid===adminUid&&currentAuthUid===adminUid&&
    verifiedAdminUid===adminUid?candidate:null;
}
export function legacyPasswordBlocked(strictPreview:boolean):boolean{
  return strictPreview;
}
