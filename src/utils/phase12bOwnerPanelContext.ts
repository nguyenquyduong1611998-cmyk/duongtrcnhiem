import {createContext,useContext} from 'react';
import type {Auth} from 'firebase/auth';
import {auth as primaryAuth} from '../firebase';

// A real isolated Firebase Auth instance, never a fabricated User or a grant.
// Legacy callers have no provider and retain their exact original Auth and fetch.
export type OwnerPanelContextValue={auth:Auth;send:typeof fetch;isCurrent:()=>boolean};
export const OwnerPanelContext=createContext<OwnerPanelContextValue|null>(null);
export function useOwnerPanelContext(enabled=true){
 const context=useContext(OwnerPanelContext);
 return enabled&&context?context:{auth:primaryAuth,send:undefined,isCurrent:()=>true};
}
