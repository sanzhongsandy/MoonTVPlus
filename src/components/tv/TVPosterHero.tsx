'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import ProxyImage from '@/components/ProxyImage';
import { getGenreNames, getTMDBImageUrl, type TMDBItem } from '@/lib/tmdb.client';

type BannerItem=TMDBItem & { tags?:string[]; genres?:string[] };
const SOURCES=['TMDB','TX','Douban'];
const FRESH=24*3600000;
const STALE=7*86400000;
function validItems(value:unknown):BannerItem[]{
  if(!Array.isArray(value))return [];
  // Never substitute a portrait poster for a missing backdrop.
  return value.filter((item):item is BannerItem=>Boolean(item&&typeof item.title==='string'&&item.title.trim()&&typeof item.backdrop_path==='string'&&item.backdrop_path.trim())).slice(0,12);
}
function storedBanner(){
  let best:{items:BannerItem[];timestamp:number}|undefined;
  for(const source of SOURCES){
    try{
      const data=JSON.parse(localStorage.getItem('banner_trending_cache_'+source)||'null');
      const items=validItems(data?.data);
      const timestamp=Number(data?.timestamp);
      if(items.length&&Number.isFinite(timestamp)&&Date.now()-timestamp<STALE&&(!best||timestamp>best.timestamp))best={items,timestamp};
    }catch{/* storage optional */}
  }
  return best;
}
function backdropURL(path:string){
  return /^https?:\/\//i.test(path)?path:getTMDBImageUrl(path,'original');
}
function Landscape({path}:{path:string}){
  const [ready,setReady]=useState(false);
  return <ProxyImage originalSrc={backdropURL(path)} alt='' aria-hidden='true' loading='eager'
    className='samtv-tv-hero-backdrop' style={{visibility:ready?'visible':'hidden'}}
    onLoad={event=>{const img=event.currentTarget;setReady(img.naturalHeight>0&&img.naturalWidth/img.naturalHeight>=1.3);}}
    onError={()=>setReady(false)}/>;
}

export default function TVPosterHero(){
  const router=useRouter();
  const [items,setItems]=useState<BannerItem[]>([]);
  const [selected,setSelected]=useState(0);
  useEffect(()=>{
    let active=true;
    const cached=storedBanner();
    if(cached)setItems(cached.items);
    if(!cached||Date.now()-cached.timestamp>=FRESH){
      void fetch('/api/tmdb/trending').then(async response=>{
        if(!response.ok)return;
        const result=await response.json();
        if(result.code!==200)return;
        const films=validItems(result.list);
        if(!active||!films.length)return;
        // Don't replace a focused slide during background data refresh.
        if(!document.activeElement?.closest('[data-tv-cinema-hero]')){
          setItems(films);setSelected(0);
        }
        try{
          const source=SOURCES.includes(result.source)?result.source:'TMDB';
          localStorage.setItem('banner_trending_cache_'+source,JSON.stringify({data:result.list,timestamp:Date.now()}));
        }catch{/* storage optional */}
      }).catch(()=>{});
    }
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    const move=(event:Event)=>{
      const step=(event as CustomEvent<number>).detail;
      if(step===1||step===-1)setSelected(i=>Math.max(0,Math.min(items.length-1,i+step)));
    };
    window.addEventListener('4u2x:hero-step',move);
    return()=>window.removeEventListener('4u2x:hero-step',move);
  },[items.length]);
  if(!items.length)return null;
  const index=Math.min(selected,items.length-1);
  const item=items[index];
  const tags=item.tags?.length?item.tags:item.genres?.length?item.genres:getGenreNames(item.genre_ids,3);
  const open=()=>{
    const params=new URLSearchParams({title:item.title});
    if(item.media_type==='movie'||item.media_type==='tv')params.set('stype',item.media_type);
    const year=item.release_date?.match(/^\d{4}/)?.[0];
    if(year)params.set('year',year);
    router.push('/tv/detail?'+params.toString());
  };
  return <section data-tv-cinema-hero='true' className='cinema-hero samtv-tv-poster-hero' aria-label='精选推荐'>
    <Landscape key={item.backdrop_path} path={item.backdrop_path!}/>
    <div className='samtv-tv-hero-shade'/>
    <div className='samtv-tv-hero-copy'>
      <h1>{item.title}</h1>
      <div className='samtv-tv-hero-meta'>
        {Number(item.vote_average)>0&&<span className='samtv-tv-hero-rating'>{Number(item.vote_average).toFixed(1)}</span>}
        {tags.slice(0,3).map((tag,i)=><span className='samtv-tv-hero-tag' key={i}>{tag}</span>)}
        {item.release_date&&<span>{item.release_date}</span>}
      </div>
      <button type='button' className='tv-focusable samtv-tv-hero-play' data-tv-hero-card
        data-tv-hero-first={index===0?'true':'false'} data-tv-focus-id='cinema-featured' aria-current='true'
        aria-label={item.title+' 查看详情，左右切换影片'} onClick={open}>
        <Play size={22} fill='currentColor'/> 立即播放
      </button>
      {item.overview&&<p className='samtv-tv-hero-overview'>{item.overview}</p>}
    </div>
    <div className='samtv-tv-hero-dots' aria-hidden='true'>{items.map((_,i)=><span key={i} className={index===i?'is-current':''}/>)}</div>
  </section>;
}
