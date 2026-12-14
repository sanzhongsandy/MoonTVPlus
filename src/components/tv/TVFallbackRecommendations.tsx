'use client';
import { useEffect, useRef, useState } from 'react';
import TVRow from './TVRow';
import type { TVItem } from './types';
import { fetchSearchResults } from './player/utils';
import { getTVSearchGroupKey, inferTVSearchType, getTVSearchYear } from '@/lib/tv-search';
import type { SearchResult } from '@/lib/types';
import { loadCinemaPage } from '@/lib/tv-cinema.client';

export default function TVFallbackRecommendations({ query, stype }: { query: string; stype?: string | null }) {
  const [items,setItems]=useState<TVItem[]>([]);
  const [related,setRelated]=useState(true);
  const row=useRef<HTMLElement>(null);
  useEffect(()=>{if(!items.length)return;const frame=window.requestAnimationFrame(()=>{if(document.activeElement===document.body)row.current?.querySelector<HTMLElement>('[data-tv-card-id]')?.focus({preventScroll:true});});return()=>window.cancelAnimationFrame(frame);},[items]);
  useEffect(()=>{
    let active=true;
    setItems([]);
    setRelated(true);
    async function load(){
      const keyword=query.trim();
      const results=keyword?await fetchSearchResults(keyword).catch(()=>[]):[];
      if(!active)return;
      const groups=new Map<string,SearchResult[]>();
      for(const item of results){
        if(!item.title || item.source==='quark-personal')continue;
        const type=inferTVSearchType(item);
        if((stype==='movie'||stype==='tv')&&type&&type!==stype)continue;
        const key=getTVSearchGroupKey(item);
        const group=groups.get(key)||[];
        group.push(item);groups.set(key,group);
      }
      const ranked=Array.from(groups.entries()).map(([key,group])=>{
        const item=group.slice().sort((a,b)=>Number(!!b.poster)-Number(!!a.poster)||(b.weight??0)-(a.weight??0))[0];
        return {key,item,count:new Set(group.map(x=>x.source)).size};
      }).sort((a,b)=>Number(b.item.title.toLowerCase().includes(keyword.toLowerCase()))-Number(a.item.title.toLowerCase().includes(keyword.toLowerCase()))||b.count-a.count||(b.item.weight??0)-(a.item.weight??0)).slice(0,20);
      if(ranked.length){
        setItems(ranked.map(({key,item,count})=>{
          const year=getTVSearchYear(item);
          const type=inferTVSearchType(item);
          const params=new URLSearchParams({source:item.source,id:item.id,title:item.title,q:keyword});
          if(year!=='unknown')params.set('year',year);
          if(type)params.set('stype',type);
          return {id:key,title:item.title,poster:item.poster,year:year==='unknown'?undefined:year,type,rate:count+' 个源',href:'/tv/detail?'+params.toString()};
        }));
        return;
      }
      const page=await loadCinemaPage(stype==='tv'?'dbSeries':'dbHot').catch(()=>null);
      if(active&&page){setRelated(false);setItems(page.items.slice(0,16));}
    }
    void load();
    return()=>{active=false;};
  },[query,stype]);
  if(!items.length)return null;
  return <section ref={row} className='samtv-tv-fallback' data-tv-detail-group='recommendations'><TVRow section={{title:related?'也许你想看':'热门推荐',items}}/></section>;
}
