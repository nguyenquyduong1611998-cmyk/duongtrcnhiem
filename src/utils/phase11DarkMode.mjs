import {isPhase11ShellUiEnabled} from './phase11ShellUi.mjs';
// UI-only and independently default OFF. No authentication or API policy.
export function isPhase11DarkModeEnabled(hostname,shellFlag,darkFlag,staging){
 return darkFlag==='true'&&isPhase11ShellUiEnabled(hostname,shellFlag,staging);
}
