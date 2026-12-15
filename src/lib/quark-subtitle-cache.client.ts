'use client';
import type { MkvCue } from '@/lib/netdisk/mkv-indexed-subtitles';

// Only complete, validated text windows. Never store authorization, URLs or media.
const DB='samtv-subtitle-text-v1', STORE='windows';
const TTL=7*86400000, MAX_WINDOWS=600, MAX_WINDOW_BYTES=32768;
type Row={key:string;writtenAt:number;cues:MkvCue[]};
let opening:Promise<IDBDatabase|null>|undefined;
function open():Promise<IDBDatabase|null>{
  if(typeof indexedDB==='undefined')return Promise.resolve(null);
  if(opening)return opening;
  opening=new Promise<IDBDatabase|null>(resolve=>{
    try{
      const req=indexedDB.open(DB,1);
      let finished=false;
      const finish=(db:IDBDatabase|null)=>{if(finished){db?.close();return;}finished=true;clearTimeout(timer);resolve(db);};
      const timer=setTimeout(()=>finish(null),2500);
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(STORE)){
          const store=db.createObjectStore(STORE,{keyPath:'key'});
          store.createIndex('writtenAt','writtenAt');
        }
      };
      req.onsuccess=()=>{const db=req.result;db.onversionchange=()=>{db.close();opening=undefined;};finish(db);};
      req.onerror=()=>finish(null);
      req.onblocked=()=>finish(null);
    }catch{resolve(null);}
  });
  return opening;
}
function valid(cues:unknown):cues is MkvCue[]{
  return Array.isArray(cues)&&cues.length<=100&&cues.every(c=>c&&Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>c.start&&typeof c.text==='string'&&c.text.length<=8000);
}
export function subtitleCacheKey(scope:string,fingerprint:string,id:string,track:number,window:number){
  return /^[a-f0-9]{64}$/.test(scope)&&/^[a-f0-9]{64}$/.test(fingerprint)?[scope,fingerprint,id,track,window].join(':'):'';
}
export async function readSubtitleWindow(key:string):Promise<MkvCue[]|null>{
  if(!key)return null;
  const db=await open();if(!db)return null;
  return new Promise(resolve=>{
    try{
      const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(key);
      req.onsuccess=()=>{
        const row=req.result as Row|undefined;
        resolve(row&&row.key===key&&row.writtenAt>Date.now()-TTL&&valid(row.cues)?row.cues:null);
      };
      req.onerror=()=>resolve(null);tx.onabort=()=>resolve(null);
    }catch{resolve(null);}
  });
}
export async function saveSubtitleWindow(key:string,cues:MkvCue[]):Promise<void>{
  if(!key||!valid(cues)||JSON.stringify(cues).length*2>MAX_WINDOW_BYTES)return;
  const db=await open();if(!db)return;
  return new Promise(resolve=>{
    try{
      const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);
      tx.oncomplete=()=>resolve();tx.onabort=()=>resolve();tx.onerror=()=>resolve();
      store.put({key,writtenAt:Date.now(),cues} as Row);
      const count=store.count();
      count.onsuccess=()=>{
        let excess=Math.max(0,count.result-MAX_WINDOWS);
        const cursor=store.index('writtenAt').openCursor();
        cursor.onsuccess=()=>{
          const item=cursor.result;if(!item)return;
          if(Number(item.key)<Date.now()-TTL||excess>0){item.delete();excess=Math.max(0,excess-1);item.continue();}
        };
      };
    }catch{resolve();}
  });
}
export async function clearSubtitleWindows():Promise<boolean>{
  const db=await open();if(!db)return false;
  return new Promise(resolve=>{
    try{
      const tx=db.transaction(STORE,'readwrite');
      tx.oncomplete=()=>resolve(true);tx.onabort=()=>resolve(false);tx.onerror=()=>resolve(false);
      tx.objectStore(STORE).clear();
    }catch{resolve(false);}
  });
}
