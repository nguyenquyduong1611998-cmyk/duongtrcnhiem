import {isCanonicalReleaseUiHost} from './releaseUiHost.mjs';
import {isDirectGoogleAdminEnabled} from './phase8aDirectGoogleAdmin';

// Client compatibility mode, NOT a security boundary. No role is granted here.
export function isLegacyFirestorePaused(staging:boolean,host:string,flag:unknown):boolean{
  return (staging&&isCanonicalReleaseUiHost(host))||(isDirectGoogleAdminEnabled(staging,host)&&flag==='true');
}
export function isLegacyFirestorePausedNow(staging:boolean):boolean{
  return isLegacyFirestorePaused(staging,typeof window==='undefined'?'':window.location.hostname,
    import.meta.env.VITE_PHASE8B_PAUSE_LEGACY_FIRESTORE);
}
export const LEGACY_FIRESTORE_PAUSED_MESSAGE='Preview: đồng bộ Firestore cũ đang tạm dừng. Dữ liệu thi DEMO được đọc từ D1.';
export function requireLegacyFirestoreEnabled(paused:boolean):void{
  if(paused)throw new Error(LEGACY_FIRESTORE_PAUSED_MESSAGE);
}
// Caller has already selected an authenticated internal session. A local role,
// Firestore registry or matching token UID alone must never open the D1 shell.
export function hasPausedPreviewAdminSession(
  role:unknown,connected:boolean,expectedUid:string,observedUid:string|null,
  currentUid:string|null,verifiedUid:string|null,sameAuthUser:boolean,
):boolean{
  return role==='admin'&&connected&&!!expectedUid&&sameAuthUser&&
    observedUid===expectedUid&&currentUid===expectedUid&&verifiedUid===expectedUid;
}

// Keep the startup connection check lazy: even constructing/invoking its SDK
// read callback is unnecessary while the exact Preview pause is active.
export async function runLegacyFirestoreConnectionProbe(
  paused:boolean,read:()=>Promise<unknown>,reportOffline:()=>void,
):Promise<void>{
  if(paused)return;
  try{
    await read();
  }catch(error){
    if(error instanceof Error&&error.message.includes('the client is offline'))reportOffline();
  }
}
