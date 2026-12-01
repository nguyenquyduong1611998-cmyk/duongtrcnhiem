import {useRef,useState} from 'react';
import {initializeApp,deleteApp} from 'firebase/app';
import {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut,type User} from 'firebase/auth';
import stagingConfig from '../../firebase-staging-config.json';
import {auth,IS_FIREBASE_STAGING,BOOTSTRAPPED_ADMIN_UID} from '../firebase';
import {isDirectGoogleAdminEnabled} from '../utils/phase8aDirectGoogleAdmin';

export function isGoogleInviteUiEnabled(){
  return import.meta.env.VITE_PHASE8B_GOOGLE_ADMIN_INVITE_UI==='true'&&
    typeof window!=='undefined'&&isDirectGoogleAdminEnabled(IS_FIREBASE_STAGING,window.location.hostname);
}
const validId=(x:string)=>/^[a-f0-9]{32}$/.test(x);
const validCode=(x:string)=>/^[A-Za-z0-9_-]{43}$/.test(x);
const base='rounded border border-[#CFD8CE] px-3 py-2 text-sm w-full';
const btn='rounded border border-[#1F4D36] px-3 py-2 text-sm font-semibold disabled:opacity-50';
type Receipt={inviteId:string;code:string};
type InviteStatus={inviteId:string;state:string;candidateUid:string|null;expiresAt:number;expired:boolean};
async function request(user:User,current:()=>User|null,path:'preview-invite'|'preview-role',body:Record<string,string>){
  if(!isGoogleInviteUiEnabled()||current()!==user)throw Error('Phiên Google không còn hợp lệ.');
  const token=await user.getIdToken();
  if(current()!==user)throw Error('Phiên Google đã thay đổi.');
  const r=await fetch('/api/auth/admin/'+path,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',redirect:'error'});
  if(current()!==user)throw Error('Phiên Google đã thay đổi.');
  if(!r.ok)throw Error(r.status===403?'Máy chủ từ chối quyền Google (403).':r.status===409?'Lời mời không còn hợp lệ hoặc đã được xử lý (409).':r.status===404?'Chức năng chưa được kích hoạt (404).':'Không xác nhận được yêu cầu. Kiểm tra lại trạng thái trước khi thử lại.');
  const d=await r.json();
  if(d?.mode!==(path==='preview-role'?'preview-google-role-discovery':'preview-google-observer-invite'))throw Error('Phản hồi không hợp lệ.');
  return d;
}
const message=(e:unknown)=>e instanceof Error&&['Phiên Google','Máy chủ','Lời mời','Chức năng','Không xác nhận','Phản hồi'].some(p=>e.message.startsWith(p))?e.message:'Không thể xác minh Google hoặc kết nối. Kiểm tra lại trước khi thử lại.';

export function Phase8bOwnerInvitePanel({user}:{user:User}){
  const [email,setEmail]=useState('');
  const [inviteId,setInviteId]=useState('');
  const [receipt,setReceipt]=useState<Receipt|null>(null);
  const [status,setStatus]=useState<InviteStatus|null>(null);
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const run=async(fn:()=>Promise<void>)=>{
    if(pending.current||auth.currentUser!==user||user.uid!==BOOTSTRAPPED_ADMIN_UID)return;
    pending.current=true;setBusy(true);setNotice('');
    try{await fn();}catch(e){setNotice(message(e));}
    finally{pending.current=false;setBusy(false);}
  };
  const call=(body:Record<string,string>)=>request(user,()=>auth.currentUser,'preview-invite',body);
  if(!isGoogleInviteUiEnabled()||user.uid!==BOOTSTRAPPED_ADMIN_UID)return null;
  return <section className="my-4 rounded-lg border bg-white p-4 space-y-3">
    <h3 className="font-bold">PR52 – Mời Google Observer (Preview)</h3>
    <p className="text-xs">Chỉ tài khoản thử nghiệm được đồng ý. Observer chỉ được tra cứu vai trò của mình, chưa có quyền Admin hay xem điểm học viên.</p>
    <label className="block text-sm">Gmail được mời / xác nhận khi duyệt
      <input className={base} type="email" value={email} disabled={busy||!!receipt} onChange={e=>{setEmail(e.target.value);setStatus(null);}} autoComplete="off"/>
    </label>
    <button type="button" className={btn} disabled={busy||!!receipt||!email.trim()} onClick={()=>void run(async()=>{
      if(!window.confirm('Tạo lời mời Observer 30 phút cho Gmail đã nhập?'))return;
      setStatus(null);
      const d=await call({action:'create',email});
      if(!validId(d.inviteId)||!validCode(d.code)||d.state!=='pending')throw Error('Phản hồi không hợp lệ.');
      setInviteId(d.inviteId);setReceipt({inviteId:d.inviteId,code:d.code});setNotice('Đã tạo lời mời. Gửi riêng mã cho đúng người được mời.');
    })}>Tạo lời mời</button>
    {receipt&&<div className="rounded border p-3 break-all text-sm">
      <p>ID: {receipt.inviteId}</p><p>Mã bí mật: {receipt.code}</p>
      <p className="text-xs">Lưu riêng ID và mã, không chụp ảnh hoặc gửi vào chat. Mã chỉ hiển thị một lần.</p>
      <button type="button" className={btn} onClick={()=>setReceipt(null)}>Đã lưu — ẩn mã</button>
    </div>}
    <label className="block text-sm">ID lời mời
      <input className={base} value={inviteId} disabled={busy||!!receipt} onChange={e=>{setInviteId(e.target.value.trim());setStatus(null);}} autoComplete="off"/>
    </label>
    <button type="button" className={btn} disabled={busy||!!receipt||!validId(inviteId)} onClick={()=>void run(async()=>{
      setStatus(null);
      const d=await call({action:'status',inviteId});
      if(d.inviteId!==inviteId||!['pending','accepted','approved','cancelled'].includes(d.state)||typeof d.expired!=='boolean'||!Number.isSafeInteger(d.expiresAt)||!(d.candidateUid===null||typeof d.candidateUid==='string'))throw Error('Phản hồi không hợp lệ.');
      setStatus(d);setNotice('Đã đọc trạng thái từ D1.');
    })}>Đọc trạng thái</button>
    {status&&<div className="text-sm break-all">
      <p>Trạng thái: {status.state}{status.expired?' (hết hạn)':''}</p>
      <p>UID đã xác minh: {status.candidateUid??'Chưa có'}</p>
      <p>Hạn: {new Date(status.expiresAt*1000).toLocaleString()}</p>
      <div className="flex gap-2 flex-wrap mt-2">
        {status.state==='accepted'&&!status.expired&&status.candidateUid&&<button type="button" className={btn} disabled={busy||!email.trim()} onClick={()=>void run(async()=>{
          if(!window.confirm('Xác nhận cấp Observer cho đúng Gmail đã nhập và UID đã xác minh?'))return;
          const d=await call({action:'approve',inviteId,candidateUid:status.candidateUid!,email});
          if(d.state!=='approved'||d.role!=='observer'||d.inviteId!==inviteId)throw Error('Phản hồi không hợp lệ.');
          setStatus(null);setNotice('Đã cấp Observer. Đọc lại trạng thái để xác nhận.');
        })}>Xác nhận cấp Observer</button>}
        {['pending','accepted'].includes(status.state)&&<button type="button" className={btn} disabled={busy} onClick={()=>void run(async()=>{
          if(!window.confirm('Hủy lời mời chưa duyệt?'))return;
          const d=await call({action:'cancel',inviteId});
          if(d.state!=='cancelled'||d.inviteId!==inviteId)throw Error('Phản hồi không hợp lệ.');
          setStatus(null);setNotice('Đã hủy lời mời.');
        })}>Hủy lời mời</button>}
      </div>
    </div>}
    {notice&&<p role="status" className="text-sm">{notice}</p>}
  </section>;
}

export function Phase8bCandidateInvitePanel({disabled=false}:{disabled?:boolean}){
  const [inviteId,setInviteId]=useState('');
  const [code,setCode]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef(false);
  const run=async(action:'accept'|'role')=>{
    if(disabled||pending.current||!isGoogleInviteUiEnabled())return;
    pending.current=true;setBusy(true);setNotice('');
    // Dedicated memory-only Firebase Auth instance, never the main app session.
    let app:ReturnType<typeof initializeApp>|null=null;
    let candidateAuth:ReturnType<typeof initializeAuth>|null=null;
    try{
      app=initializeApp(stagingConfig,'preview-observer-'+crypto.randomUUID());
      candidateAuth=initializeAuth(app,{persistence:inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver});
      const provider=new GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
      const {user}=await signInWithPopup(candidateAuth,provider);
      if(action==='accept'){
        const d=await request(user,()=>candidateAuth?.currentUser??null,'preview-invite',{action:'accept',inviteId,code});
        if(d.state!=='accepted'||d.inviteId!==inviteId)throw Error('Phản hồi không hợp lệ.');
        setNotice('Đã xác minh và nhận lời mời. Chờ Owner duyệt. Chưa có quyền Admin.');
      }else{
        const d=await request(user,()=>candidateAuth?.currentUser??null,'preview-role',{});
        if(!['owner','observer'].includes(d.role))throw Error('Phản hồi không hợp lệ.');
        setNotice('Máy chủ xác nhận vai trò: '+d.role+'. Observer không có quyền Admin.');
      }
    }catch(e){setNotice(message(e));}
    finally{
      setCode('');
      if(candidateAuth)await signOut(candidateAuth).catch(()=>undefined);
      if(app)await deleteApp(app).catch(()=>undefined);
      pending.current=false;setBusy(false);
    }
  };
  if(!isGoogleInviteUiEnabled())return null;
  return <section className="mt-4 border-t pt-4 space-y-2">
    <h3 className="text-sm font-bold">Lời mời Google Observer (Preview)</h3>
    <p className="text-xs">Xác minh Gmail bằng phiên riêng, không vào giao diện Admin.</p>
    <input aria-label="ID lời mời" placeholder="ID lời mời" className={base} value={inviteId} disabled={busy||disabled} onChange={e=>setInviteId(e.target.value.trim())} autoComplete="off"/>
    <input aria-label="Mã lời mời" placeholder="Mã bí mật" type="password" className={base} value={code} disabled={busy||disabled} onChange={e=>setCode(e.target.value.trim())} autoComplete="off"/>
    <button type="button" className={btn} disabled={busy||disabled||!validId(inviteId)||!validCode(code)} onClick={()=>void run('accept')}>Nhận lời mời bằng Google</button>
    <button type="button" className={btn} disabled={busy||disabled} onClick={()=>void run('role')}>Kiểm tra vai trò Google</button>
    {notice&&<p role="status" className="text-sm">{notice}</p>}
  </section>;
}
