import {useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {auth,BOOTSTRAPPED_ADMIN_UID,IS_FIREBASE_STAGING} from '../firebase';
import {isDirectGoogleAdminEnabled} from '../utils/phase8aDirectGoogleAdmin';

export function isObserverManagementUiEnabled(){
  return import.meta.env.VITE_PHASE8B_GOOGLE_OBSERVER_MANAGEMENT_UI==='true'&&
    typeof window!=='undefined'&&isDirectGoogleAdminEnabled(IS_FIREBASE_STAGING,window.location.hostname);
}
type Observer={uid:string;role:'observer';active:boolean;grantedAt:number};
const validUid=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(x)&&x!==BOOTSTRAPPED_ADMIN_UID&&!x.startsWith('student_');
const validObserver=(x:unknown):x is Observer=>{
  if(!x||typeof x!=='object')return false;
  const r=x as Observer;
  return validUid(r.uid)&&r.role==='observer'&&typeof r.active==='boolean'&&Number.isSafeInteger(r.grantedAt)&&r.grantedAt>0;
};
const btn='rounded border border-[#1F4D36] px-3 py-2 text-sm font-semibold disabled:opacity-50';
async function call(user:User,body:Record<string,string|number>){
  const assertCurrent=()=>{
    if(!isObserverManagementUiEnabled()||auth.currentUser!==user||user.uid!==BOOTSTRAPPED_ADMIN_UID)throw Error('Phiên Owner đã thay đổi.');
  };
  assertCurrent();
  const token=await user.getIdToken();
  assertCurrent();
  const r=await fetch('/api/auth/admin/preview-observers',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),cache:'no-store',redirect:'error'});
  assertCurrent();
  if(!r.ok)throw Error(r.status===403?'Máy chủ từ chối quyền Owner (403).':r.status===409?'Quyền đã thay đổi hoặc đã thu hồi (409). Đọc lại danh sách.':r.status===404?'Chức năng chưa được kích hoạt (404).':'Chưa xác nhận được kết quả. Đọc lại danh sách trước khi thao tác tiếp.');
  const d=await r.json();
  assertCurrent();
  if(d?.mode!=='preview-google-observer-management')throw Error('Phản hồi không hợp lệ.');
  return d;
}
export function Phase8bObserverManagementPanel({user}:{user:User}){
  const [rows,setRows]=useState<Observer[]>([]);
  const [loaded,setLoaded]=useState(false);
  const [next,setNext]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [selected,setSelected]=useState<Observer|null>(null);
  const [notice,setNotice]=useState('');
  const pending=useRef(false);
  const run=async(fn:()=>Promise<void>)=>{
    if(pending.current||!isObserverManagementUiEnabled()||auth.currentUser!==user||user.uid!==BOOTSTRAPPED_ADMIN_UID)return;
    pending.current=true;setBusy(true);setNotice('');
    try{await fn();}
    catch(e){
      setRows([]);setLoaded(false);setNext(null);setSelected(null);
      setNotice(e instanceof Error&&['Phiên Owner','Máy chủ','Quyền đã','Chức năng','Chưa xác nhận','Phản hồi'].some(p=>e.message.startsWith(p))?e.message:'Không xác nhận được kết quả. Đọc lại danh sách trước khi thao tác tiếp.');
    }finally{pending.current=false;setBusy(false);}
  };
  const read=async(afterUid:string)=>{
    setSelected(null);setRows([]);setLoaded(false);setNext(null);
    const d=await call(user,{action:'list',afterUid});
    if(!Array.isArray(d.observers)||d.observers.length>25||!d.observers.every(validObserver)||
      !(d.nextAfterUid===null||(validUid(d.nextAfterUid)&&d.observers.length===25&&d.nextAfterUid===d.observers[24].uid))||
      !d.observers.every((x:Observer,i:number)=>x.uid>(i===0?afterUid:d.observers[i-1].uid)))throw Error('Phản hồi không hợp lệ.');
    setRows(d.observers);setNext(d.nextAfterUid);setLoaded(true);
  };
  if(!isObserverManagementUiEnabled()||user.uid!==BOOTSTRAPPED_ADMIN_UID)return null;
  return <section className="my-4 rounded-lg border bg-white p-4 space-y-3">
    <h3 className="font-bold">PR54 – Quản lý Google Observer (Preview)</h3>
    <p className="text-xs">Chỉ Owner được xem danh sách và thu hồi quyền Observer. Không xóa tài khoản Google, lời mời hay lịch sử cấp quyền. Chưa hỗ trợ cấp lại quyền.</p>
    <p className="text-xs">Danh sách dùng UID đã xác minh và thời điểm cấp quyền; đối chiếu UID với lời mời đã duyệt ở PR52. Không lưu Gmail dạng rõ trong D1.</p>
    <button type="button" className={btn} disabled={busy} onClick={()=>void run(()=>read(''))}>Đọc danh sách Observer</button>
    {loaded&&rows.length===0&&<p className="text-sm">Không có Observer trong trang này.</p>}
    {rows.map(row=><div key={row.uid} className="rounded border p-3 text-sm break-all space-y-2">
      <p>UID: {row.uid}</p>
      <p>Vai trò: Observer</p>
      <p>Trạng thái: {row.active?'Đang có quyền':'Đã vô hiệu hóa'}</p>
      <p>Cấp quyền: {new Date(row.grantedAt*1000).toLocaleString()}</p>
      {row.active&&<button type="button" className={btn} disabled={busy||!!selected} onClick={()=>setSelected(row)}>Chọn thu hồi quyền</button>}
    </div>)}
    {next&&<button type="button" className={btn} disabled={busy||!!selected} onClick={()=>void run(()=>read(next))}>Trang tiếp theo</button>}
    {selected&&<div className="rounded border border-red-300 p-3 space-y-2 text-sm break-all">
      <p className="font-semibold">Xác nhận thu hồi Observer</p>
      <p>UID: {selected.uid}</p><p>Cấp quyền: {new Date(selected.grantedAt*1000).toLocaleString()}</p>
      <p>Đối chiếu đúng UID đã được Owner duyệt. Sau khi thu hồi, lần kiểm tra vai trò tiếp theo bị từ chối. Không thể cấp lại qua PR52.</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn+' text-red-700'} disabled={busy} onClick={()=>void run(async()=>{
          if(!window.confirm('Thu hồi quyền Observer của đúng UID đã chọn?'))return;
          const target=selected;
          setSelected(null);setRows([]);setLoaded(false);setNext(null);
          const d=await call(user,{action:'revoke',uid:target.uid,expectedGrantedAt:target.grantedAt});
          if(!validObserver(d)||d.uid!==target.uid||d.active!==false||d.grantedAt!==target.grantedAt)throw Error('Phản hồi không hợp lệ.');
          setNotice('Đã thu hồi Observer. Đọc lại danh sách để xác nhận.');
        })}>Xác nhận thu hồi</button>
        <button type="button" className={btn} disabled={busy} onClick={()=>setSelected(null)}>Hủy thao tác</button>
      </div>
    </div>}
    {notice&&<p role="status" className="text-sm">{notice}</p>}
  </section>;
}
