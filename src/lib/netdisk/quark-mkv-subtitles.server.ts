import 'server-only';
import { createHash } from 'node:crypto';
import { getQuarkTVOriginalLink } from './quark-tv.server';
import { inspectMkv, readMkvWindow, MkvSubtitleError, MKV_WINDOW_SECONDS, type MkvIndex, type ReadRange } from './mkv-indexed-subtitles';

const MAX_REQUESTS=32;
type ReadBudget={requests:number;bytes:number;received:number;deadline:number;indexHit:boolean;urlRefreshed:boolean};
function newBudget():ReadBudget{return {requests:0,bytes:0,received:0,deadline:Date.now()+28000,indexHit:false,urlRefreshed:false};}
const MAX_BYTES=2*1024*1024;
const INDEX_TTL=60*60*1000;
const URL_TTL=5*60*1000;
const MAX_CACHE=4;
type CachedIndex={url:string;total:number;index:MkvIndex;expires:number;urlExpires:number;fingerprint:string};
const cache=new Map<string,CachedIndex>();
function fail(code:string,message:string):never{throw new MkvSubtitleError(code,message);}

// Only read exact 206 ranges from an authenticated, provider-issued HTTPS URL.
// Never follow redirects, forward account headers, or return raw media bytes.
function boundedReader(link:string,knownTotal=0,budget=newBudget()){
  const u=new URL(link);
  if(u.protocol!=='https:'||u.username||u.password||!/(^|\.)quark\.cn$/i.test(u.hostname)||(u.port&&u.port!=='443'))
    fail('HOST','原画地址不是受信任的夸克 HTTPS 域名');
  let total=knownTotal;
  const read:ReadRange=async(offset,length)=>{
    if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(length)||length<1||length>1024*1024)
      fail('RANGE','字幕读取地址或长度无效');
    if(total&&offset>=total)fail('RANGE','字幕地址超出原画范围');
    const end=total?Math.min(total-1,offset+length-1):offset+length-1;
    const size=end-offset+1;
    if(!Number.isSafeInteger(end)||++budget.requests>MAX_REQUESTS||(budget.bytes+=size)>MAX_BYTES)
      fail('LIMIT','本次字幕分段读取达到安全上限');
    const remaining=budget.deadline-Date.now();
    if(remaining<=0)fail('TIMEOUT','字幕读取超时，请重试');
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),Math.min(remaining,12000));
    let phase='响应头';
    try{
      const response=await fetch(link,{headers:{Range:'bytes='+offset+'-'+end},redirect:'manual',signal:controller.signal,cache:'no-store'});
      const range=/^bytes (\d+)-(\d+)\/(\d+)$/i.exec(response.headers.get('content-range')||'');
      const encoding=response.headers.get('content-encoding');
      const declared=Number(response.headers.get('content-length'));
      const actual=range?Number(range[2])-Number(range[1])+1:0;
      const foundTotal=range?Number(range[3]):0;
      if(response.status!==206||!range||!response.body||(encoding&&encoding!=='identity')||
         !Number.isSafeInteger(foundTotal)||foundTotal<=0||(total&&foundTotal!==total)||
         Number(range[1])!==offset||Number(range[2])!==Math.min(end,foundTotal-1)||
         actual<=0||actual>size||(declared&&declared!==actual)){
        try{await response.body?.cancel();}catch{}
        fail(response.status===403?'FORBIDDEN':'RANGE','原画分段响应无效（HTTP '+response.status+'）');
      }
      total=foundTotal;
      const output=new Uint8Array(actual),reader=response.body.getReader();
      let count=0;
      phase='响应内容';
      try{
        while(count<actual){
          const chunk=await reader.read();
          if(chunk.done)break;
          if(count+chunk.value.byteLength>actual)fail('RANGE','分段响应超出声明长度');
          output.set(chunk.value,count);count+=chunk.value.byteLength;budget.received+=chunk.value.byteLength;
        }
      }finally{try{await reader.cancel();}catch{}}
      if(count!==actual)fail('RANGE','分段响应不完整');
      return output;
    }catch(error){
      if(error instanceof MkvSubtitleError||((error as Error|undefined)?.name==='MkvSubtitleError'))throw error;
      fail(controller.signal.aborted?'TIMEOUT':'NETWORK',controller.signal.aborted?'原画分段读取超时（'+phase+'）':'原画分段读取失败（'+phase+'）');
    }finally{clearTimeout(timer);}
  };
  return {read,total:()=>total};
}
function key(scope:string,id:string){return scope+':'+id;}
function stats(budget:ReadBudget){
  return {rangeRequests:budget.requests,requestedBytes:budget.bytes,receivedBytes:budget.received,indexCacheHit:budget.indexHit,urlRefreshed:budget.urlRefreshed};
}
async function indexFor(scope:string,id:string,budget:ReadBudget,needUrl=false){
  const cacheKey=key(scope,id),old=cache.get(cacheKey);
  if(old&&old.expires>Date.now()){
    budget.indexHit=true;
    if(needUrl&&old.urlExpires<=Date.now()){
      const url=await getQuarkTVOriginalLink(id);
      budget.urlRefreshed=true;
      const check=boundedReader(url,old.total,budget);
      // Verify the renewed link's total size before reusing offsets.
      let bytes:Uint8Array;
      try{bytes=await check.read(0,16);}catch(error){if((error as {code?:string})?.code==='RANGE')cache.delete(cacheKey);throw error;}
      if(bytes[0]!==0x1a||bytes[1]!==0x45||bytes[2]!==0xdf||bytes[3]!==0xa3){
        cache.delete(cacheKey);fail('INDEX_INVALID','原画文件已变化，请重新识别字幕');
      }
      const renewed={...old,url,urlExpires:Date.now()+URL_TTL};
      cache.set(cacheKey,renewed);
      return renewed;
    }
    return old;
  }
  cache.delete(cacheKey);
  const url=await getQuarkTVOriginalLink(id);
  const reader=boundedReader(url,0,budget);
  budget.urlRefreshed=true;
  const index=await inspectMkv(reader.read);
  // Fingerprint the indexed track metadata; never expose or persist signed URLs.
  const hash=createHash('sha256');
  hash.update(JSON.stringify([reader.total(),index.segment,index.scale,index.tracks]));
  index.entries.forEach((entries,number)=>{hash.update(String(number));hash.update(JSON.stringify(entries));});
  const next={url,total:reader.total(),index,expires:Date.now()+INDEX_TTL,urlExpires:Date.now()+URL_TTL,fingerprint:hash.digest('hex')};
  // Isolate-local cache only, bounded to four movies.
  while(cache.size>=MAX_CACHE){const first=cache.keys().next();if(first.done)break;cache.delete(first.value);}
  cache.set(cacheKey,next);
  return next;
}
export async function getQuarkMkvTracks(scope:string,id:string){
  const budget=newBudget();
  const data=await indexFor(scope,id,budget);
  return {tracks:data.index.tracks,windowSeconds:MKV_WINDOW_SECONDS,fingerprint:data.fingerprint,stats:stats(budget)};
}
export async function getQuarkMkvWindow(scope:string,id:string,track:number,window:number,cursor:number){
  const budget=newBudget();
  const data=await indexFor(scope,id,budget,true);
  try{
    const result=await readMkvWindow(boundedReader(data.url,data.total,budget).read,data.index,track,window,cursor);
    if(result.retry?.code==='FORBIDDEN')data.urlExpires=0;
    return {...result,fingerprint:data.fingerprint,stats:stats(budget)};
  }catch(error){
    // Renew an expired provider URL on the next explicit/window request.
    if((error as {code?:string})?.code==='FORBIDDEN')data.urlExpires=0;
    throw error;
  }
}
