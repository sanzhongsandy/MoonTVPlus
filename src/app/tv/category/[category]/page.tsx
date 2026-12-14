'use client';
import { useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { cinemaCatalogue } from '@/lib/tv-cinema-catalogue';
import { loadCinemaPage,peekCinemaPage } from '@/lib/tv-cinema.client';
import TVLayout from '@/components/tv/TVLayout';
import TVCard from '@/components/tv/TVCard';
import type { TVItem } from '@/components/tv/types';
export default function CategoryPage() {
  const { category } = useParams<{ category: string }>();
  const spec = cinemaCatalogue(category);
  const [items,setItems] = useState<TVItem[]>([]);
  const [next,setNext] = useState<number|null>(1);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState(false);
  const generation = useRef(0);
  const lock = useRef(false);
  const load = async (page: number, token: number) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(false);
    try {
      const result = await loadCinemaPage(category,page);
      if (token !== generation.current) return;
      setItems(old => page===1?result.items:[...old,...result.items].filter((item,i,all) => all.findIndex(x=>x.id===item.id)===i));
      setNext(result.nextPage);
    } catch { if(token===generation.current) setError(true); }
    finally { if(token===generation.current) { lock.current=false; setBusy(false); } }
  };
  useEffect(() => {
    const token = ++generation.current;
    const cached=peekCinemaPage(category);lock.current=false;setItems(cached?.items||[]);setNext(cached?.nextPage??1);
    if(spec) void load(1,token);
    return () => { generation.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[category]);
  return <TVLayout showNav={false}>
    <header className='mb-4 flex items-center gap-4'><h1 className='text-xl font-semibold'>{spec?.title || '未知分类'}</h1></header>
    <div data-tv-focus-grid='true' className='samtv-tv-category-grid grid grid-cols-3 gap-2 md:grid-cols-6 xl:grid-cols-8'>{items.map(item=><div key={item.id} className='flex justify-center'><TVCard item={item} focusId={category+':'+item.id}/></div>)}</div>
    {spec && next !== null && <button className='tv-focusable mt-4 rounded-lg bg-white/10 px-4 py-2 text-base' aria-disabled={busy} onClick={()=>{if(!busy) void load(next,generation.current)}}>{busy?'加载中…':error?'加载失败，重试':'加载更多'}</button>}
  </TVLayout>;
}
