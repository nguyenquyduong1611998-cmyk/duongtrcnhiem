// @ts-expect-error Bun runtime test imports aren't in browser TS declarations.
import {test,expect} from 'bun:test';
import {readFileSync} from 'node:fs';
import {needsPreviewSafari,PREVIEW_SAFARI_URL,pwaGoogleSameOriginEnabled,safariHandoffUrl} from '../src/utils/phase8bIosGoogleAuth';
const host='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
const ios={staging:true,hostname:host,userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X)',platform:'iPhone',maxTouchPoints:5,standalone:true,standaloneDisplay:false};
test('only iOS standalone exact staging Preview uses Safari guidance',()=>{
  expect(needsPreviewSafari(ios)).toBe(true);
  expect(needsPreviewSafari({...ios,standalone:false,standaloneDisplay:true})).toBe(true);
  expect(needsPreviewSafari({...ios,userAgent:'Mozilla/5.0 (Macintosh; Intel Mac OS X)',platform:'MacIntel',maxTouchPoints:5})).toBe(true);
  expect(needsPreviewSafari({...ios,userAgent:'Mozilla/5.0 (iPad)',platform:'iPad'})).toBe(true);
  expect(needsPreviewSafari({...ios,standalone:false,standaloneDisplay:false})).toBe(false);
  expect(needsPreviewSafari({...ios,userAgent:'Mozilla/5.0 (Windows NT 10.0)',platform:'Win32',maxTouchPoints:0})).toBe(false);
  expect(needsPreviewSafari({...ios,userAgent:'Mozilla/5.0 (Linux; Android 16)',platform:'Linux',maxTouchPoints:5})).toBe(false);
  expect(needsPreviewSafari({...ios,userAgent:'Mozilla/5.0 (Macintosh)',platform:'MacIntel',maxTouchPoints:0})).toBe(false);
  expect(needsPreviewSafari({...ios,staging:false})).toBe(false);
  for(const hostname of ['',host+'.invalid','duongtrcnhiem-test.pages.dev','other.duongtrcnhiem-test.pages.dev'])expect(needsPreviewSafari({...ios,hostname})).toBe(false);
});
test('fixed HTTPS Preview URL contains no token, invite or redirect parameter',()=>{
  const url=new URL(PREVIEW_SAFARI_URL);
  expect(url.protocol).toBe('https:');expect(url.hostname).toBe(host);
  expect(url.pathname).toBe('/');expect(url.search).toBe('');expect(url.hash).toBe('');
  expect(url.username).toBe('');expect(url.password).toBe('');
});
test('Google popup bypassed on iOS PWA, Safari flow and learner login retained',()=>{
  const firebase=readFileSync('src/firebase.ts','utf8');
  const handler=firebase.slice(firebase.indexOf('export async function signInWithGoogleCloud'));
  expect(handler.indexOf('if(needsPreviewSafariNow(IS_FIREBASE_STAGING))throw')).toBeGreaterThanOrEqual(0);
  expect(handler.indexOf('if(needsPreviewSafariNow(IS_FIREBASE_STAGING))throw')).toBeLessThan(handler.indexOf('await signInWithPopup(auth, googleProvider)'));
  const login=readFileSync('src/components/LoginScreen.tsx','utf8');
  expect(login).toContain('!!strictPreviewLogin&&needsPreviewSafariNow(true)');
  expect(login).toContain('|| useSafariForGoogle) return;');
  expect(login).toContain('<Phase8bSafariGoogleHelp purpose="admin"/>');
  expect(login).toContain('const err = await onLogin(trimmedUser, password)');
  const ui=readFileSync('src/components/Phase8bGoogleInvitePanel.tsx','utf8');
  const candidate=ui.slice(ui.indexOf('function Phase8bCandidateInvitePanel'));
  expect(candidate.indexOf('||needsPreviewSafariNow(IS_FIREBASE_STAGING))return;')).toBeGreaterThanOrEqual(0);
  expect(candidate.indexOf('||needsPreviewSafariNow(IS_FIREBASE_STAGING))return;')).toBeLessThan(candidate.indexOf('initializeApp(stagingConfig'));
  expect(candidate).toContain('if(needsPreviewSafariNow(IS_FIREBASE_STAGING))return <Phase8bSafariGoogleHelp purpose="observer"/>;');
  expect(candidate).toContain('await signInWithPopup(candidateAuth,provider)');
  expect(candidate).toContain('inMemoryPersistence,popupRedirectResolver:browserPopupRedirectResolver');
});
test('Safari handoff only copies fixed public URL and explains separate sessions',()=>{
  const help=readFileSync('src/components/Phase8bSafariGoogleHelp.tsx','utf8');
  expect(help).toContain('navigator.clipboard.writeText(safariUrl)');
  expect(help).toContain('const baseUrl=safariHandoffUrl(');
  expect(help).toContain("const candidate=baseUrl!==PREVIEW_SAFARI_URL&&typeof window!=='undefined'&&new URLSearchParams(window.location.search).get('candidate')==='1';");
  expect(help).toContain("const safariUrl=candidate?baseUrl+'?candidate=1':baseUrl;");
  expect(help).not.toMatch(/window\.location\.href|window\.location\.hash|location\.search\s*\+/);
  expect(help).toContain('readOnly value={safariUrl}');
  expect(help).toContain('Phiên Google không tự chuyển về PWA');
  expect(help).not.toMatch(/getIdToken|signInWithCustomToken|localStorage|sessionStorage|window\.open|location\.assign|postMessage|fetch\(/);
});

test('direct PWA same-origin candidate is explicit, iOS standalone and pinned-host only',()=>{
 const enabled={...ios,sameOriginOptIn:true};
 expect(pwaGoogleSameOriginEnabled(enabled)).toBe(true);
 expect(needsPreviewSafari(enabled)).toBe(false);
 for(const e of [{...enabled,staging:false},{...enabled,hostname:'other.duongtrcnhiem-test.pages.dev'},{...enabled,standalone:false,standaloneDisplay:false},{...enabled,userAgent:'Android',platform:'Linux'},{...enabled,sameOriginOptIn:false}])expect(pwaGoogleSameOriginEnabled(e)).toBe(false);
 expect(pwaGoogleSameOriginEnabled({...enabled,hostname:'duongtrcnhiem-test.pages.dev'})).toBe(false);
 for(const file of ['src/firebase.ts','src/components/Phase12bOwnerWorkspace.tsx','src/components/Phase12bOwnerAdminPanel.tsx','src/components/Phase12bCandidateConsentPanel.tsx','src/components/Phase8bGoogleInvitePanel.tsx','src/components/Phase8bOwnerNominationPanel.tsx'])expect(readFileSync(file,'utf8')).toContain('sameOriginPwaConfig(');
});

test('handoff permits only fixed public URLs, canonical requires explicit release build',()=>{
 const canonical='duongtrcnhiem-test.pages.dev';
 expect(safariHandoffUrl(canonical,true)).toBe('https://'+canonical+'/');
 for(const h of [canonical,host,'localhost',canonical+'.invalid','other.'+canonical])expect(safariHandoffUrl(h,false)).toBe(PREVIEW_SAFARI_URL);
 for(const h of [host,'localhost',canonical+'.invalid','other.'+canonical,canonical+'/?token=secret'])expect(safariHandoffUrl(h,true)).toBe(PREVIEW_SAFARI_URL);
 const u=new URL(safariHandoffUrl(canonical,true));expect(u.search).toBe('');expect(u.hash).toBe('');expect(u.username).toBe('');expect(u.password).toBe('');
});
