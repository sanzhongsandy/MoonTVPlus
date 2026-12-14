'use client';
import { Folder, Film, Loader2, ArrowDownUp, LayoutGrid, List, RefreshCw, ArrowLeft } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { navigateTVBack, rememberTVRoute } from '@/lib/tv-navigation';
import TVLayout from '@/components/tv/TVLayout';
import PageLayout from '@/components/PageLayout';
import {
  readQuarkFolder, peekQuarkFolder, quarkEntryTimeLabel, quarkEntrySizeLabel,
  type QuarkEntry, type QuarkSort,
} from '@/lib/quark-tv-library.client';

type LibraryMode = 'web' | 'tv';
type LibraryView = 'grid' | 'list';
const folderFocus=new Map<string,string>();
const orders: Array<{ value: QuarkSort; label: string }> = [
  { value: 'newest', label: '最新更新' },
  { value: 'oldest', label: '最早更新' },
  { value: 'name', label: '名称' },
];
function directoryURL(base: string, id: string, title: string, sort: QuarkSort) {
  return base + '?' + new URLSearchParams({ id, title, sort }).toString();
}

function Directory({ id, title, sort, mode, view, toggleView }: {
  id: string; title: string; sort: QuarkSort; mode: LibraryMode;
  view: LibraryView; toggleView: () => void;
}) {
  const base = mode === 'tv' ? '/tv/private/quark' : '/private-library';
  const router = useRouter();
  const [items, setItems] = useState<QuarkEntry[]>(()=>peekQuarkFolder(id,1,sort)?.items||[]);
  const [next, setNext] = useState<number | null>(()=>peekQuarkFolder(id,1,sort)?.nextPage||null);
  const [loading, setLoading] = useState(()=>!peekQuarkFolder(id,1,sort));
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [refreshing,setRefreshing]=useState(false);
  const [opening,setOpening]=useState<string|null>(null);
  const openingRef=useRef(false);
  const openTimer=useRef<number|null>(null);
  useEffect(()=>{
    const reset=()=>{openingRef.current=false;setOpening(null);};
    window.addEventListener('pageshow',reset);
    return()=>{window.removeEventListener('pageshow',reset);if(openTimer.current!==null)window.clearTimeout(openTimer.current);};
  },[]);
  const [cacheNotice,setCacheNotice]=useState('');
  const [updatedAt,setUpdatedAt]=useState<number|undefined>(()=>peekQuarkFolder(id,1,sort)?.updatedAt);
  const firstRef=useRef<HTMLButtonElement>(null);
  const aliveRef=useRef(true);
  const initialFocus=useRef(false);
  const focusKey=id+':'+sort;
  useEffect(()=>{aliveRef.current=true;return()=>{aliveRef.current=false;};},[]);
  useEffect(() => {
    let active = true;
    setLoading(!peekQuarkFolder(id,page,sort));
    setError('');
    readQuarkFolder(id, page, sort).then(data => {
      if (active) {
        setItems(old => page === 1 ? data.items : Array.from(new Map([...old, ...data.items].map(x => [x.id, x])).values()));
        setNext(data.nextPage);
        setUpdatedAt(data.updatedAt);
      }
    }).catch(e => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, page, sort, retry]);

  useEffect(()=>{
    if(mode!=='tv'||loading||!items.length||initialFocus.current)return;
    initialFocus.current=true;
    const frame=window.requestAnimationFrame(()=>{
      const active=document.activeElement;
      if(!active||active===document.body||!active.isConnected){
        const last=folderFocus.get(focusKey);
        const target=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tv-quark-entry]')).find(el=>el.dataset.tvFocusId===last)||firstRef.current;
        target?.focus({preventScroll:true});
        target?.scrollIntoView({block:'nearest',inline:'nearest',behavior:'auto'});
      }
    });
    return()=>window.cancelAnimationFrame(frame);
  },[mode,loading,items.length,focusKey]);
  const refreshFolder=async()=>{
    if(loading||refreshing)return;
    setRefreshing(true);setError('');setCacheNotice('');
    try{
      const data=await readQuarkFolder(id,1,sort,true);
      if(!aliveRef.current)return;
      setItems(data.items);setNext(data.nextPage);setUpdatedAt(data.updatedAt);setPage(1);
      setCacheNotice(data.cachePersisted?'目录已刷新':'目录已更新，云端缓存未保存');
    }catch(e){if(aliveRef.current)setError(e instanceof Error?e.message:'刷新失败');}
    finally{if(aliveRef.current)setRefreshing(false);}
  };
  const cycleSort = () => {
    const href=directoryURL(base, id, title, orders[(orders.findIndex(o => o.value === sort) + 1) % orders.length].value);
    if(mode==='tv'){window.history.replaceState(null,'',href);rememberTVRoute(href);}else router.replace(href);
  };
  // Start private playback in a fresh document, preserving the verified navigation fix.
  const openItem = (item: QuarkEntry) => {
    if(openingRef.current)return;
    if (item.folder) {
      const href=directoryURL(base, item.id, item.name, sort);
      if(mode==='tv'){window.history.pushState(null,'',href);rememberTVRoute(href);}else router.push(href);
      return;
    }
    const name=item.name.replace(/\.[^.]+$/, '');
    const href='/tv/play?'+new URLSearchParams({source:'quark-personal',id:item.id,folder:id,title:name}).toString();
    openingRef.current=true;setOpening(name);
    // Let feedback paint before the proven full-document playback navigation.
    openTimer.current=window.setTimeout(()=>window.location.assign(href),100);
  };

  const isList = view === 'list';
  const surface = mode === 'tv'
    ? 'bg-white/10 focus:bg-[#405d75]'
    : 'bg-gray-100 hover:bg-gray-200 focus:bg-gray-200 dark:bg-white/10 dark:hover:bg-white/[0.15] dark:focus:bg-[#405d75]';
  const muted = mode === 'tv' ? 'text-white/[0.65]' : 'text-gray-500 dark:text-white/[0.65]';
  return (
    <section data-tv-quark-directory={mode==='tv'?'true':undefined} className={mode==='tv'?'samtv-tv-library':''}>
      {opening&&<div className='samtv-quark-opening' role='status' aria-live='polite'><Loader2 className='h-9 w-9 animate-spin'/><strong>正在打开影片</strong><span>{opening}</span></div>}
      <div className='samtv-quark-heading mb-4 flex flex-wrap items-center justify-between gap-3'>
        <h1 className={'min-w-0 flex-1 break-words font-semibold '+(mode === 'tv' ? 'text-xl' : 'text-3xl')}>{id === '0' ? '夸克' : '夸克 / ' + title}</h1>
        <div data-tv-quark-toolbar className='flex flex-wrap items-center gap-2'>
          {id!=='0'&&mode==='tv'&&<button type='button' className={'tv-focusable flex items-center gap-2 rounded-lg px-4 py-3 '+surface} onClick={()=>navigateTVBack(router)}><ArrowLeft className='h-5 w-5'/>上一级</button>}
          <button type='button' aria-disabled={loading||refreshing} className={'tv-focusable flex items-center gap-2 rounded-lg px-4 py-3 '+surface} onClick={()=>void refreshFolder()}><RefreshCw className={'h-5 w-5 '+(refreshing?'animate-spin':'')}/>{refreshing?'正在刷新':'刷新目录'}</button>
          <button type='button' className={'tv-focusable flex items-center gap-2 rounded-lg px-4 py-3 text-lg '+surface}
            onClick={toggleView} aria-pressed={isList} aria-label={isList ? '切换到网格布局' : '切换到列表布局'}>
            {isList ? <LayoutGrid className='h-5 w-5'/> : <List className='h-5 w-5'/>}
            {isList ? '网格' : '列表'}
          </button>
          <button type='button' className={'tv-focusable flex items-center gap-2 rounded-lg px-4 py-3 text-lg '+surface}
            onClick={cycleSort} aria-label={'排序：'+orders.find(o=>o.value===sort)?.label+'，点击切换'}>
            <ArrowDownUp className='h-5 w-5'/>{orders.find(o=>o.value===sort)?.label}
          </button>
        </div>
      </div>
      {(cacheNotice||updatedAt) && <p role='status' className={'samtv-quark-cache-note mb-3 text-sm '+muted}>{cacheNotice || '目录缓存 · 手动刷新更新'}{updatedAt?' · '+new Date(updatedAt).toLocaleString():''}</p>}
      {error && <div role='alert' className='mb-3 rounded-lg bg-white/5 p-3 text-sm'><p className='text-rose-400'>{error}</p><button type='button' className={'tv-focusable mt-2 rounded-lg px-3 py-2 '+surface} onClick={()=>setRetry(n=>n+1)}>重新读取目录</button></div>}
      <div data-tv-focus-grid='true' className={isList ? 'samtv-quark-list flex flex-col items-start gap-1' : mode === 'tv' ? 'samtv-tv-quark-grid grid grid-cols-2 gap-3' : 'grid grid-cols-2 gap-4 lg:grid-cols-3'}>
        {items.map((item,index) => {
          const date = quarkEntryTimeLabel(item);
          const size = quarkEntrySizeLabel(item);
          return (
            <button type='button' key={item.id} ref={index===0?firstRef:undefined} data-tv-quark-entry='true' data-tv-focus-id={'quark:'+item.id} onFocus={()=>{if(mode==='tv'){folderFocus.set(focusKey,'quark:'+item.id);if(folderFocus.size>100){const oldest=folderFocus.keys().next().value;if(oldest!==undefined)folderFocus.delete(oldest);}}}} onClick={() => openItem(item)}
              className={'tv-focusable flex min-w-0 items-center gap-4 rounded-xl text-left '+(isList ? 'samtv-quark-list-item ' : surface+' ') +(mode === 'tv' ? (isList ? 'min-h-12 px-2 py-2' : 'samtv-tv-quark-card p-3') : (isList ? 'min-h-16 px-4 py-3 text-lg lg:text-xl' : 'min-h-28 p-4 text-xl'))}>
              {item.folder
                ? <Folder className={(isList?'h-7 w-7':'h-9 w-9')+' shrink-0 text-amber-400'}/>
                : <Film className={(isList?'h-7 w-7':'h-9 w-9')+' shrink-0'}/>}
              {isList ? (
                <span className='flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1'>
                  <span className='samtv-quark-filename min-w-0 max-w-full break-words leading-snug'>{item.name}</span>
                  {(date || size) && <span className={'flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1 samtv-quark-meta text-base leading-tight tabular-nums '+muted}>
                    {date && <span>{date}</span>}
                    {date && size && <span aria-hidden='true'>·</span>}
                    {size && <span className='whitespace-nowrap'>{size}</span>}
                  </span>}
                </span>
              ) : (
                <span className='min-w-0 flex-1'>
                  <span className='samtv-quark-filename block break-words leading-snug'>{item.name}</span>
                  {(date || size) && <span className={'mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 samtv-quark-meta text-base leading-tight tabular-nums '+muted}>
                    {date && <span>{date}</span>}{date && size && <span aria-hidden='true'>·</span>}{size && <span>{size}</span>}
                  </span>}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {loading && <p role='status' className='mt-5 flex gap-2 text-xl'><Loader2 className='animate-spin'/>正在读取目录…</p>}
      {!loading && !error && !items.length && <p className='mt-5 text-xl'>暂无视频或文件夹</p>}
      {next && !loading && !refreshing && <button type='button' className={'tv-focusable mt-5 rounded-xl p-4 text-xl '+surface} onClick={() => setPage(next)}>加载更多</button>}
    </section>
  );
}

function WebLibraryLayout({ children }: { children: ReactNode }) {
  return <PageLayout activePath='/private-library'><div className='mx-auto max-w-[1800px] px-4 py-6 md:px-8'>{children}</div></PageLayout>;
}
function QuarkBrowser({ mode }: { mode: LibraryMode }) {
  const params = useSearchParams();
  const id = params.get('id') || '0', title = params.get('title') || '夸克';
  const requested = params.get('sort');
  const sort: QuarkSort = requested === 'name' || requested === 'oldest' ? requested : 'newest';
  const storageKey = 'samtv-quark-library-view:' + mode;
  const [view, setView] = useState<LibraryView>('grid');
  useEffect(() => {
    try { setView(localStorage.getItem(storageKey) === 'list' ? 'list' : 'grid'); } catch { setView('grid'); }
  }, [storageKey]);
  const toggleView = () => {
    const next = view === 'grid' ? 'list' : 'grid';
    setView(next);
    try { localStorage.setItem(storageKey, next); } catch { /* preference is optional */ }
  };
  const Layout=mode==='tv'?TVLayout:WebLibraryLayout;
  return <Layout><Directory key={id+':'+sort} id={id} title={title} sort={sort} mode={mode} view={view} toggleView={toggleView}/></Layout>;
}
export default function QuarkLibrary({ mode }: { mode: LibraryMode }) {
  return <Suspense fallback={<div className='p-4 text-sm' role='status'>正在打开夸克目录…</div>}><QuarkBrowser mode={mode}/></Suspense>;
}
