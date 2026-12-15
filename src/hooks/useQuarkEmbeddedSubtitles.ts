'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { MkvCue, MkvTrack } from '@/lib/netdisk/mkv-indexed-subtitles';
import { subtitleCacheKey,readSubtitleWindow,saveSubtitleWindow,clearSubtitleWindows } from '@/lib/quark-subtitle-cache.client';

const WINDOW=30;
const MAX_PAGES=26;
const MAX_RETRIES=2;
type WindowData={cues:MkvCue[];skipped:number;truncated:boolean;cursor:number|null;complete:boolean};
type TrackState={id:string;tracks:MkvTrack[]|null;loading:boolean;message:string;scope?:string;fingerprint?:string};
type Selection={id:string;track:number;nonce:number;scope:string;fingerprint:string};
type Usage={api:number;localHits:number;rangeRequests:number;requestedBytes:number;receivedBytes:number;indexHits:number;urlRefreshes:number;unreported:number};
const emptyUsage=():Usage=>({api:0,localHits:0,rangeRequests:0,requestedBytes:0,receivedBytes:0,indexHits:0,urlRefreshes:0,unreported:0});
function reported(n:unknown){return typeof n==='number'&&Number.isFinite(n)&&n>=0?n:0;}
const emptyVtt='WEBVTT\n\n';
const api='/api/netdisk/quark/personal?';
function stamp(value:number){
  const ms=Math.max(0,Math.round(value*1000));
  const pad=(n:number,width:number)=>String(n).padStart(width,'0');
  return pad(Math.floor(ms/3600000),2)+':'+pad(Math.floor(ms/60000)%60,2)+':'+pad(Math.floor(ms/1000)%60,2)+'.'+pad(ms%1000,3);
}
function toVtt(cues:MkvCue[]){
  const seen=new Set<string>();
  const lines:string[]=[];
  for(const cue of cues.sort((a,b)=>a.start-b.start||a.end-b.end)){
    if(!Number.isFinite(cue.start)||!Number.isFinite(cue.end)||cue.end<=cue.start||typeof cue.text!=='string')continue;
    const key=cue.start+'|'+cue.end+'|'+cue.text;
    if(seen.has(key))continue;seen.add(key);
    const text=cue.text.replace(/\r\n?/g,'\n').replace(/\n\s*\n/g,'\n').trim();
    if(text)lines.push(stamp(cue.start)+' --> '+stamp(cue.end)+'\n'+text);
  }
  return emptyVtt+lines.join('\n\n');
}
async function requestJson(url:string,signal:AbortSignal){
  const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
  const data=await response.json();
  if(!response.ok){const error=new Error(data.error||'内嵌字幕接口暂不可用') as Error & {code?:string};error.code=data.code||((response.status>=500||response.status===429)?'NETWORK':'HTTP');throw error;}
  return data;
}
export function quarkMkvTrackLabel(track:MkvTrack){
  const language=track.language.toLowerCase();
  const names:Record<string,string>={chi:'中文',zho:'中文',zh:'中文','zh-hans':'简体中文','zh-cn':'简体中文','zh-hant':'繁體中文','zh-tw':'繁體中文',eng:'English',en:'English',jpn:'日本語',ja:'日本語',kor:'한국어',ko:'한국어',und:'未标注语言'};
  return (track.name||names[language]||track.language||'字幕 '+track.number)+' · '+track.codec.replace('S_TEXT/','');
}

