import type { TVItem, TVSection } from '@/components/tv/types';
import { cinemaCatalogue, type CinemaKey } from './tv-cinema-catalogue';
import { getDoubanCategories } from './douban.client';

type Page = { items: TVItem[]; nextPage: number | null; updatedAt: number };
const cache = new Map<string,{ value: Page; expires: number }>();
const pending = new Map<string,Promise<Page>>();
const CACHE_PREFIX = '4utv_catalogue_v3:';
export const CINEMA_FRESH_MS = 6 * 3600000;
const FRESH_MS = CINEMA_FRESH_MS;
const STALE_MS = 7 * 86400000;
function readStored(key:string):Page|undefined {
  try { const value=JSON.parse(localStorage.getItem(CACHE_PREFIX+key)||'null'); if(value && Array.isArray(value.items) && typeof value.updatedAt==='number' && Date.now()-value.updatedAt<STALE_MS) return value; } catch { /* unavailable */ }
}
function storePage(key:string,value:Page){
  try { localStorage.setItem(CACHE_PREFIX+key,JSON.stringify(value)); const keys=Object.keys(localStorage).filter(k=>k.startsWith(CACHE_PREFIX)); if(keys.length>40) { keys.sort((a,b)=>{try{return (JSON.parse(localStorage.getItem(a)||'null')?.updatedAt||0)-(JSON.parse(localStorage.getItem(b)||'null')?.updatedAt||0)}catch{return 0}}); for(const k of keys.slice(0,keys.length-40))localStorage.removeItem(k); } } catch { /* storage quota */ }
}
export function peekCinemaPage(category:string,page=1):Page|undefined {
  const key=category+':'+page;
  const value=cache.get(key)?.value||readStored(key);
  return value&&Date.now()-value.updatedAt<STALE_MS?value:undefined;
}
export function peekCinemaSections(keys:CinemaKey[]):TVSection[]{
  return keys.flatMap(key=>{const spec=cinemaCatalogue(key);const data=peekCinemaPage(key);return spec&&data&&data.items.length?[{title:spec.title,category:key,...data}]:[];});
}
async function fetchPage(category: string,page: number): Promise<Page> {
  const spec = cinemaCatalogue(category);
  if (!spec) throw new Error('Invalid catalogue');
  // Share public recommendations through the authenticated Upstash-backed API.
  // Retain the proven browser proxy path for Douban if the server is blocked.
  try{
    const res=await fetch('/api/tv/cinema?category='+encodeURIComponent(category)+'&page='+page);
    const data=await res.json();
    if(res.ok&&Array.isArray(data.items))return data as Page;
    if(!spec.douban)throw Error(data.error||'TMDB 推荐暂时不可用');
  }catch(error){if(!spec.douban)throw error;}
  if (spec.douban && spec.kind !== 'all') {
    const limit = 20;
    const result = await getDoubanCategories({kind:spec.kind, ...spec.douban,pageLimit:limit,pageStart:(page-1)*limit});
    if (result.code !== 200 || !Array.isArray(result.list)) throw new Error('豆瓣推荐暂时不可用');
    const items: TVItem[] = result.list.filter(item=>item.id && item.title && item.poster).map(item=>({
      id:'douban-'+item.id,title:item.title,poster:item.poster,year:item.year,rate:item.rate,type:spec.kind as 'movie'|'tv',
      href:'/tv/detail?title='+encodeURIComponent(item.title)+'&stype='+spec.kind+(item.year?'&year='+encodeURIComponent(item.year):''),
    }));
    return {items,nextPage:result.list.length>=limit?page+1:null,updatedAt:Date.now()};
  }
  throw Error('影视推荐暂时不可用');
}
export async function loadCinemaPage(category:string,page=1):Promise<Page>{
  const key=category+':'+page;
  const hit=cache.get(key);
  if(hit && hit.expires>Date.now()) return hit.value;
  const stored=peekCinemaPage(category,page);
  if(stored && Date.now()-stored.updatedAt<FRESH_MS) return stored;
  const existing=pending.get(key);
  if(existing) return existing;
  const task=fetchPage(category,page).then(value=>{
    if(cache.size>=100){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}
    cache.set(key,{value,expires:Math.min(Date.now()+FRESH_MS,value.updatedAt+FRESH_MS)});
    storePage(key,value);
    return value;
  }).catch(error=>{ if(stored) return stored; throw error; }).finally(()=>pending.delete(key));
  pending.set(key,task);
  return task;
}
export async function loadCinemaSection(key:CinemaKey):Promise<TVSection>{
  const spec=cinemaCatalogue(key);
  if(!spec)throw new Error('Invalid catalogue');
  return {title:spec.title,category:key,...await loadCinemaPage(key)};
}
export async function loadCinemaSections(keys:CinemaKey[],onProgress?:(rows:TVSection[])=>void, shouldContinue:()=>boolean=()=>true):Promise<TVSection[]>{
  const rows:TVSection[]=[];
  for(let i=0;i<keys.length && shouldContinue();i+=3){
    await Promise.allSettled(keys.slice(i,i+3).map(async key=>{
      const row=await loadCinemaSection(key);
      if(row.items.length){rows.push(row);rows.sort((a,b)=>keys.indexOf(a.category as CinemaKey)-keys.indexOf(b.category as CinemaKey));onProgress?.([...rows]);}
    }));
  }
  return rows;
}
