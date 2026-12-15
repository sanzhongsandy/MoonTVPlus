'use client';

import { useEffect, useMemo, useState, type RefObject } from 'react';

export type TVSubtitleTrack = { index: number; label: string };
export type TVSubtitleStyle = { size: number; bottom: number; delay: number };
export const DEFAULT_TV_SUBTITLE_STYLE: TVSubtitleStyle = { size: 100, bottom: 7, delay: 0 };
type Cue = { start: number; end: number; text: string };

export function cleanSubtitleText(text: string): string {
  return text.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/\{\\[^}]*\}/g, '').replace(/&(?:amp|lt|gt|quot|apos|nbsp);/g, s =>
      (({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' } as Record<string,string>)[s] || s));
}

function timestamp(value: string): number {
  const parts = value.replace(',', '.').split(':').map(Number);
  return parts.reduce((time, part) => time * 60 + part, 0);
}

export function parseTVSubtitle(content: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n/)) {
    const lines = block.split('\n');
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;
    const i = lines.findIndex(line => /^\s*(?:\d+:)?\d{2}:\d{2}[.,]\d{3}\s+-->\s+/.test(line));
    if (i < 0) continue;
    const match = lines[i].match(/^\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s+-->\s+((?:\d+:)?\d{2}:\d{2}[.,]\d{3})/);
    if (!match) continue;
    const start = timestamp(match[1]), end = timestamp(match[2]);
    const text = cleanSubtitleText(lines.slice(i + 1).join('\n')).trim();
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && text) cues.push({ start, end, text });
  }
  return cues.sort((a,b) => a.start - b.start);
}

export function subtitleAt(cues: Cue[], time: number): string {
  const active: string[] = [];
  for (const cue of cues) {
    if (cue.start > time) break;
    if (cue.end > time) active.push(cue.text);
  }
  return active.join('\n');
}

function isSubtitle(track: TextTrack): boolean {
  return track.kind === 'subtitles' || track.kind === 'captions';
}

// Some WebKit in-band tracks expose opaque native cues rather than VTTCue.text.
 // Never suppress a native track merely because its cue payload is inaccessible.
function normalizeNativeCues(track: TextTrack, bottom: number) {
  try {
    const cues = track.activeCues;
    if (!cues) return;
    for (let i=0; i<cues.length; i++) {
      const cue = cues[i] as VTTCue;
      if (typeof cue.text !== 'string' || !('position' in cue)) continue;
      try {
        if (cue.align !== 'center') cue.align = 'center';
        if (cue.position !== 50) cue.position = 50;
        if (cue.positionAlign !== 'center') cue.positionAlign = 'center';
        if (cue.size !== 90) cue.size = 90;
        if (cue.snapToLines) cue.snapToLines = false;
        if (cue.line !== 100-bottom) cue.line = 100-bottom;
        if (cue.lineAlign !== 'end') cue.lineAlign = 'end';
      } catch { /* Native read-only cue: leave the system renderer in control. */ }
    }
  } catch { /* Some native media pipelines do not expose cues at all. */ }
}

