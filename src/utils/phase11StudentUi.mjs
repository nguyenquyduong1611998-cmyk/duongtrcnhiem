import {isPhase11ShellUiEnabled} from './phase11ShellUi.mjs';
// Presentation only; never grants access or changes exam/session policy.
export function isPhase11StudentUiEnabled(hostname,shellFlag,studentFlag,staging){
 return studentFlag==='true'&&isPhase11ShellUiEnabled(hostname,shellFlag,staging);
}
