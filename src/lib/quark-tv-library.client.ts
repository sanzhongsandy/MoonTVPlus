// Metadata only, never cache signed playback URLs or credentials.
import { getAuthInfoFromBrowserCookie } from '@/lib/auth';
export type QuarkSort='name'|'newest'|'oldest';
export type QuarkEntry={id:string;name:string;folder:boolean;size:number;createdAt?:number;updatedAt?:number};
export type QuarkFolderPage={items:QuarkEntry[];subtitles?:QuarkEntry[];nextPage:number|null;mode:string;updatedAt?:number;cachePersisted?:boolean;fromCache?:boolean};

// Quark uses Unix timestamps; also accept seconds for older responses.
function formatQuarkTime(value?:number):string|null{
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return null;
  const date=new Date(value<1e12?value*1000:value);
  if(!Number.isFinite(date.getTime()))return null;
  const pad=(n:number)=>String(n).padStart(2,'0');
  return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
export function quarkEntryTimeLabel(entry:QuarkEntry):string{
  const added=formatQuarkTime(entry.createdAt);
  if(added)return added;
  const updated=formatQuarkTime(entry.updatedAt);
  return updated?'更新于 '+updated:'';
}

// The folder API already provides byte sizes; zero also represents missing data.
export function quarkEntrySizeLabel(entry:QuarkEntry):string{
  if(entry.folder||!Number.isFinite(entry.size)||entry.size<=0)return '';
  const units=['B','KB','MB','GB','TB'];
  const index=Math.min(units.length-1,Math.floor(Math.log(entry.size)/Math.log(1024)));
  const size=entry.size/Math.pow(1024,Math.max(0,index));
  return (index<=0?String(Math.round(size)):size.toFixed(index>=3?2:1))+' '+units[Math.max(0,index)];
}
const cache=new Map<string,{until:number;data:QuarkFolderPage}>();
function cachePrefix(id:string){
  if(typeof window==='undefined')return null;
  try{const user=getAuthInfoFromBrowserCookie()?.username;return user?encodeURIComponent(user)+':'+id+':':null;}catch{return null;}
}
export function peekQuarkFolder(id:string,page=1,sort:QuarkSort='name'){
  const prefix=cachePrefix(id);if(!prefix)return undefined;
  const hit=cache.get(prefix+sort+':'+page);
  return hit&&hit.until>Date.now()?hit.data:undefined;
}
export async function readQuarkFolder(id:string,page=1,sort:QuarkSort='name',refresh=false):Promise<QuarkFolderPage>{
  const prefix=cachePrefix(id);
  const key=prefix?prefix+sort+':'+page:null;
  const hit=peekQuarkFolder(id,page,sort);
  if(!refresh&&hit)return hit;
  const response=await fetch('/api/netdisk/quark/personal?id='+encodeURIComponent(id)+'&page='+page+'&sort='+sort+(refresh?'&action=refresh':''),{method:refresh?'POST':'GET',cache:'no-store',credentials:'same-origin'});
  if(response.status===401){cache.clear();throw Error('电视登录已过期，请重新登录 4U2X 后重试（HTTP 401）');}
  if(response.status===403){cache.clear();throw Error('仅站长账号可访问夸克，请确认电视登录的账号（HTTP 403）');}
  const data=await response.json().catch(()=>null);
  if(!data)throw Error('目录服务响应异常（HTTP '+response.status+'），请重试');
  if(!response.ok||!Array.isArray(data.items))throw Error(data.error||'目录读取失败');
  if(key&&prefix&&cachePrefix(id)===prefix){
    if(refresh)for(const k of Array.from(cache.keys()))if(k.startsWith(prefix))cache.delete(k);
    if(cache.size>=80)cache.delete(cache.keys().next().value!);
    cache.set(key,{until:Date.now()+60000,data});
  }
  return data;
}
export async function quarkFolderMedia(id:string){
  const files:QuarkEntry[]=[],subtitles:QuarkEntry[]=[];
  let page:number|null=1;
  for(let i=0;i<5&&page;i++){
    const data: QuarkFolderPage = await readQuarkFolder(id,page);
    files.push(...data.items.filter(x=>!x.folder));
    subtitles.push(...(data.subtitles||[]));page=data.nextPage;
  }
  const unique=(list:QuarkEntry[])=>Array.from(new Map(list.map(x=>[x.id,x])).values()).sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
  return {files:unique(files),subtitles:unique(subtitles),limited:page!==null};
}
export function matchingQuarkSubtitles(name:string,entries:QuarkEntry[]){
  const base=name.replace(/\.[^.]+$/,'').toLowerCase();
  return entries.filter(x=>{const sub=x.name.replace(/\.[^.]+$/,'').toLowerCase();return sub===base||sub.startsWith(base+'.')||sub.startsWith(base+'-')||sub.startsWith(base+'_');});
}
export function subtitleToVtt(text:string,name:string){
  const clean=text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  if(/\.vtt$/i.test(name)&&/^WEBVTT(?:\s|$)/.test(clean))return clean;
  if(/\.srt$/i.test(name)){
    const blocks=clean.trim().split(/\n\s*\n/).map(block=>block.split('\n').filter((line,i)=>i!==0||!/^\d+$/.test(line.trim())).join('\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g,'$1.$2')).filter(block=>block.includes('-->'));
    if(blocks.length)return 'WEBVTT\n\n'+blocks.join('\n\n')+'\n';
  }
  throw Error('仅支持有效的 SRT / WebVTT 文本字幕');
}
