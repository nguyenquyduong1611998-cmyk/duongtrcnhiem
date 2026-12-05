import {isPhase11ShellUiEnabled} from './phase11ShellUi.mjs';
// Presentation only: no authority is conferred by this flag.
export function isPhase11AdminUiEnabled(hostname,shellFlag,adminFlag,staging){
 return adminFlag==='true'&&isPhase11ShellUiEnabled(hostname,shellFlag,staging);
}
