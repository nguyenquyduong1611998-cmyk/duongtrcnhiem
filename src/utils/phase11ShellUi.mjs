import {isModernExamUiHost} from './releaseUiHost.mjs';
// UI-only, exact Preview and opt-in. Does not grant any access.
export function isPhase11ShellUiEnabled(hostname,flag,staging){
 return staging===true&&flag==='true'&&isModernExamUiHost(hostname);
}
