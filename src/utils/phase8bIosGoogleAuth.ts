// UI compatibility guard only; never a source of authorization.
import {isDirectGoogleAdminEnabled} from './phase8aDirectGoogleAdmin';
export const PREVIEW_SAFARI_URL='https://feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev/';
export const IOS_GOOGLE_AUTH_MESSAGE='Google Auth trong ứng dụng iPhone/iPad có thể mất phiên xác thực. Hãy mở Safari thông thường và truy cập địa chỉ Preview để xác minh Google.';
type Environment={staging:boolean;hostname:string;userAgent:string;platform:string;maxTouchPoints:number;standalone:boolean;standaloneDisplay:boolean};
export function needsPreviewSafari(e:Environment):boolean{
  const ios=/iPhone|iPad|iPod/i.test(e.userAgent)||(e.platform==='MacIntel'&&e.maxTouchPoints>1);
  return isDirectGoogleAdminEnabled(e.staging,e.hostname)&&ios&&(e.standalone||e.standaloneDisplay);
}
export function needsPreviewSafariNow(staging:boolean):boolean{
  if(typeof window==='undefined'||typeof navigator==='undefined')return false;
  return needsPreviewSafari({
    staging,hostname:window.location.hostname,userAgent:navigator.userAgent,platform:navigator.platform,
    maxTouchPoints:navigator.maxTouchPoints,standalone:(navigator as Navigator&{standalone?:boolean}).standalone===true,
    standaloneDisplay:typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches,
  });
}
