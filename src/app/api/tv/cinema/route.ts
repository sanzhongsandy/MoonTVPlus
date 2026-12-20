import { NextRequest, NextResponse } from 'next/server';
import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { getTVCinemaPage, getTMDBImageUrl } from '@/lib/tmdb.client';
import { cinemaCatalogue } from '@/lib/tv-cinema-catalogue';
import type { TVItem } from '@/components/tv/types';
import { Redis } from '@upstash/redis';
import { fetchDoubanCategories } from '@/lib/douban.client';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Payload = { items: TVItem[]; nextPage: number | null; updatedAt: number };
const cache = new Map<string, { value: Payload; expires: number }>();
const pending = new Map<string, Promise<Payload>>();
const FRESH=6*3600000, RETAIN=7*86400;
let catalogueClient: Redis | null = null;
function catalogueRedis(){
  if (catalogueClient) return catalogueClient;
  const url=process.env.UPSTASH_URL,token=process.env.UPSTASH_TOKEN;
  if(!url||!token)return null;
  try {
    if(new URL(url).protocol!=='https:')return null;
    // Optional cache: keep its short timeout and fall back rather than retrying.
    catalogueClient = new Redis({url,token,signal:()=>AbortSignal.timeout(1800),retry:false});
    return catalogueClient;
  } catch {return null;}
}
function remember(key:string,value:Payload){if(cache.size>=120){const oldest=cache.keys().next().value;if(oldest!==undefined)cache.delete(oldest);}cache.set(key,{value,expires:value.updatedAt+FRESH});}


export async function GET(request: NextRequest) {
  const auth = getAuthInfoFromCookie(request);
  if (!auth?.username) return NextResponse.json({ error: '未授权' }, { status: 401 });
  const key = request.nextUrl.searchParams.get('category') || '';
  const category = cinemaCatalogue(key);
  const page = Number(request.nextUrl.searchParams.get('page') || '1');
  if (!category || !Number.isInteger(page) || page < 1 || page > 50) {
    return NextResponse.json({ error: '无效的推荐分类或页码' }, { status: 400 });
  }
  const cacheKey = key + ':' + page;
  const hit = cache.get(cacheKey);
  let stale=hit?.value;
  const reply = (value: Payload) => NextResponse.json(value, {
    headers: { 'Cache-Control': 'private, max-age=300' },
  });
  if (hit && hit.expires > Date.now()) return reply(hit.value);
  try {
    let task = pending.get(cacheKey);
    if (!task) {
      task = (async () => {
        const redis=catalogueRedis();
        const storageKey='samtv:tv:catalogue:v1:'+cacheKey;
        if(redis){try{const saved=await redis.get<Payload>(storageKey);if(saved&&Array.isArray(saved.items)&&Number.isFinite(saved.updatedAt)&&Date.now()-saved.updatedAt<RETAIN*1000){stale=saved;remember(cacheKey,saved);if(Date.now()-saved.updatedAt<FRESH)return saved;}}catch{/* optional shared cache */}}
        const persist=async(value:Payload)=>{if(!value.items.length&&stale?.items.length)return stale;remember(cacheKey,value);if(redis&&value.items.length){try{await redis.set(storageKey,value,{ex:RETAIN});}catch{/* local fallback */}}return value;};
        const { SiteConfig: site } = await getConfig();
        if(category.douban&&category.kind!=='all'){
          const kind=category.kind;
          const mode=site.DoubanProxyType;
          const proxy=mode==='custom'?site.DoubanProxy||'':mode==='cors-proxy-zwei'?'https://ciao-cors.is-an.org/':mode==='cors-anywhere'?'https://cors-anywhere.com/':'';
          const params={kind,...category.douban,pageLimit:20,pageStart:(page-1)*20};
          const result=await fetchDoubanCategories(params,proxy,mode==='cmliussss-cdn-tencent',mode==='cmliussss-cdn-ali');
          if(result.code!==200||!Array.isArray(result.list))throw Error('豆瓣推荐暂时不可用');
          const items:TVItem[]=result.list.filter(item=>item.id&&item.title&&item.poster).map(item=>({id:'douban-'+item.id,title:item.title,poster:item.poster,year:item.year,rate:item.rate,type:kind,href:'/tv/detail?title='+encodeURIComponent(item.title)+'&stype='+kind+(item.year?'&year='+encodeURIComponent(item.year):'')}));
          return persist({items,nextPage:result.list.length>=20?page+1:null,updatedAt:Date.now()});
        }
        const apiKey = site.TMDBApiKey;
        if (!apiKey) throw new Error('TMDB API Key 未配置');
        const params = { ...category.params };
        if (key === 'newAnime') {
          const recent = new Date();
          recent.setDate(recent.getDate() - 120);
          params['first_air_date.gte'] = recent.toISOString().slice(0, 10);
          params['first_air_date.lte'] = new Date().toISOString().slice(0, 10);
        }
        const fetchPage = (n: number) => getTVCinemaPage(apiKey, category.path, params, n, site.TMDBProxy, site.TMDBReverseProxy);
        const first = await fetchPage(page);
        const seen = new Set<string>();
        const items: TVItem[] = [];
        for (const item of first.results) {
          const kind = category.kind === 'all' ? item.media_type : category.kind;
          if ((kind !== 'movie' && kind !== 'tv') || item.adult || !item.id || !item.poster_path) continue;
          const title = kind === 'movie' ? item.title : item.name;
          if (typeof title !== 'string' || !title.trim()) continue;
          const id = 'tmdb-' + kind + '-' + item.id;
          if (seen.has(id)) continue;
          seen.add(id);
          const date = kind === 'movie' ? item.release_date : item.first_air_date;
          const year = typeof date === 'string' ? date.slice(0, 4) : '';
          items.push({
            id, title, type: kind, year,
            poster: getTMDBImageUrl(item.poster_path, 'w342'),
            rate: Number(item.vote_average) > 0 ? Number(item.vote_average).toFixed(1) : undefined,
            href: '/tv/detail?title=' + encodeURIComponent(title) + '&stype=' + kind + (year ? '&year=' + encodeURIComponent(year) : ''),
          });
        }
        const value: Payload = {
          items, nextPage: page + 1 <= Math.min(first.total_pages, 50) ? page + 1 : null,
          updatedAt: Date.now(),
        };
        return persist(value);
      })();
      pending.set(cacheKey, task);
      void task.then(() => pending.delete(cacheKey), () => pending.delete(cacheKey));
    }
    return reply(await task);
  } catch (error) {
    const fallback=cache.get(cacheKey)?.value||stale;
    if (fallback && Date.now() - fallback.updatedAt < RETAIN * 1000) return reply(fallback);
    const message = error instanceof Error && error.message === 'TMDB API Key 未配置' ? error.message : 'TMDB 推荐暂时不可用';
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
