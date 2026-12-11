import {useRef,useState} from 'react';
import {initializeApp,deleteApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut,type User} from 'firebase/auth';
import stagingConfigBase from '../../firebase-staging-config.json';
import {auth,IS_FIREBASE_STAGING,BOOTSTRAPPED_ADMIN_UID} from '../firebase';
import {isDirectGoogleAdminEnabled} from '../utils/phase8aDirectGoogleAdmin';
import {needsPreviewSafariNow,sameOriginPwaConfig} from '../utils/phase8bIosGoogleAuth';
import {Phase8bSafariGoogleHelp} from './Phase8bSafariGoogleHelp';
const stagingConfig=sameOriginPwaConfig(stagingConfigBase,IS_FIREBASE_STAGING);

export function isOwnerNominationUiEnabled(){
 return import.meta.env.VITE_PHASE8B_OWNER_NOMINATION_UI==='true'&&typeof window!=='undefined'&&isDirectGoogleAdminEnabled(IS_FIREBASE_STAGING,window.location.hostname);
}
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v);
const validCode=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{43}$/.test(v);
const validUid=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)&&v!==BOOTSTRAPPED_ADMIN_UID&&!v.startsWith('student_');
const positiveTime=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const validEmail=(v:string)=>v.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());
const field='rounded border border-[#CFD8CE] px-3 py-2 text-sm w-full';
const btn='rounded border border-[#1F4D36] px-3 py-2 text-sm font-semibold disabled:opacity-50';
type Receipt={nominationId:string;code:string};
type Status={nominationId:string;state:'pending'|'accepted'|'cancelled';candidateUid:string|null;acceptedAt:number|null;expiresAt:number;expired:boolean};
type Body={action:'create';email:string}|{action:'status'|'cancel';nominationId:string}|{action:'accept';nominationId:string;code:string};
class NominationError extends Error{}
const invalid=()=>new NominationError('Phản hồi không hợp lệ. Chưa xác nhận kết quả.');
const message=(e:unknown)=>e instanceof NominationError?e.message:'Không thể xác minh Google hoặc kết nối. Kiểm tra lại trạng thái trước khi thử lại.';
async function request(user:User,current:()=>User|null,body:Body){
 if(!isOwnerNominationUiEnabled()||current()!==user)throw new NominationError('Phiên Google không còn hợp lệ.');
 const token=await user.getIdToken();
 if(current()!==user)throw new NominationError('Phiên Google đã thay đổi.');
 const r=await fetch('/api/auth/admin/preview-owner-nomination',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',redirect:'error'});
 if(current()!==user)throw new NominationError('Phiên Google đã thay đổi.');
 if(!r.ok)throw new NominationError(r.status===403?'Máy chủ từ chối quyền Google (403).':r.status===409?'Đề cử không khả dụng hoặc đã được xử lý (409).':r.status===404?'Chức năng chưa được kích hoạt (404).':'Không xác nhận được yêu cầu. Kiểm tra lại trạng thái trước khi thử lại.');
 const d=await r.json();
 if(current()!==user||d?.mode!=='preview-owner-nomination'||d.authorityGranted!==false)throw invalid();
 return d;
}
export function Phase8bOwnerNominationPanel({user}:{user:User}){
 const [email,setEmail]=useState('');
 const [nominationId,setNominationId]=useState('');
 const [receipt,setReceipt]=useState<Receipt|null>(null);
 const [status,setStatus]=useState<Status|null>(null);
 const [notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false);
 const pending=useRef(false);
 const allowed=()=>isOwnerNominationUiEnabled()&&auth.currentUser===user&&user.uid===BOOTSTRAPPED_ADMIN_UID;
 const run=async(fn:()=>Promise<void>)=>{
  if(pending.current||!allowed())return;
  pending.current=true;setBusy(true);setNotice('');
  try{await fn();}catch(e){setStatus(null);setNotice(message(e));}
  finally{pending.current=false;setBusy(false);}
 };
 const call=(body:Body)=>request(user,()=>auth.currentUser,body);
 if(!allowed())return null;
 return <section className="my-4 rounded-lg border bg-white p-4 space-y-3">
  <h3 className="font-bold">PR57 – Đề cử người tiếp nhận Owner (Preview)</h3>
  <p className="text-xs">Chỉ đề cử tài khoản thử nghiệm đã đồng ý. Chưa chuyển giao quyền, chưa cấp quyền quản trị mới. Owner hiện tại giữ nguyên quyền.</p>
  <label className="block text-sm">Gmail người tiếp nhận
   <input className={field} type="email" value={email} disabled={busy||!!receipt} onChange={e=>{setEmail(e.target.value);setStatus(null);}} autoComplete="off"/>
  </label>
  <button type="button" className={btn} disabled={busy||!!receipt||!validEmail(email)} onClick={()=>void run(async()=>{
   if(!window.confirm('Tạo đề cử Owner có hiệu lực 30 phút? Chỉ ghi nhận sự đồng ý, không chuyển quyền.'))return;
   setStatus(null);
   const d=await call({action:'create',email:email.trim()});
   if(!validId(d.nominationId)||!validCode(d.code)||d.state!=='pending'||d.ttlSeconds!==1800)throw invalid();
   setNominationId(d.nominationId);setReceipt({nominationId:d.nominationId,code:d.code});setNotice('Đã tạo đề cử. Gửi riêng ID và mã cho đúng người tiếp nhận.');
  })}>Tạo đề cử Owner</button>
  {receipt&&<div className="rounded border p-3 break-all text-sm">
   <p>ID: {receipt.nominationId}</p><p>Mã bí mật: {receipt.code}</p>
   <p className="text-xs">Mã chỉ hiển thị một lần. Lưu riêng, không gửi vào chat hoặc ảnh chụp.</p>
   <button type="button" className={btn} onClick={()=>setReceipt(null)}>Đã lưu — ẩn mã</button>
  </div>}
  <p className="text-xs">Nếu mất phản hồi tạo đề cử và chưa có ID, không tự tạo lại liên tục; chờ đề cử hết hạn 30 phút.</p>
  <label className="block text-sm">ID đề cử
   <input className={field} value={nominationId} disabled={busy||!!receipt} onChange={e=>{setNominationId(e.target.value.trim());setStatus(null);}} autoComplete="off"/>
  </label>
  <button type="button" className={btn} disabled={busy||!!receipt||!validId(nominationId)} onClick={()=>void run(async()=>{
   setStatus(null);
   const d=await call({action:'status',nominationId});
   if(d.nominationId!==nominationId||!['pending','accepted','cancelled'].includes(d.state)||typeof d.expired!=='boolean'||!positiveTime(d.expiresAt)||!(d.candidateUid===null||validUid(d.candidateUid))||!(d.acceptedAt===null||positiveTime(d.acceptedAt))||(d.candidateUid===null)!==(d.acceptedAt===null)||(d.state==='accepted'&&d.candidateUid===null)||(d.state==='pending'&&d.candidateUid!==null))throw invalid();
   setStatus(d);setNotice('Đã đọc trạng thái từ D1.');
  })}>Đọc trạng thái đề cử</button>
  {status&&<div className="rounded border p-3 text-sm break-all">
   <p>Trạng thái: {status.state}{status.expired?' (hết hạn)':''}</p>
   <p>UID đã xác minh: {status.candidateUid??'Chưa có'}</p>
   <p>Hạn: {new Date(status.expiresAt*1000).toLocaleString()}</p>
   <p>Đồng ý lúc: {status.acceptedAt===null?'Chưa có':new Date(status.acceptedAt*1000).toLocaleString()}</p>
   <p className="font-semibold">Chưa cấp quyền Owner mới.</p>
   {['pending','accepted'].includes(status.state)&&<button type="button" className={btn} disabled={busy} onClick={()=>void run(async()=>{
    if(!window.confirm('Hủy đề cử này? Không thay đổi quyền quản trị.'))return;
    setStatus(null);
    const d=await call({action:'cancel',nominationId});
    if(d.nominationId!==nominationId||d.state!=='cancelled')throw invalid();
    setNotice('Đã hủy đề cử. Đọc lại trạng thái để xác nhận.');
   })}>Hủy đề cử</button>}
  </div>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
 </section>;
}
function CandidateNomination({disabled,onBusyChange}:{disabled:boolean;onBusyChange:(v:boolean)=>void}){
 const [nominationId,setNominationId]=useState('');
 const [code,setCode]=useState('');
 const [consent,setConsent]=useState(false);
 const [busy,setBusy]=useState(false);
 const [notice,setNotice]=useState('');
 const pending=useRef(false);
 const run=async()=>{
  if(disabled||pending.current||!isOwnerNominationUiEnabled()||needsPreviewSafariNow(IS_FIREBASE_STAGING)||!consent||!validId(nominationId)||!validCode(code))return;
  pending.current=true;onBusyChange(true);setBusy(true);setNotice('');
  let app:ReturnType<typeof initializeApp>|null=null;
  let candidateAuth:ReturnType<typeof initializeAuth>|null=null;
  try{
   app=initializeApp(stagingConfig,'preview-owner-nominee-'+crypto.randomUUID());
   candidateAuth=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
   const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
   const {user}=await signInWithPopup(candidateAuth,provider);
   const d=await request(user,()=>candidateAuth?.currentUser??null,{action:'accept',nominationId,code});
   if(d.nominationId!==nominationId||d.state!=='accepted')throw invalid();
   setNotice('Đã xác minh Google và ghi nhận đồng ý tiếp nhận. Chưa được cấp quyền Owner.');
  }catch(e){setNotice(message(e));}
  finally{
   setCode('');setConsent(false);
   if(candidateAuth)await signOut(candidateAuth).catch(()=>undefined);
   if(app)await deleteApp(app).catch(()=>undefined);
   pending.current=false;setBusy(false);onBusyChange(false);
  }
 };
 if(!isOwnerNominationUiEnabled())return null;
 if(needsPreviewSafariNow(IS_FIREBASE_STAGING))return <Phase8bSafariGoogleHelp purpose="nomination"/>;
 return <section className="space-y-3">
  <p className="text-xs">Xác minh bằng phiên Google riêng. Chỉ ghi nhận đồng ý, không cấp quyền Admin hoặc Owner.</p>
  <label className="block text-sm">ID đề cử<input className={field} value={nominationId} disabled={busy||disabled} onChange={e=>{setNominationId(e.target.value.trim());setConsent(false);setNotice('');}} autoComplete="off"/></label>
  <label className="block text-sm">Mã bí mật đề cử<input className={field} type="password" value={code} disabled={busy||disabled} onChange={e=>{setCode(e.target.value.trim());setConsent(false);setNotice('');}} autoComplete="off"/></label>
  <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consent} disabled={busy||disabled} onChange={e=>setConsent(e.target.checked)}/>Tôi đồng ý tiếp nhận đề cử thử nghiệm và hiểu rằng chưa được cấp quyền Owner.</label>
  <button type="button" className={btn} disabled={busy||disabled||!consent||!validId(nominationId)||!validCode(code)} onClick={()=>void run()}>Xác minh Google và đồng ý tiếp nhận</button>
  {notice&&<p role="status" className="text-sm">{notice}</p>}
 </section>;
}
export function Phase8bCandidateNominationDialog({disabled=false}:{disabled?:boolean}){
 const dialogRef=useRef<HTMLDialogElement>(null);
 const triggerRef=useRef<HTMLButtonElement>(null);
 const closeRef=useRef<HTMLButtonElement>(null);
 const busyRef=useRef(false);
 const [open,setOpen]=useState(false);
 const [busy,setBusy]=useState(false);
 const [openError,setOpenError]=useState(false);
 const onBusyChange=(v:boolean)=>{busyRef.current=v;setBusy(v);};
 const openDialog=()=>{
  if(disabled||open||!isOwnerNominationUiEnabled()||!dialogRef.current||dialogRef.current.open)return;
  try{dialogRef.current.showModal();setOpenError(false);setOpen(true);closeRef.current?.focus();}
  catch{setOpenError(true);}
 };
 if(!isOwnerNominationUiEnabled())return null;
 return <div className="mt-3 text-center">
  <button ref={triggerRef} type="button" disabled={disabled||open} aria-haspopup="dialog" aria-controls="preview-owner-nomination-dialog" onClick={openDialog} className="text-xs font-medium text-[#1F4D36] underline underline-offset-2 disabled:opacity-50">Bạn có đề cử tiếp nhận Owner?</button>
  {openError&&<p role="alert" className="text-xs">Không thể mở đề cử. Vui lòng thử trình duyệt đã cập nhật.</p>}
  <dialog ref={dialogRef} id="preview-owner-nomination-dialog" aria-labelledby="preview-owner-nomination-title"
   onCancel={e=>{if(busyRef.current)e.preventDefault();}}
   onClose={()=>{setOpen(false);onBusyChange(false);requestAnimationFrame(()=>triggerRef.current?.focus());}}
   className="m-auto max-h-[85dvh] w-[calc(100%_-_2rem)] max-w-md overflow-y-auto rounded-xl border border-[#CFD8CE] bg-white p-5 text-left text-[#152019] shadow-xl backdrop:bg-black/55">
   <div className="mb-4 flex items-start justify-between gap-3">
    <h2 id="preview-owner-nomination-title" className="font-semibold">Xác nhận tiếp nhận Owner (Preview)</h2>
    <button ref={closeRef} type="button" disabled={busy} onClick={()=>{if(!busyRef.current)dialogRef.current?.close();}} className="rounded px-2 py-1 text-sm underline disabled:opacity-50">Đóng</button>
   </div>
   {open&&<CandidateNomination disabled={disabled} onBusyChange={onBusyChange}/>}
   {busy&&<p role="status" className="mt-3 text-xs">Đang xác minh Google. Hoàn tất hoặc hủy cửa sổ Google trước khi đóng.</p>}
  </dialog>
 </div>;
}
