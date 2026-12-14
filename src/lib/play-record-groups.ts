import type { PlayRecord } from '@/lib/db.client';

export type GroupedPlayRecord = PlayRecord & { key: string; recordKeys: string[] };

// Preserve every source's resume position. Only presentation is grouped.
export function groupPlayRecords(records: Record<string, PlayRecord>): GroupedPlayRecord[] {
  const groups = new Map<string, GroupedPlayRecord>();
  const entries = Object.entries(records).sort((a,b)=>(b[1].save_time||0)-(a[1].save_time||0));
  for (const [key, record] of entries) {
    const source=key.slice(0,key.indexOf('+'));
    const title=(record.title||'').normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    const year=(record.year||'').trim();
    // Without reliable year/type or for individual cloud files, keep exact IDs.
    const canGroup=!!title && /^\d{4}$/.test(year) && Number.isFinite(record.total_episodes) && record.total_episodes>0
      && record.origin!=='live' && !!source && !/^(?:live_|quark|openlist|alist|emby|xiaoya)/i.test(source);
    const identity=canGroup
      ? JSON.stringify(['vod',title,year,record.total_episodes>1?'series':'movie',!!record.is_duanju])
      : JSON.stringify(['record',key]);
    const existing=groups.get(identity);
    if(existing) existing.recordKeys.push(key);
    else groups.set(identity,{...record,key,recordKeys:[key]});
  }
  return Array.from(groups.values());
}
