import {isCanonicalReleaseUiHost,RELEASE_UI_HOST,releaseUiBuildFlag} from './releaseUiHost.mjs';
// UI compatibility guard only; never a source of authorization.
import {isDirectGoogleAdminEnabled} from './phase8aDirectGoogleAdmin';
export const PREVIEW_SAFARI_URL='https://feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev/';
export function safariHandoffUrl(host:string,release=releaseUiBuildFlag()):string{
 return isCanonicalReleaseUiHost(host,release)?'https://'+RELEASE_UI_HOST+'/':PREVIEW_SAFARI_URL;
}
export const IOS_GOOGLE_AUTH_MESSAGE='Google Auth trong ứng dụng iPhone/iPad có thể mất phiên xác thực. Hãy mở Safari thông thường và truy cập địa chỉ Preview để xác minh Google.';
type Environment={staging:boolean;hostname:string;userAgent:string;platform:string;maxTouchPoints:number;standalone:boolean;standaloneDisplay:boolean;sameOriginOptIn?:boolean};
const PREVIEW_HOST=new URL(PREVIEW_SAFARI_URL).hostname;
function iosStandalone(e:Environment):boolean{
  const ios=/iPhone|iPad|iPod/i.test(e.userAgent)||(e.platform==='MacIntel'&&e.maxTouchPoints>1);
  return ios&&(e.standalone||e.standaloneDisplay);
}
export function pwaGoogleSameOriginEnabled(e:Environment):boolean{
  return e.staging&&e.sameOriginOptIn===true&&iosStandalone(e)&&e.hostname===PREVIEW_HOST;
}
export function needsPreviewSafari(e:Environment):boolean{
  return isDirectGoogleAdminEnabled(e.staging,e.hostname)&&iosStandalone(e)&&!pwaGoogleSameOriginEnabled(e);
}
function environmentNow(staging:boolean):Environment|null{
  if(typeof window==='undefined'||typeof navigator==='undefined')return null;
  return {
    staging,hostname:window.location.hostname,userAgent:navigator.userAgent,platform:navigator.platform,
    maxTouchPoints:navigator.maxTouchPoints,standalone:(navigator as Navigator&{standalone?:boolean}).standalone===true,
    standaloneDisplay:typeof window.matchMedia==='function'&&window.matchMedia('(display-mode: standalone)').matches,
    sameOriginOptIn:import.meta.env.VITE_PWA_GOOGLE_SAME_ORIGIN==='true',
  };
}
export function needsPreviewSafariNow(staging:boolean):boolean{
  const e=environmentNow(staging);return e!==null&&needsPreviewSafari(e);
}
export function sameOriginPwaConfig<T extends {authDomain:string}>(config:T,staging:boolean):T{
  const e=environmentNow(staging);
  return e&&pwaGoogleSameOriginEnabled(e)?{...config,authDomain:e.hostname}:config;
}
