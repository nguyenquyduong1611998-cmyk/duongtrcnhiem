// Public build gate only; every protected request still requires server authority.
// Derived from existing server release opt-in, not a new dashboard variable.
export const RELEASE_UI_HOST='duongtrcnhiem-test.pages.dev';
export function releaseUiBuildFlag(){
 try{return import.meta.env.VITE_RELEASE_HOST_OPT_IN==='true';}catch{return false;}
}
export function isCanonicalReleaseUiHost(host,enabled=releaseUiBuildFlag()){
 return enabled===true&&host===RELEASE_UI_HOST;
}
export function isModernExamUiHost(host,enabled=releaseUiBuildFlag()){
 return host==='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev'||isCanonicalReleaseUiHost(host,enabled);
}
