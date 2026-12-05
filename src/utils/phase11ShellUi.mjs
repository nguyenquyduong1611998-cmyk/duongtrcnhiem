// UI-only, exact Preview and opt-in. Does not grant any access.
export function isPhase11ShellUiEnabled(hostname,flag,staging){
 return staging===true&&flag==='true'&&hostname==='feature-staging-demo-quiz-pi.duongtrcnhiem-test.pages.dev';
}
