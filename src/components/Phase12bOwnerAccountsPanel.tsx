import {isCanonicalReleaseUiHost} from '../utils/releaseUiHost.mjs';
import {useContext,useEffect,useRef,useState} from 'react';
import type {User} from 'firebase/auth';
import {OwnerPanelContext} from '../utils/phase12bOwnerPanelContext';
import {requestOwnerAccounts,decodeOwnerAccounts,decodeOwnerAccountReceipt,validCustomStudentPassword,validCustomStudentLoginName} from '../utils/phase12bOwnerAccountsClient.mjs';
import type {AccountKind,AccountRow,AccountAction,Credential} from '../utils/phase12bOwnerAccountsClient.mjs';
const btn='rounded border px-3 py-2 text-xs font-semibold disabled:opacity-40';
export function Phase12bOwnerAccountsPanel({user}:{user:User}){
 const context=useContext(OwnerPanelContext);
 const release=typeof window!=='undefined'&&isCanonicalReleaseUiHost(window.location.hostname);
 const [kind,setKind]=useState<AccountKind>('demo'),[rows,setRows]=useState<AccountRow[]|null>(null),[truncated,setTruncated]=useState(false);
 const [receipt,setReceipt]=useState<Credential|null>(null),[reveal,setReveal]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [customOpen,setCustomOpen]=useState(false),[customPassword,setCustomPassword]=useState(''),[confirmPassword,setConfirmPassword]=useState('');
 const [loginName,setLoginName]=useState(''),[renameRow,setRenameRow]=useState<AccountRow|null>(null),[resetRow,setResetRow]=useState<AccountRow|null>(null);
 const clearCustom=()=>{setLoginName('');setRenameRow(null);setResetRow(null);setCustomOpen(false);setCustomPassword('');setConfirmPassword('');};
 const lock=useRef<AbortController|null>(null),alive=useRef(false);
 const current=()=>!!context&&context.isCurrent()&&context.auth.currentUser===user&&alive.current;
 const clearReceipt=()=>{setReceipt(null);setReveal(false);};
 useEffect(()=>{
  alive.current=true;setRows(null);clearReceipt();clearCustom();setNotice('');setBusy(false);setTruncated(false);
  const clear=()=>{clearReceipt();clearCustom();};
  const hidden=()=>{if(document.visibilityState==='hidden')clear();};
  window.addEventListener('pagehide',clear);window.addEventListener('offline',clear);document.addEventListener('visibilitychange',hidden);
  return()=>{alive.current=false;lock.current?.abort();lock.current=null;window.removeEventListener('pagehide',clear);window.removeEventListener('offline',clear);document.removeEventListener('visibilitychange',hidden);};
 },[user,context]);
 useEffect(()=>{if(!receipt)return;const t=window.setTimeout(clearReceipt,30000);return()=>window.clearTimeout(t);},[receipt]);
 const run=async(body:AccountAction)=>{
  if(!context||!current()||lock.current||release&&(kind!=='demo'||!['list','create','create-custom','create-named','rename','reset-managed-password','lock','unlock'].includes(body.action)))return;
  if(body.action!=='list'&&rows===null)return;
  const ac=new AbortController();lock.current=ac;setBusy(true);clearReceipt();clearCustom();setRows(null);setTruncated(false);setNotice('');
  const timer=window.setTimeout(()=>ac.abort(),30000);
  const active=()=>current()&&lock.current===ac&&!ac.signal.aborted;
  try{
   const data=await requestOwnerAccounts({kind,body,getToken:()=>user.getIdToken(),isCurrent:active,signal:ac.signal,send:context.send});
   if(!active())return;
   if(body.action==='list'){
    const result=decodeOwnerAccounts(kind,data);setRows(result.rows);setTruncated(result.truncated);setNotice('Đã tải danh sách từ D1.');
   }else{
    const credential=decodeOwnerAccountReceipt(kind,body,data);
    if(credential&&document.visibilityState==='visible')setReceipt(credential);
    setNotice((['create-custom','create-named'].includes(body.action)?'Đã cấp tài khoản '+(data.loginName??data.username)+'. ':body.action==='rename'?'Đã đổi tên đăng nhập thành '+data.loginName+'. ':body.action==='reset-managed-password'?'Đã đặt lại mật khẩu và vô hiệu phiên cũ. ':'')+'Máy chủ đã xác nhận thao tác. Tải lại danh sách trước khi thực hiện thao tác khác.'+(credential&&document.visibilityState!=='visible'?' Mật khẩu không được hiển thị vì trang đang ẩn.':''));
   }
  }catch(e){
   if(current()&&lock.current===ac)setNotice(e instanceof Error&&/^OWNER_LIST_RETRY_(PROOF|DIRECTORY)$/.test(e.message)?'Chưa tải được danh sách. Quyền Owner vẫn được xác minh; hãy tải lại. Mã kiểm tra: '+e.message+'.':e instanceof Error&&e.message==='MANAGED_RESET_UNCONFIRMED'?'Firebase chưa xác nhận đổi mật khẩu. Tài khoản được giữ ở trạng thái khóa; cần đối chiếu Firebase và D1, không tự thử lại.':e instanceof Error&&e.message==='MANAGED_CREATE_PROVIDER_FAILED'?'Firebase chưa xác nhận tạo tài khoản. Kiểm tra quyền cấp tài khoản của service account; không tự gửi lại.':e instanceof Error&&e.message==='ACCOUNT_CONFLICT'?'Tài khoản hoặc quyền đã thay đổi, hoặc thao tác bị bảo vệ. Tải lại danh sách.':'Chưa xác nhận được kết quả. Không tự gửi lại; xác minh và tải danh sách D1 trước khi quyết định thao tác tiếp.');
  }finally{window.clearTimeout(timer);if(lock.current===ac){lock.current=null;if(current())setBusy(false);}}
 };
 const mutate=(a:AccountRow,action:'lock'|'unlock'|'reset-password'|'delete')=>{
  if(!current()||lock.current||!rows?.includes(a)||(release?(!a.managed||!['lock','unlock'].includes(action)):a.managed)||a.version>=2147483647||action==='delete'&&a.hasExamData||action==='reset-password'&&kind==='demo'&&!a.active)return;
  const label={lock:'Khóa (phiên học viên có thể mất hiệu lực)',unlock:'Mở khóa',delete:'Xóa vĩnh viễn tài khoản giả không có dữ liệu thi', 'reset-password':'Cấp mật khẩu mới và vô hiệu thông tin đăng nhập cũ'}[action];
  if(window.confirm(label+' '+(a.loginName??a.username)+'?'))void run({action,username:a.username,expectedVersion:a.version});
 };
 if(!context||context.auth.currentUser!==user||!context.isCurrent())return null;
 return <section className="mt-4 space-y-3 rounded border p-3 text-sm" aria-label="Quản lý tài khoản Owner">
  <h3 className="font-bold">Quản lý tài khoản học viên — Owner</h3>
  <p className="text-xs">{release?'Tạo tài khoản học viên trên Firebase và D1, cấp mật khẩu một lần, khóa hoặc mở khóa tài khoản.':'Chỉ tài khoản giả trên Preview. Tài khoản mật khẩu Firebase quản lý được bảo vệ, không sửa bằng công cụ này. Tài khoản test_unit_ chưa thể đăng nhập.'}</p>
  {!release&&<label className="block">Nhóm tài khoản <select className="rounded border p-2" value={kind} disabled={busy} onChange={e=>{if(lock.current)return;setKind(e.target.value==='unit'?'unit':'demo');setRows(null);setTruncated(false);clearReceipt();setNotice('');}}><option value="demo">DEMO học viên</option><option value="unit">test_unit_ thử nghiệm D1</option></select></label>}
  <div className="flex flex-wrap gap-2">
   <button type="button" className={btn} disabled={busy} onClick={()=>void run({action:'list'})}>Tải danh sách</button>
   <button type="button" className={btn} disabled={busy||rows===null||truncated} onClick={()=>{if(release){clearCustom();setCustomOpen(true);return;}if(window.confirm('Tạo một tài khoản giả '+(kind==='demo'?'DEMO':'test_unit_ chưa thể đăng nhập')+'?'))void run({action:'create'});}}>{release?'Cấp tài khoản học viên':'Tạo tài khoản giả'}</button>
  </div>
  {release&&customOpen&&<div className="space-y-3 rounded border p-3" role="group" aria-label="Cấp tài khoản học viên"><p className="font-semibold">Chọn cách cấp mật khẩu</p><label className="block">Tên đăng nhập tự đặt (không bắt buộc)<input className="block w-full rounded border p-2" autoComplete="off" value={loginName} maxLength={40} onChange={e=>setLoginName(e.target.value.toLowerCase())} placeholder="hocvien01"/></label><button type="button" className={btn} disabled={busy||loginName!==''} onClick={()=>void run({action:'create'})}>Tạo mật khẩu ngẫu nhiên</button><label className="block">Mật khẩu tự đặt (12–128 ký tự, không có khoảng trắng)<input type="password" autoComplete="new-password" className="block w-full rounded border p-2" value={customPassword} onChange={e=>setCustomPassword(e.target.value)} maxLength={128}/></label><label className="block">Nhập lại mật khẩu<input type="password" autoComplete="new-password" className="block w-full rounded border p-2" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} maxLength={128}/></label><div className="flex gap-2"><button type="button" className={btn} disabled={busy||!validCustomStudentPassword(customPassword)||customPassword!==confirmPassword||loginName!==''&&!validCustomStudentLoginName(loginName)} onClick={()=>void run(loginName?{action:'create-named',loginName,password:customPassword}:{action:'create-custom',password:customPassword})}>Cấp tài khoản với mật khẩu này</button><button type="button" className={btn} onClick={clearCustom}>Hủy</button></div></div>}
  {release&&renameRow&&<div className="space-y-2 rounded border p-3"><p className="font-semibold">Đổi tên đăng nhập · {renameRow.loginName??renameRow.username}</p><label className="block">Tên đăng nhập mới<input className="block w-full rounded border p-2" autoComplete="off" maxLength={40} value={loginName} onChange={e=>setLoginName(e.target.value.toLowerCase())}/></label><p className="text-xs">Giữ nguyên lịch sử thi. Tên cũ và phiên đăng nhập cũ không còn hiệu lực sau khi đổi; không đổi khi đang thi.</p><button type="button" className={btn} disabled={busy||!validCustomStudentLoginName(loginName)||loginName===renameRow.loginName} onClick={()=>void run({action:'rename',username:renameRow.username,expectedVersion:renameRow.version,loginName})}>Lưu tên đăng nhập</button>{' '}<button type="button" className={btn} onClick={clearCustom}>Hủy</button></div>}
  {release&&resetRow&&<div className="space-y-2 rounded border p-3" role="group" aria-label="Đặt lại mật khẩu học viên"><p className="font-semibold">Đặt lại mật khẩu · {resetRow.loginName??resetRow.username}</p><label className="block">Mật khẩu mới (12–128 ký tự)<input type="password" autoComplete="new-password" className="block w-full rounded border p-2" maxLength={128} value={customPassword} onChange={e=>setCustomPassword(e.target.value)}/></label><label className="block">Nhập lại mật khẩu mới<input type="password" autoComplete="new-password" className="block w-full rounded border p-2" maxLength={128} value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)}/></label><p className="text-xs">Không đổi khi học viên đang thi. Mật khẩu cũ và phiên cũ sẽ hết hiệu lực; không mất lịch sử.</p><button type="button" className={btn} disabled={busy||!validCustomStudentPassword(customPassword)||customPassword!==confirmPassword} onClick={()=>void run({action:'reset-managed-password',username:resetRow.username,expectedVersion:resetRow.version,password:customPassword})}>Lưu mật khẩu mới</button>{' '}<button type="button" className={btn} onClick={clearCustom}>Hủy</button></div>}
  <p role="status">{busy?'Đang xác minh và gửi yêu cầu…':notice}</p>
  {receipt&&<div className="space-y-2 rounded border p-2">
   <p>Mật khẩu {receipt.kind==='unit'?'tạm (chưa đăng nhập được)':release?'học viên':'DEMO'} · {receipt.username}</p>
   <p className="text-xs">Chỉ hiển thị tối đa 30 giây hoặc tới khi đổi màn hình. Không chụp ảnh, không gửi vào chat. Không thể đọc lại từ danh sách.</p>
   <input aria-label="Mật khẩu được cấp một lần" type={reveal?'text':'password'} autoComplete="off" readOnly value={receipt.password} className="w-full rounded border p-2 font-mono"/>
   <button type="button" className={btn} onClick={()=>setReveal(v=>!v)}>{reveal?'Ẩn':'Hiện'} mật khẩu</button>{' '}
   <button type="button" className={btn} onClick={clearReceipt}>Xóa khỏi màn hình</button>
  </div>}
  {rows&&<div className="space-y-2"><p>{rows.length} tài khoản{truncated?' · Danh sách giới hạn 50 bản ghi':''}</p>
   {rows.map(a=><article className="rounded border p-2" key={a.username}>
    <p className="break-all font-mono">{a.loginName??a.username}</p>
    <p className="text-xs">{a.passwordResetPending?'Đang khóa · cần đối chiếu mật khẩu':a.active?'Đang mở':'Đang khóa'} · Phiên bản {a.version}{a.managed?' · Firebase quản lý':a.hasExamData?' · Có dữ liệu thi':''}{kind==='unit'&&a.resetRequired?' · Cần đổi mật khẩu':''}</p>
    <div className="mt-2 flex flex-wrap gap-2">
     <button type="button" className={btn} disabled={busy||a.passwordResetPending||(release?!a.managed:a.managed)||a.version>=2147483647} onClick={()=>mutate(a,a.active?'lock':'unlock')}>{a.active?'Khóa':'Mở khóa'}</button>
     {release&&<button type="button" className={btn} disabled={busy||a.passwordResetPending||!a.managed||a.version>=2147483647} onClick={()=>{clearCustom();setRenameRow(a);setLoginName(a.loginName??'');}}>Đổi tên đăng nhập</button>}
     {release&&<button type="button" className={btn} disabled={busy||a.passwordResetPending||!a.managed||a.version>=2147483647} onClick={()=>{clearCustom();setResetRow(a);}}>Đặt lại mật khẩu</button>}
     {!release&&<><button type="button" className={btn} disabled={busy||a.managed||a.version>=2147483647||kind==='demo'&&!a.active} onClick={()=>mutate(a,'reset-password')}>Cấp lại mật khẩu</button>
     <button type="button" className={btn+' text-red-700'} disabled={busy||a.managed||a.hasExamData||a.version>=2147483647} onClick={()=>mutate(a,'delete')}>Xóa tài khoản giả</button></>}
    </div>
   </article>)}
  </div>}
 </section>;
}
