import React from 'react';
import {AnimatePresence,motion} from 'motion/react';
const EASE_SMOOTH=[0.16,1,0.3,1] as const;

// The opted-in shell never retains exiting view trees. One React-owned keyed
// view at a time, including rapid navigation and login/logout.
export function Phase11RootPresence({polished,children}:{polished:boolean,children:React.ReactNode}){
 if(polished)return <>{children}</>;
 return <AnimatePresence mode="wait">{children}</AnimatePresence>;
}
export function Phase11SingleView({polished,viewKey,children}:{polished:boolean,viewKey:string,children:React.ReactNode}){
 if(polished)return <div key={viewKey} className="td3-view">{children}</div>;
 return <AnimatePresence mode="wait"><motion.div key={viewKey}
  initial={{opacity:0,y:10}} animate={{opacity:1,y:0}} exit={{opacity:0,y:-8}}
  transition={{duration:0.2,ease:EASE_SMOOTH}}>{children}</motion.div></AnimatePresence>;
}

// Existing guards still decide whether each node exists. When modern is present,
// older DEMO tools are secondary; opening/closing does not remount their tree.
export function Phase11StudentLayout({polished,modern,legacy}:{polished:boolean,modern:React.ReactNode,legacy:React.ReactNode}){
 if(!polished)return <>{legacy}{modern}</>;
 if(!modern)return <>{legacy}<p className="td3-student-fallback" role="status">Giao diện thi mới chưa khả dụng trong phiên này. Kiểm tra cấu hình đề thi Preview; công cụ thi cũ vẫn được giữ nguyên.</p></>;
 return <div className="td3-student-layout">{modern}{legacy&&<details className="td3-student-legacy"><summary>Công cụ thi DEMO cũ (Phase 6D)</summary><p>Chỉ mở khi cần kiểm tra phiên thi cũ; không phải đề thi mới.</p>{legacy}</details>}</div>;
}
