import {useEffect,useRef,useState} from 'react';
import {initializeApp,deleteApp,type FirebaseApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut,type Auth} from 'firebase/auth';
import stagingConfigBase from '../../firebase-staging-config.json';
import {auth,IS_FIREBASE_STAGING} from '../firebase';
import {isLegacyFirestorePausedNow} from '../utils/phase8bLegacyFirestorePause';
import {needsPreviewSafariNow,sameOriginPwaConfig} from '../utils/phase8bIosGoogleAuth';
import {candidateConsentEnabled,parseCandidatePackage,requestCandidateConsent} from '../utils/phase12bOwnerRolesClient.mjs';
import type {CandidatePackage} from '../utils/phase12bOwnerRolesClient.mjs';
const stagingConfig=sameOriginPwaConfig(stagingConfigBase,IS_FIREBASE_STAGING);
const config=()=>({host:typeof window==='undefined'?'':window.location.hostname,staging:IS_FIREBASE_STAGING,paused:isLegacyFirestorePausedNow(IS_FIREBASE_STAGING),flag:import.meta.env.VITE_PHASE12B_OWNER_WORKSPACE_UI,rolesFlag:import.meta.env.VITE_PHASE12B_OWNER_ROLES_UI});
const enabled=()=>{const c=config();return candidateConsentEnabled(c.host,c.staging,c.paused,c.flag,c.rolesFlag);};
export function Phase12bCandidateConsentPanel({disabled}:{disabled:boolean}){
 const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[consent,setConsent]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [prepared,setPrepared]=useState<{consent:string,expiresAt:number}|null>(null);
 const alive=useRef(false),lock=useRef<AbortController|null>(null),dialog=useRef<HTMLDialogElement>(null);
 const clear=()=>{setRaw('');setConsent(false);setPrepared(null);};
 useEffect(()=>{alive.current=true;const stop=()=>{lock.current?.abort();clear();};
  window.addEventListener('offline',stop);window.addEventListener('pagehide',stop);
  const hide=()=>{if(document.visibilityState==='hidden')setPrepared(null);};document.addEventListener('visibilitychange',hide);
  return()=>{alive.current=false;lock.current?.abort();window.removeEventListener('offline',stop);window.removeEventListener('pagehide',stop);document.removeEventListener('visibilitychange',hide);};
 },[]);
 useEffect(()=>{if(!prepared)return;const timer=window.setTimeout(()=>setPrepared(null),Math.max(0,prepared.expiresAt*1000-Date.now()));return()=>window.clearTimeout(timer);},[prepared]);
 let p:CandidatePackage|null=null;try{p=parseCandidatePackage(raw);}catch{}
 const run=async(prepare:boolean)=>{
  if(disabled||!enabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING)||navigator.onLine===false||lock.current||!consent||!p||prepare&&p.kind!=='invite')return;
  const packageData=p,original=auth.currentUser,ac=new AbortController();lock.current=ac;setBusy(true);setPrepared(null);setNotice('');setConsent(false);
  let app:FirebaseApp|null=null,secondary:Auth|null=null,timer:number|undefined;
  try{
   app=initializeApp(stagingConfig,'preview-locked-candidate-'+crypto.randomUUID());
   secondary=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
   const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
   const {user}=await signInWithPopup(secondary,provider);
   const current=()=>alive.current&&enabled()&&lock.current===ac&&!ac.signal.aborted&&auth.currentUser===original&&secondary?.currentUser===user&&navigator.onLine!==false;
   timer=window.setTimeout(()=>ac.abort(),20000);
   const d=await requestCandidateConsent({...config(),package:packageData,prepare,getToken:()=>user.getIdToken(),isCurrent:current,signal:ac.signal});
   if(!current())throw Error('SESSION_CHANGED');
   if(prepare&&d.consent&&d.expiresAt&&document.visibilityState==='visible')setPrepared({consent:d.consent,expiresAt:d.expiresAt});
   setNotice(prepare?'Đã tạo mã đồng ý có chữ ký. Gửi riêng cho Owner trước khi hết hạn.':'Đã ghi nhận đồng ý. Chưa được cấp quyền. Với Observer, cần tạo mã đồng ý riêng để Owner xác nhận.');
  }catch{if(alive.current)setNotice('Không xác nhận được thao tác. Kiểm tra đúng tài khoản Google, gói lời mời và trạng thái với Owner; không tự gửi lại.');}
  finally{if(timer!==undefined)window.clearTimeout(timer);if(secondary)await signOut(secondary).catch(()=>undefined);if(app)await deleteApp(app).catch(()=>undefined);lock.current=null;if(alive.current){setBusy(false);setRaw('');setConsent(false);}}
 };
 if(!enabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING))return null;
 return <section className="space-y-2">
  <button type="button" aria-haspopup="dialog" disabled={disabled||busy} className="w-full rounded border p-2" onClick={()=>{clear();setNotice('');setOpen(true);dialog.current?.showModal();}}>Nhận lời mời / đề cử nhiệm kỳ mới</button>
  <dialog ref={dialog} className="m-auto max-h-[90dvh] w-[calc(100%_-_1rem)] max-w-lg overflow-y-auto rounded border bg-white p-4 text-[#152019] space-y-3" aria-label="Chấp thuận ứng viên" onCancel={e=>{if(lock.current)e.preventDefault();}} onClose={()=>{setOpen(false);clear();setNotice('');}}>
   {open&&<><h3 className="font-bold">Chấp thuận lời mời hoặc đề cử</h3>
    <p className="text-xs">Không đăng nhập với quyền Owner, không tự cấp Observer. Dán gói nhận riêng từ Owner; dùng đúng Google được mời.</p>
    <label className="block text-sm">Gói bí mật<input type="password" autoComplete="off" maxLength={1024} className="w-full rounded border p-2" value={raw} disabled={busy} onChange={e=>{setRaw(e.target.value);setConsent(false);setPrepared(null);}}/></label>
    <label className="block text-sm"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/> Tôi tự nguyện đồng ý với lời mời / đề cử này.</label>
    <button type="button" disabled={disabled||busy||!p||!consent} className="rounded border p-2 disabled:opacity-40" onClick={()=>void run(false)}>Xác minh Google và đồng ý</button>
    {p?.kind==='invite'&&<button type="button" disabled={disabled||busy||!consent} className="rounded border p-2 disabled:opacity-40" onClick={()=>void run(true)}>Tạo mã đồng ý cho Owner (sau khi đã chấp thuận)</button>}
    {prepared&&<div className="space-y-2"><p>Mã đồng ý có chữ ký, hết hạn trong tối đa 90 giây. Không phải token đăng nhập.</p><textarea readOnly rows={4} className="w-full rounded border p-2 font-mono" value={prepared.consent}/><button type="button" onClick={()=>setPrepared(null)}>Ẩn mã</button></div>}
    <p role="status">{busy?'Đang xác minh…':notice}</p><button type="button" disabled={busy} onClick={()=>{if(!lock.current)dialog.current?.close();}}>Đóng</button>
   </>}
  </dialog>
 </section>;
}
