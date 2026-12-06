import React from 'react';
import {Moon,Sun} from 'lucide-react';
type Theme='light'|'dark';
const KEY='td3:phase11:theme:v1';
// Only a validated visual preference is stored. Storage failures never block UI.
export function usePhase11Theme(enabled:boolean){
 const [theme,setTheme]=React.useState<Theme>(()=>{
  if(!enabled)return 'light';
  try{return window.localStorage.getItem(KEY)==='dark'?'dark':'light';}catch{return 'light';}
 });
 const toggleTheme=()=>{
  if(!enabled)return;
  const next=theme==='dark'?'light':'dark';
  setTheme(next);
  try{window.localStorage.setItem(KEY,next);}catch{/* preference remains in memory */}
 };
 return {theme:enabled?theme:'light' as Theme,toggleTheme};
}
export function Phase11ThemeToggle({theme,onToggle}:{theme:Theme,onToggle:()=>void}){
 return <div className="td3-theme-bar"><button type="button" className="td3-theme-toggle" aria-pressed={theme==='dark'} onClick={onToggle}>
  {theme==='dark'?<Sun size={18} aria-hidden="true"/>:<Moon size={18} aria-hidden="true"/>}
  <span>Chế độ tối</span><span aria-hidden="true" className="td3-theme-state">{theme==='dark'?'Bật':'Tắt'}</span>
 </button></div>;
}
