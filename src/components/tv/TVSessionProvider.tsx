'use client';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

const TVSessionContext=createContext(false);
export function useTVPrivateLibraryEnabled(){return useContext(TVSessionContext);}

export default function TVSessionProvider({initial,children}:{initial:boolean;children:ReactNode}){
  const [enabled,setEnabled]=useState(initial);
  const pathname=usePathname();
  const activeTV=Boolean(pathname&&(pathname==='/tv'||pathname.startsWith('/tv/'))&&!pathname.startsWith('/tv/login'));
  useEffect(()=>setEnabled(initial),[initial]);
  useEffect(()=>{
    if(!activeTV)return;
    let active=true;
    const check=()=>{
      void fetch('/api/tv/session',{cache:'no-store',credentials:'same-origin'}).then(async response=>{
        if(response.status===401||response.status===403){if(active)setEnabled(false);return;}
        if(!response.ok)return;
        const session=await response.json();
        if(active)setEnabled(session.privateLibraryEnabled===true);
      }).catch(()=>{});
    };
    check();
    window.addEventListener('4utv:foreground',check);
    return()=>{active=false;window.removeEventListener('4utv:foreground',check);};
  },[activeTV]);
  return <TVSessionContext.Provider value={enabled}>{children}</TVSessionContext.Provider>;
}