export default function TVSubtitleOverlay({ videoRef, content, selected, style, onTracks, screenAligned = false }: {
  videoRef: RefObject<HTMLVideoElement>;
  content?: string;
  selected?: number | null;
  style?: TVSubtitleStyle;
  onTracks?: (tracks: TVSubtitleTrack[]) => void;
  screenAligned?: boolean;
}) {
  const { size, bottom, delay } = style || DEFAULT_TV_SUBTITLE_STYLE;
  const external = useMemo(() => content ? parseTVSubtitle(content) : [], [content]);
  const [text, setText] = useState('');
  const [area, setArea] = useState({ left: 0, top: 0, width: 0, height: 0, screenHeight: 0 });

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const measure = () => {
      const w = video.clientWidth, h = video.clientHeight;
      if (!w || !h) return;
      const ratio = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : w / h;
      const width = Math.min(w, h * ratio), height = Math.min(h, w / ratio);
      const next = { left: (w-width)/2, top: (h-height)/2, width, height, screenHeight: h };
      setArea(old => old.left === next.left && old.top === next.top && old.width === width && old.height === height && old.screenHeight === h ? old : next);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(video);
    video.addEventListener('loadedmetadata', measure);
    video.addEventListener('resize', measure);
    window.addEventListener('resize', measure);
    document.addEventListener('fullscreenchange', measure);
    document.addEventListener('webkitfullscreenchange', measure);
    return () => {
      observer?.disconnect();
      video.removeEventListener('loadedmetadata', measure);
      video.removeEventListener('resize', measure);
      window.removeEventListener('resize', measure);
      document.removeEventListener('fullscreenchange', measure);
      document.removeEventListener('webkitfullscreenchange', measure);
    };
  }, [videoRef]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const list = video.textTracks;
    let signature = '';
    let activeTrack: TextTrack | undefined;
    let disposed = false;
    let syncing = false;
    const updateText = () => {
      if (disposed) return;
      const time = video.currentTime - delay;
      try {
        setText(content ? subtitleAt(external, time) : '');
        if (!content && activeTrack) normalizeNativeCues(activeTrack, bottom);
      } catch { setText(''); }
    };
    const sync = () => {
      if (disposed || syncing) return;
      syncing = true;
      try {
        const tracks: TVSubtitleTrack[] = [];
        let next: TextTrack | undefined;
        for (let i=0; list && i<list.length; i++) {
          const track = list[i];
          if (!isSubtitle(track)) continue;
          tracks.push({ index: i, label: track.label || track.language || '字幕 ' + (i+1) });
          if (!content && selected === i) next = track;
        }
        if (next !== activeTrack) {
          activeTrack?.removeEventListener?.('cuechange', updateText);
          activeTrack = next;
          activeTrack?.addEventListener?.('cuechange', updateText);
        }
        for (let i=0; list && i<list.length; i++) {
          const track = list[i];
          if (!isSubtitle(track)) continue;
          const mode = track === activeTrack ? 'showing' : 'disabled';
          if (track.mode !== mode) track.mode = mode;
        }
        const key = JSON.stringify(tracks);
        if (key !== signature) { signature = key; onTracks?.(tracks); }
      } catch { /* Older media engines may not expose track modes. */ }
      finally { syncing = false; }
      updateText();
    };
    setText('');
    sync();
    const events = ['loadedmetadata','loadeddata','canplay','timeupdate','seeked','seeking','play','pause','emptied'];
    for (const name of events) video.addEventListener(name, sync);
    list?.addEventListener?.('addtrack', sync);
    list?.addEventListener?.('removetrack', sync);
    // Poll as a fallback for older TV media engines that omit addtrack/cuechange.
    const timer = window.setInterval(sync, 250);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      for (const name of events) video.removeEventListener(name, sync);
      list?.removeEventListener?.('addtrack', sync);
      list?.removeEventListener?.('removetrack', sync);
      activeTrack?.removeEventListener?.('cuechange', updateText);
    };
  }, [videoRef, content, selected, external, delay, bottom, onTracks]);

  const fontSize = Math.max(14, Math.round(area.height * 0.052 * size / 100));
  return (
    <>
    {!content && area.height > 0 && <style>{`[data-tv-player-root] video::cue { font-size: ${fontSize}px !important; color: white; text-align: center; }`}</style>}
    {text && area.height > 0 && <div aria-hidden='true' style={{ position:'absolute', left:area.left, top:screenAligned?0:area.top,
      width:area.width, height:screenAligned?area.screenHeight:area.height, pointerEvents:'none', zIndex:2, overflow:'hidden' }}>
      <div style={{ position:'absolute', left:'5%', right:'5%', bottom:screenAligned?Math.max(4,area.screenHeight*bottom/100)+'px':bottom+'%', textAlign:'center',
        color:'#fff', fontFamily:'Arial, sans-serif', fontWeight:500, lineHeight:1.35,
        fontSize,
        whiteSpace:'pre-line', overflowWrap:'break-word', unicodeBidi:'plaintext',
        textShadow:'0 2px 3px #000, 1px 1px 2px #000, -1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000' }}>
        {text}
      </div>
    </div>}
    </>
  );
}
