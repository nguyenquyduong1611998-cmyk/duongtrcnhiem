import {isCanonicalReleaseUiHost,releaseUiBuildFlag} from './releaseUiHost.mjs';
// Phase 6F: pinned Preview or explicitly enabled canonical release only.
// No application data or Firebase tokens are persisted by registration.
// Other Pages hosts, localhost and HTTP are OFF.
import {IS_FIREBASE_STAGING} from '../firebase';
import {isPhase5DemoPreviewHostname} from './phase5DemoTopics';

export function isPhase6fPreviewPwaEnabled(
  hostname:string,protocol:string,flag:unknown,
  staging=IS_FIREBASE_STAGING,release=releaseUiBuildFlag(),
):boolean{
  return staging&&flag==='true'&&protocol==='https:'&&
    (isPhase5DemoPreviewHostname(hostname)||isCanonicalReleaseUiHost(hostname,release));
}

export function pwaManifestPath(hostname:string,release=releaseUiBuildFlag()):string{
 return isCanonicalReleaseUiHost(hostname,release)?'/phase6f-release.webmanifest':'/phase6f-preview.webmanifest';
}
export async function registerPhase6fPreviewPwa(flag:unknown):Promise<boolean>{
  if(typeof window==='undefined'||typeof document==='undefined'||
     typeof navigator==='undefined'||!isPhase6fPreviewPwaEnabled(
       window.location.hostname,window.location.protocol,flag,
     )||!('serviceWorker' in navigator))
    return false;
  try{
    // Linking the manifest at runtime means production builds do not advertise
    // installability unless BOTH Preview hostname and UI flag match.
    if(!document.querySelector('link[data-phase6f-preview-manifest]')){
      const link=document.createElement('link');
      link.rel='manifest';
      // Cloudflare Access requires the same-origin manifest request to include cookies.
      link.crossOrigin='use-credentials';
      link.href=pwaManifestPath(window.location.hostname);
      link.setAttribute('data-phase6f-preview-manifest','');
      document.head.appendChild(link);
    }
    await navigator.serviceWorker.register('/phase6f-preview-sw.js',{
      scope:'/',
    });
    return true;
  }catch{
    // Registration failure never breaks authenticated exams or browser UI.
    // No cache/offline fallback for any submitted grades or POST requests.
    return false;
  }
}
