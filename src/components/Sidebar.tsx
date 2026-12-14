/* eslint-disable @typescript-eslint/no-explicit-any */

'use client';

import { Blend, Cat, Clover, Container, Film, Home, Search, Star, Tv } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  createContext,
  useContext,
  useEffect,
  useState,
} from 'react';

import { SPECIAL_SOURCE_PATH } from '@/lib/special-source.client';

import { useSite } from './SiteProvider';
import { UserMenu } from './UserMenu';

interface SidebarContextType {
  isCollapsed: boolean;
}

const SidebarContext = createContext<SidebarContextType>({
  isCollapsed: false,
});

export const useSidebar = () => useContext(SidebarContext);

// 可替换为你自己的 logo 图片
const Logo = () => {
  const { siteName } = useSite();
  return (
    <Link
      href='/'
      className='fouru-brand samtv-web-rail-brand select-none hover:opacity-80 transition-opacity duration-200'
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src='/icons/4utv-192.png' alt='' width={28} height={28} />
      <span className='fouru-brand-name text-xl truncate'>{siteName === '4UTV' ? <>4U<span>TV</span></> : siteName}</span>
    </Link>
  );
};

interface SidebarProps {
  onToggle?: (collapsed: boolean) => void;
  activePath?: string;
}

// Keep the runtime configuration type shared with existing consumers.
declare global {
  interface Window {
    RUNTIME_CONFIG?: {
      EnableComments?: boolean;
      RecommendationDataSource?: string;
      [key: string]: any;
    };
  }
}

const Sidebar = ({ activePath = '/' }: SidebarProps) => {
  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Ignore legacy collapsed preferences: this rail is always visible.
  useEffect(() => {
    delete document.documentElement.dataset.sidebarCollapsed;
    try { localStorage.removeItem('sidebarCollapsed'); } catch { /* optional storage */ }
  }, []);

  const [active, setActive] = useState(activePath);

  useEffect(() => {
    // 立即根据当前路径更新状态，不等待页面加载
    const getCurrentFullPath = () => {
      const queryString = searchParams.toString();
      return queryString ? `${pathname}?${queryString}` : pathname;
    };
    const fullPath = getCurrentFullPath();
    setActive(fullPath);
  }, [pathname, searchParams]);

  const contextValue = { isCollapsed: false };

  // /under 下的「搜索」留在特殊源入口，避免一点就跳回普通搜索
  const isUnderPath =
    pathname === SPECIAL_SOURCE_PATH ||
    pathname.startsWith(`${SPECIAL_SOURCE_PATH}/`);
  const searchHref = isUnderPath ? SPECIAL_SOURCE_PATH : '/search';

  const [menuItems, setMenuItems] = useState([
    {
      icon: Film,
      label: '电影',
      href: '/douban?type=movie',
    },
    {
      icon: Tv,
      label: '剧集',
      href: '/douban?type=tv',
    },
    {
      icon: Cat,
      label: '动漫',
      href: '/douban?type=anime',
    },
    {
      icon: Clover,
      label: '综艺',
      href: '/douban?type=show',
    },
  ]);

  useEffect(() => {
    const runtimeConfig = (window as any).RUNTIME_CONFIG;

    // 基础菜单项（不包括观影室）
    const items = [
      {
        icon: Film,
        label: '电影',
        href: '/douban?type=movie',
      },
      {
        icon: Tv,
        label: '剧集',
        href: '/douban?type=tv',
      },
      {
        icon: Cat,
        label: '动漫',
        href: '/douban?type=anime',
      },
      {
        icon: Clover,
        label: '综艺',
        href: '/douban?type=show',
      },

    ];

    // 如果配置了 OpenList 或 Emby，添加私人影库入口
    if (runtimeConfig?.PRIVATE_LIBRARY_ENABLED) {
      items.push({
        icon: Container,
        label: '夸克',
        href: '/private-library',
      });
    }

    if (runtimeConfig?.ADVANCED_RECOMMENDATION_ENABLED) {
      items.push({
        icon: Blend,
        label: '推荐',
        href: '/advanced-recommendation',
      });
    }

    // 添加自定义分类（如果有）
    if (runtimeConfig?.CUSTOM_CATEGORIES?.length > 0) {
      items.push({
        icon: Star,
        label: '爱好',
        href: '/douban?type=custom',
      });
    }

    // 特殊源入口不在导航展示，只能手动访问 /under

    setMenuItems(items);
  }, []);

  const navItems = [
    { icon: Home, label: '首页', href: '/' },
    { icon: Search, label: '搜索', href: searchHref },
    ...menuItems,
  ];

  return (
    <SidebarContext.Provider value={contextValue}>
      <div className='hidden md:flex'>
        <aside data-sidebar className='samtv-web-rail fixed top-0 left-0 z-10 flex flex-col border-r border-gray-200/50 bg-white/40 shadow-lg backdrop-blur-xl dark:border-gray-700/50 dark:bg-gray-900/70'>
          <div className='flex shrink-0 justify-center px-2'><Logo /></div>
          <nav aria-label='网站导航' className='min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden'>
            {navItems.map(item => {
              const type = item.href.match(/type=([^&]+)/)?.[1];
              const activePathname = active.split('?')[0];
              const isActive = type
                ? activePathname === '/douban' && searchParams.get('type') === type
                : activePathname === item.href;
              const Icon = item.icon;
              return (
                <Link key={item.href} href={item.href} prefetch={false}
                  data-active={isActive} aria-current={isActive ? 'page' : undefined}
                  className='samtv-web-rail-link group flex items-center justify-start rounded-lg font-semibold text-gray-700 transition-colors hover:bg-gray-100/50 hover:text-green-600 data-[active=true]:bg-green-500/20 data-[active=true]:text-green-700 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-green-400 dark:data-[active=true]:bg-green-500/10 dark:data-[active=true]:text-green-400'>
                  <Icon aria-hidden='true' strokeWidth={1.8} className='shrink-0 text-gray-500 group-hover:text-current group-data-[active=true]:text-current dark:text-gray-400'/>
                  <span className='whitespace-nowrap'>{item.label}</span>
                </Link>
              );
            })}
          </nav>
          <div className='samtv-sidebar-settings'>
            <UserMenu placement='sidebar' />
          </div>
        </aside>
        <div className='sidebar-offset samtv-web-rail-offset shrink-0' aria-hidden='true'/>
      </div>
    </SidebarContext.Provider>
  );
};
export default Sidebar;
