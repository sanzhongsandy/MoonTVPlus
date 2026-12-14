'use client';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { processImageUrl } from '@/lib/utils';
import type { TVItem } from './types';

export default function TVPosterHero({ items }: { items: TVItem[] }) {
  const router=useRouter();
  const [selected,setSelected]=useState<string|null>(null);
  const track=useRef<HTMLDivElement>(null);
  const films=items.filter(item=>item.poster||item.backdrop).slice(0,8);
  if(!films.length)return null;
  const item=films.find(f=>f.id===selected)||films[0];
  const open=(film:TVItem)=>router.push(film.href||('/tv/detail?title='+encodeURIComponent(film.title)+(film.year?'&year='+encodeURIComponent(film.year):'')));
  return <section data-tv-cinema-hero='true' className='cinema-hero samtv-tv-poster-hero'>
    <img alt='' className='samtv-tv-hero-backdrop' src={processImageUrl(item.backdrop||item.poster||'')}/>
    <div className='samtv-tv-hero-shade'/>
    <div className='cinema-hero-copy samtv-tv-hero-copy' aria-live='polite'>
      <p className='text-sm font-semibold text-white/75'>精选推荐</p>
      <h1>{item.title}</h1>
      <p className='text-white/80'>{[item.year,item.type==='tv'?'剧集':item.type==='movie'?'电影':'',item.rate].filter(Boolean).join(' · ')}</p>
      {item.overview&&<p className='cinema-hero-overview text-white/80'>{item.overview}</p>}
      <span className='samtv-tv-hero-hint'><Play size={18}/> 确认查看详情</span>
    </div>
    <div ref={track} data-tv-hero-track data-tv-focus-row='horizontal' className='samtv-tv-hero-posters'>
      {films.map((film,i)=><button type='button' key={film.id} aria-label={film.title} aria-current={film.id===item.id?'true':undefined}
        data-tv-hero-card data-tv-focus-id={'hero:'+film.id}
        className={'tv-focusable samtv-tv-hero-card'+(film.id===item.id?' is-current':'')}
        onFocus={event=>{
          setSelected(film.id);
          const rail=track.current;
          if(rail){const box=rail.getBoundingClientRect(),card=event.currentTarget.getBoundingClientRect();
            if(card.left<box.left+6)rail.scrollLeft-=box.left+6-card.left;
            else if(card.right>box.right-6)rail.scrollLeft+=card.right-box.right+6;}
        }}
        onClick={()=>open(film)}>
        <img alt='' src={processImageUrl(film.poster||film.backdrop||'')} loading={i<5?'eager':'lazy'}/>
      </button>)}
    </div>
  </section>;
}
