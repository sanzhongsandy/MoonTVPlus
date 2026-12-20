'use client';

import dynamic from 'next/dynamic';
import { useDownload } from '@/contexts/DownloadContext';

const DownloadBubble = dynamic(() => import('./DownloadBubble').then((mod) => mod.DownloadBubble), { ssr: false });
const DownloadPanel = dynamic(() => import('./DownloadPanel').then((mod) => mod.DownloadPanel), { ssr: false });

export default function DownloadOverlay() {
  const { tasks, showDownloadPanel } = useDownload();
  return (
    <>
      {tasks.length > 0 && <DownloadBubble />}
      {(tasks.length > 0 || showDownloadPanel) && <DownloadPanel />}
    </>
  );
}
