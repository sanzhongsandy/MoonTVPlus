/* eslint-disable @next/next/no-img-element */

// Official TMDB wordmark, unmodified. Keep the notice in About on both clients.
const TMDB_LOGO = 'https://www.themoviedb.org/assets/v4/logos/v2/blue_short-8e7b30f73a4020692ccca9c88bafe5dcb6f8a62a4c6bc55cd9ba82bb2cd95f6c.svg';

export default function AboutAttribution({ tv = false }: { tv?: boolean }) {
  return (
    <div className={tv ? 'space-y-4 text-base' : 'space-y-5'}>
      <div className='flex items-center gap-3'>
        <img src='/icons/4utv-192.png' alt='' width={48} height={48} className='rounded-xl' />
        <div>
          <h3 className='text-2xl font-semibold'>4U2X</h3>
          <p className='mt-1 text-sm opacity-75'>私人影视空间</p>
        </div>
      </div>
      <div className='space-y-3 border-t border-current/10 pt-4'>
        <h4 className='font-semibold'>影视数据来源</h4>
        <a href='https://www.themoviedb.org' target='_blank' rel='noopener noreferrer' data-tv-focus-id={tv ? 'settings:tmdb-about' : undefined}
          className={tv ? 'tv-focusable inline-flex rounded-md p-2' : 'inline-flex rounded-md p-1 focus-visible:outline focus-visible:outline-2'}>
          <img src={TMDB_LOGO} alt='TMDB — The Movie Database' referrerPolicy='no-referrer' width={112} style={{width:112,height:'auto',maxWidth:'100%'}} />
        </a>
        <p>部分影视资料、海报及评分由 TMDB 提供。</p>
        <p lang='en' className='max-w-2xl leading-relaxed'>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
      </div>
    </div>
  );
}
