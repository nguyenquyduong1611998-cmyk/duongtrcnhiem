import React from 'react';
import { ChevronDown, BookOpen, BarChart3, Users, Settings, FileText } from 'lucide-react';

type Kind='bank'|'results'|'roles'|'system'|'exam';
const icons={bank:BookOpen,results:BarChart3,roles:Users,system:Settings,exam:FileText};
export function Phase11AdminWorkspace({enabled,children,onOpenTools,official=false}:{enabled:boolean,children:React.ReactNode,onOpenTools?:()=>void,official?:boolean}){
 if(!enabled)return <>{children}</>;
 const order:Record<Kind,number>={bank:0,exam:0,results:1,roles:2,system:3};
 const rank=(child:React.ReactNode)=>React.isValidElement<{kind?:Kind}>(child)&&child.props.kind?order[child.props.kind]:4;
 const groups=React.Children.toArray(children).sort((a,b)=>rank(a)-rank(b));
 return <section className="td3-admin-workspace" aria-label="Không gian quản trị">
  <div className="td3-admin-heading">
   <div><p className="td3-admin-eyebrow">{official?'TIỂU ĐOÀN 3':'TIỂU ĐOÀN 3 · PREVIEW'}</p><h2>Quản Trị</h2><p>Quản lý câu hỏi, đề thi, kết quả và tài khoản theo từng nhóm.</p></div>
   {onOpenTools&&<button type="button" className="td3-admin-tools" onClick={onOpenTools}><Settings size={18} aria-hidden="true"/>Tài khoản &amp; dữ liệu D1</button>}
  </div>
  <p className="td3-admin-hint">Mở nhóm cần sử dụng. Thu gọn không hủy thao tác đang thực hiện; mở lại để xem trạng thái và kiểm tra trước khi rời mục Quản Trị.</p>
  <div className="td3-admin-groups">{groups}</div>
 </section>;
}
export function Phase11AdminGroup({enabled,kind,title,description,children,initialOpen=false,nested=false}:{enabled:boolean,kind:Kind,title:string,description?:string,children:React.ReactNode,initialOpen?:boolean,nested?:boolean}){
 // Keep the same mounted child tree when details opens/closes. No request or data operation here.
 const Icon=icons[kind];
 const [open,setOpen]=React.useState(initialOpen);
 if(!enabled)return <>{children}</>;
 return <details open={open} onToggle={e=>setOpen(e.currentTarget.open)} className={'td3-admin-group td3-admin-'+kind+(nested?' td3-admin-nested':'')}>
  <summary><span className="td3-admin-icon"><Icon size={20} aria-hidden="true"/></span><span className="td3-admin-label"><strong>{title}</strong>{description&&<small>{description}</small>}</span><ChevronDown className="td3-admin-chevron" size={18} aria-hidden="true"/></summary>
  <div className="td3-admin-content">{children}</div>
 </details>;
}