export function useQuarkEmbeddedSubtitles(id:string|null,autoDiscover:boolean,currentTime:number,delay:number){
  const [discovery,setDiscovery]=useState<TrackState>({id:'',tracks:null,loading:false,message:''});
  const [selection,setSelection]=useState<Selection|null>(null);
  const [content,setContent]=useState(emptyVtt);
  const [playMessage,setPlayMessage]=useState('');
  const [usage,setUsage]=useState<Usage>(emptyUsage);
  const [cacheMessage,setCacheMessage]=useState('');
  const discoverRef=useRef<AbortController|null>(null);
  const windows=useRef(new Map<number,WindowData>());
  const generation=useRef(0);
  const selected=selection?.id===id?selection:null;
  const tracks=discovery.id===id?discovery.tracks:null;
  const discovering=discovery.id===id&&discovery.loading;
  useEffect(()=>{
    generation.current++;
    discoverRef.current?.abort();discoverRef.current=null;
    windows.current.clear();setSelection(null);setContent(emptyVtt);setPlayMessage('');setUsage(emptyUsage());setCacheMessage('');
    setDiscovery({id:id||'',tracks:null,loading:false,message:''});
    return()=>{generation.current++;discoverRef.current?.abort();discoverRef.current=null;};
  },[id]);

  const record=useCallback((data?:{stats?:{rangeRequests?:number;requestedBytes?:number;receivedBytes?:number;indexCacheHit?:boolean;urlRefreshed?:boolean}})=>{
    const stats=data?.stats;
    setUsage(old=>({...old,api:old.api+1,rangeRequests:old.rangeRequests+reported(stats?.rangeRequests),requestedBytes:old.requestedBytes+reported(stats?.requestedBytes),receivedBytes:old.receivedBytes+reported(stats?.receivedBytes),indexHits:old.indexHits+(stats?.indexCacheHit?1:0),urlRefreshes:old.urlRefreshes+(stats?.urlRefreshed?1:0),unreported:old.unreported+(stats?0:1)}));
  },[]);
  const discover=useCallback(async()=>{
    if(!id||discoverRef.current)return;
    const controller=new AbortController();discoverRef.current=controller;
    const seq=generation.current;
    setDiscovery({id,tracks:null,loading:true,message:'正在读取 MKV 字幕轨道…'});
    const timer=setTimeout(()=>controller.abort(),40000);
    try{
      const data=await requestJson(api+'action=subtitle-tracks&id='+encodeURIComponent(id),controller.signal);
      if(!Array.isArray(data.tracks)||data.windowSeconds!==WINDOW||!/^([a-f0-9]{64})$/.test(data.cacheScope||'')||!/^([a-f0-9]{64})$/.test(data.fingerprint||''))throw Error('字幕索引接口版本不匹配');
      const list=data.tracks as MkvTrack[];
      if(seq!==generation.current)return;
      record(data);
      setDiscovery({id,tracks:list,loading:false,scope:data.cacheScope,fingerprint:data.fingerprint,message:list.length?(list.some(t=>t.supported&&t.indexed>0)?'请选择内嵌字幕轨道':'找到字幕轨道，但没有可直接读取的文本索引'):'原画中未发现字幕轨道'});
    }catch(error){
      if(seq===generation.current){record();setDiscovery({id,tracks:[],loading:false,message:controller.signal.aborted?'读取字幕索引超时，请重试':error instanceof Error?error.message:'内嵌字幕识别失败'});}
    }finally{clearTimeout(timer);if(discoverRef.current===controller)discoverRef.current=null;}
  },[id,record]);
  useEffect(()=>{if(autoDiscover&&id&&tracks===null&&!discovering)void discover();},[autoDiscover,id,tracks,discovering,discover]);

  const clear=useCallback(()=>{
    setSelection(null);windows.current.clear();setContent(emptyVtt);setPlayMessage('');
  },[]);
  const choose=useCallback((track:number)=>{
    if(!id||discovery.id!==id||!discovery.scope||!discovery.fingerprint)return;
    windows.current.clear();setContent(emptyVtt);setPlayMessage('正在读取当前播放位置的字幕…');
    setSelection({id,track,nonce:Date.now(),scope:discovery.scope,fingerprint:discovery.fingerprint});
  },[id,discovery]);
  const clearCache=useCallback(async()=>{
    clear();
    const ok=await clearSubtitleWindows();
    setCacheMessage(ok?'本机字幕缓存已清理':'本机字幕缓存不可用或清理失败');
  },[clear]);
  const position=Number.isFinite(currentTime-delay)?Math.max(0,currentTime-delay):0;
  const windowNumber=Math.floor(position/WINDOW);
  useEffect(()=>{
    if(!selected)return;
    const controller=new AbortController();
    let active=true;
    const publish=()=>{
      if(!active)return;
      const all:MkvCue[]=[];
      for(let w=Math.max(0,windowNumber-1);w<=windowNumber+1;w++){
        const data=windows.current.get(w);if(data)all.push(...data.cues);
      }
      setContent(toVtt(all));
      const data=windows.current.get(windowNumber);
      if(data)setPlayMessage(data.truncated?'当前片段字幕达到分页上限':!data.complete?'正在补充字幕…':data.skipped?'部分字幕块无法读取':'内嵌字幕 · 独立渲染');
    };
    const load=async(w:number)=>{
      const cacheKey=subtitleCacheKey(selected.scope,selected.fingerprint,selected.id,selected.track,w);
      let saved=windows.current.get(w);
      if(saved?.complete)return;
      if(!saved){
        const local=await readSubtitleWindow(cacheKey);
        if(!active)return;
        if(local!==null){
          windows.current.set(w,{cues:local,skipped:0,truncated:false,cursor:null,complete:true});
          setUsage(old=>({...old,localHits:old.localHits+1}));
          publish();return;
        }
      }
      const cues:MkvCue[]=saved?.cues.slice()||[];
      let cursor=saved?.cursor??0,skipped=saved?.skipped||0,attempt=0;
      const save=(next:number|null,complete:boolean,truncated=false)=>{
        if(!active)return;
        windows.current.set(w,{cues:cues.slice(),skipped,truncated,cursor:next,complete});
        if(windows.current.size>8){
          const keys=Array.from(windows.current.keys()).sort((a,b)=>Math.abs(b-windowNumber)-Math.abs(a-windowNumber));
          for(const key of keys.slice(0,windows.current.size-8))windows.current.delete(key);
        }
        publish();
      };
      for(let page=0;page<MAX_PAGES&&active;page++){
        const url=api+'action=subtitle-window&id='+encodeURIComponent(selected.id)+'&track='+selected.track+'&window='+w+'&cursor='+cursor;
        let data;
        try{
          data=await requestJson(url,controller.signal);
        }catch(error){
          if(active)record();
          if(!active||controller.signal.aborted)throw error;
          const code=(error as {code?:string})?.code;
          if(code&&!['TIMEOUT','NETWORK','FORBIDDEN','LIMIT'].includes(code))throw error;
          if(++attempt>MAX_RETRIES)throw error;
          await new Promise(resolve=>setTimeout(resolve,attempt*650));
          continue;
        }
        if(!active)return;
        record(data);
        if(data.cacheScope!==selected.scope||data.fingerprint!==selected.fingerprint)throw Error('字幕索引已变化，请关闭字幕后重新识别');
        if(!Array.isArray(data.cues))throw Error('字幕片段返回无效');
        const next=data.nextCursor;
        if(next!==null&&(!Number.isInteger(next)||next<cursor||next>100||(next===cursor&&!data.retry)))throw Error('字幕片段分页无效');
        cues.push(...data.cues);skipped+=Number(data.skipped)||0;
        save(next,next===null);
        if(next===null){if(skipped===0)void saveSubtitleWindow(cacheKey,cues.slice());return;}
        if(next>cursor){cursor=next;attempt=0;}
        if(data.retry){
          if(++attempt>MAX_RETRIES)throw Error(data.retry.message||'原画字幕读取超时');
          await new Promise(resolve=>setTimeout(resolve,attempt*650));
        }
      }
      if(active)save(cursor,false,true);
    };
    publish();
    if(!windows.current.get(windowNumber)?.complete)setPlayMessage('正在读取当前播放位置的字幕…');
    const timer=setTimeout(()=>controller.abort(),100000);
    void (async()=>{
      try{
        await load(windowNumber);
        if(active&&windows.current.get(windowNumber)?.complete)await load(windowNumber+1);
      }catch(error){
        if(active&&!windows.current.get(windowNumber)?.complete)setPlayMessage(controller.signal.aborted?'字幕读取超时，请重新选择轨道':error instanceof Error?error.message:'字幕读取失败');
      }finally{clearTimeout(timer);}
    })();
    return()=>{active=false;controller.abort();clearTimeout(timer);};
  },[selected,windowNumber,record]);

  return {tracks,discovering,discover,selected:selected?.track??null,content:selected?content:undefined,clear,choose,usage,clearCache,cacheMessage,message:selected?playMessage:discovery.id===id?discovery.message:''};
}
