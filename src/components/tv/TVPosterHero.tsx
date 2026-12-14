'use client';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Play, ChevronLeft, ChevronRight } from 'lucide-react';
import { processImageUrl } from '@/lib/utils';
import type { TVItem } from './types';

export default function TVPosterHero({ items }: { items: TVItem[] }) {
  const router=useRouter();
  const [index,setIndex]=useState(0);
  const films=items.filter(item=>item.poster||item.backdrop).slice(0,8);
  if(!films.length)return null;
  const item=films[index%films.length];
  const move=(step:number)=>setIndex(i=>(i+step+films.length)%films.length);
  const open=()=>router.push(item.href||('/tv/detail?title='+encodeURIComponent(item.title)+(item.year?'&year='+encodeURIComponent(item.year):'')));
  return <section data-tv-cinema-hero='true' className='cinema-hero samtv-tv-poster-hero'>
    <img alt='' className='samtv-tv-hero-backdrop' src={processImageUrl(item.backdrop||item.poster||'')}/>
    <div className='samtv-tv-hero-shade'/>
    <div className='cinema-hero-copy samtv-tv-hero-copy'>
      <p className='text-sm font-semibold text-white/75'>精选推荐</p>
      <h1>{item.title}</h1>
      <p className='text-white/80'>{[item.year,item.type==='tv'?'剧集':item.type==='movie'?'电影':'',item.rate].filter(Boolean).join(' · ')}</p>
      {item.overview&&<p className='cinema-hero-overview text-white/80'>{item.overview}</p>}
      <div className='flex items-center gap-3' data-tv-focus-row='horizontal'>
        <button type='button' className='tv-focusable samtv-tv-hero-play' data-tv-focus-id='cinema-featured' onClick={open}><Play size={19}/>查看详情</button>
        <button type='button' aria-label='上一张海报' className='tv-focusable samtv-tv-hero-arrow' onClick={()=>move(-1)}><ChevronLeft size={22}/></button>
        <button type='button' aria-label='下一张海报' className='tv-focusable samtv-tv-hero-arrow' onClick={()=>move(1)}><ChevronRight size={22}/></button>
      </div>
    </div>
    <div className='samtv-tv-hero-posters' aria-hidden='true'>{films.slice(0,5).map((film,i)=><img key={film.id} alt='' className={film.id===item.id?'is-current':''} src={processImageUrl(film.poster||film.backdrop||'')} loading={i===0?'eager':'lazy'}/>)}</div>
  </section>;
}
