// Phase 8A.1: local session IDs are hints, never evidence of DEMO authentication.
import type {UserAccount} from '../types';
const DEMO_UID=/^student_[a-f0-9]{32}$/;
const DEMO_NAME=/^test_hv_[a-f0-9]{12}$/;
export function selectAuthenticatedDemoSession(
  account:UserAccount|null, staging:boolean, authReady:boolean,
  firebaseUid:string|null, currentAuthUid:string|null,
):UserAccount|null {
  if(!account||!account.active)return null;
  if(!staging)return account;
  const demo=account.id.toLowerCase().startsWith('student_')||
    account.username.trim().toLowerCase().startsWith('test_hv_');
  if(!demo)return account; // Legacy path deliberately unchanged in 8A.1.
  return authReady&&account.role==='student'&&DEMO_UID.test(account.id)&&
    DEMO_NAME.test(account.username)&&account.id===firebaseUid&&
    account.id===currentAuthUid?account:null;
}
