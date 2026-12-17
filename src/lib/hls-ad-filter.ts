/* Shared conservative HLS VOD ad-segment filter (4UTV V4.0). */
type MediaPart = { line: number; uri: string; seconds: number; directory: string };
type MediaGroup = { start: number; end: number; parts: MediaPart[]; ppvod?: boolean };
const PPVOD_MARKER = '# ppvod-ad-injected v1';

function mediaDirectory(uri: string): string {
  // The full VOD proxy rewrites every media URI to the same endpoint.
  // Recover the original directory before comparing movie and ad groups.
  // Only recognize our exact segment endpoint and a single HTTP(S) URL.
  if (/^(?:https?:\/\/[^/]+)?\/api\/proxy\/vod\/segment\?/i.test(uri)) {
    const matches = uri.match(/[?&]url=[^&#]*/g);
    if (!matches || matches.length !== 1) return '';
    try {
      const upstream = decodeURIComponent(matches[0].slice(5));
      if (!/^https?:\/\/[^/]+\/[^/]/i.test(upstream) ||
          /\/api\/proxy\/vod\/segment(?:[?#]|$)/i.test(upstream)) return '';
      uri = upstream;
    } catch {
      return '';
    }
  }
  // Compare path directories, not CDN hostnames (which may be mirrors).
  const path = uri.split(/[?#]/, 1)[0].replace(/^https?:\/\/[^/]+/i, '');
  return path.slice(0, path.lastIndexOf('/') + 1);
}

/** Infer only repeated, foreign-directory short groups surrounded by the
 * dominant movie directory. Never infer from duration/discontinuity alone. */
function markRepeatedForeignGroups(tags: string[], remove: Set<number>): void {
  const groups: MediaGroup[] = [{ start: 0, end: 0, parts: [] }];
  let ended = false;
  for (let i = 1; i < tags.length; i++) {
    const tag = tags[i];
    const current = groups[groups.length - 1];
    if (!tag) continue;
    if (ended) return;
    if (tag === '#EXT-X-ENDLIST') {
      current.end = i;
      ended = true;
      continue;
    }
    if (tag === PPVOD_MARKER) {
      // The observed PPVOD marker belongs to the immediately following splice.
      // Unknown comments/tags still fail closed.
      if (!current.parts.length || tags[i + 1] !== '#EXT-X-DISCONTINUITY') return;
      continue;
    }
    if (tag === '#EXT-X-DISCONTINUITY') {
      if (!current.parts.length) return;
      const ppvod = tags[i - 1] === PPVOD_MARKER;
      const start = ppvod ? i - 1 : i;
      current.end = start;
      groups.push({ start, end: 0, parts: [], ppvod });
      continue;
    }
    if (tag === '#EXT-X-KEY:METHOD=NONE') continue;
    if (groups.length === 1 && current.parts.length === 0 &&
        /^#EXT-X-(?:VERSION|TARGETDURATION|PLAYLIST-TYPE|MEDIA-SEQUENCE):/.test(tag)) continue;
    if (groups.length === 1 && current.parts.length === 0 &&
        tag === '#EXT-X-INDEPENDENT-SEGMENTS') continue;
    const match = /^#EXTINF:(\d+(?:\.\d+)?),/.exec(tag);
    const uri = tags[i + 1];
    if (!match || !uri || uri.startsWith('#')) return;
    const seconds = Number(match[1]);
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    current.parts.push({ line: i, uri, seconds, directory: mediaDirectory(uri) });
    i++;
  }
  if (!ended || groups.some(g => !g.parts.length)) return;
  const counts = new Map<string, number>();
  let total = 0;
  for (const g of groups) {
    for (const p of g.parts) {
      counts.set(p.directory, (counts.get(p.directory) || 0) + 1);
      total++;
    }
  }
  const main = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
  if (!main || main[1] < 20 || main[1] / total < 0.8) return;
  const mainDirectory = main[0];
  const isMain = (g: MediaGroup) => g.parts.every(p => p.directory === mainDirectory);
  const candidates = new Map<string, { group: MediaGroup; interior: boolean }[]>();
  for (let i = 1; i < groups.length; i++) {
    const g = groups[i];
    const directory = g.parts[0].directory;
    const duration = g.parts.reduce((sum, p) => sum + p.seconds, 0);
    const interior = i < groups.length - 1;
    if (g.parts.length < 2 || g.parts.length > 32 ||
        duration < 5 || duration > 90 || !directory ||
        // A bare-filename movie directory is only accepted for explicitly
        // marked PPVOD groups, never as new evidence for unmarked ads.
        (!mainDirectory && !g.ppvod) ||
        directory === mainDirectory ||
        directory.split('/').filter(Boolean).length < 2 ||
        !g.parts.every(p => p.directory === directory) ||
        !isMain(groups[i - 1]) ||
        (interior && !isMain(groups[i + 1]))) continue;
    // Keep marked and unmarked groups separate when matching repeats.
    // The full ordered URI and duration sequence must recur, not merely
    // similar file names or durations. Query strings remain part of identity.
    const fingerprint = JSON.stringify([!!g.ppvod, g.parts.map(p => [p.uri, p.seconds])]);
    const hits = candidates.get(fingerprint) || [];
    hits.push({ group: g, interior });
    candidates.set(fingerprint, hits);
  }
  for (const hits of Array.from(candidates.values())) {
    if (hits.length < 2 || !hits.some(h => h.interior)) continue;
    for (const { group } of hits) {
      // Remove the opening discontinuity and all ad-local tags/segments.
      // Keep the following original discontinuity, or ENDLIST for a tail ad.
      for (let i = group.start; i < group.end; i++) remove.add(i);
    }
  }
}

function stripLegacyAdSegments(content: string): string {
  const lines = content.split(/\r?\n/);
  const tags = lines.map(line => line.trim());
  // Only rewrite complete, simple VOD playlists. Never alter live, master,
  // encrypted, byte-range, fMP4, or timed-metadata playlists automatically.
  if (tags[0] !== '#EXTM3U' ||
      !tags.includes('#EXT-X-ENDLIST') ||
      tags.some(line => /^#EXT-X-(?:STREAM-INF|I-FRAME-STREAM-INF|MEDIA:|MAP:|BYTERANGE:|PART[:\-]|PRELOAD-HINT:|SKIP:|DATERANGE:|PROGRAM-DATE-TIME:|GAP(?:$|:)|DISCONTINUITY-SEQUENCE:)/.test(line) ||
        (line.startsWith('#EXT-X-KEY:') && line !== '#EXT-X-KEY:METHOD=NONE'))) return content;
  const cueOut = /^#EXT-X-CUE-OUT(?::|$)/;
  const cueIn = /^#EXT-X-CUE-IN(?::|$)/;
  const cueCont = /^#EXT-X-CUE-OUT-CONT(?::|$)/;
  const ranges: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < tags.length; i++) {
    if (cueOut.test(tags[i])) {
      if (start !== -1) return content;
      start = i;
    } else if (cueIn.test(tags[i])) {
      if (start === -1) return content;
      ranges.push([start, i]);
      start = -1;
    } else if (cueCont.test(tags[i]) && start === -1) return content;
  }
  if (start !== -1) return content;
  const isMediaUri = (line: string) => !!line && !line.startsWith('#');
  const isPair = (i: number) => i + 1 < tags.length && /^#EXTINF:\d+(?:\.\d+)?,/.test(tags[i]) && isMediaUri(tags[i + 1]);
  // Reject ambiguous ranges, including unknown tags or a split EXTINF/URI.
  const remove = new Set<number>();
  for (const [first, last] of ranges) {
    let count = 0;
    for (let i = first + 1; i < last; i++) {
      const line = tags[i];
      if (!line || cueCont.test(line) || line === '#EXT-X-DISCONTINUITY' || line === '#EXT-X-KEY:METHOD=NONE') continue;
      if (!isPair(i) || i + 1 >= last) return content;
      count++;
      i++;
    }
    if (!count) return content;
    for (let i = first; i <= last; i++) remove.add(i);
  }
  // Do not mix inferred and explicitly marked groups in the same pass.
  if (ranges.length === 0) markRepeatedForeignGroups(tags, remove);
  // Existing URL rules are retained for uncomplicated media pairs; no
  // guessing based on duration, filename numbering, or discontinuity alone.
  const keywords = ['sponsor', '/ad/', '/ads/', 'advert', 'advertisement', '/adjump', 'redtraffic'];
  for (let i = 0; i < tags.length - 1; i++) {
    if (!remove.has(i) && isPair(i) && keywords.some(word => tags[i + 1].toLowerCase().includes(word))) {
      remove.add(i);
      remove.add(i + 1);
    }
  }
  if (!remove.size) return content;
  if (!tags.some((line, i) => line.startsWith('#EXTINF:') && isPair(i) && !remove.has(i))) return content;
  const result: string[] = [];
  let gap = false;
  let previousMedia = false;
  let boundary = false;
  for (let i = 0; i < lines.length; i++) {
    if (remove.has(i)) {
      gap = true;
      if (tags[i] === '#EXT-X-DISCONTINUITY') boundary = true;
      continue;
    }
    if (tags[i] === '#EXT-X-DISCONTINUITY') {
      // Preserve source discontinuities outside removed ranges.
      result.push(lines[i]);
      boundary = true;
      continue;
    }
    if (tags[i].startsWith('#EXTINF:') && isPair(i)) {
      if (gap && previousMedia && !result.slice(-3).some(line => line.trim() === '#EXT-X-DISCONTINUITY')) {
        // Keep a single splice boundary when the ad contained one, or when
        // removal creates a jump between two original media segments.
        if (boundary || gap) result.push('#EXT-X-DISCONTINUITY');
      }
      result.push(lines[i], lines[i + 1]);
      i++;
      previousMedia = true;
      gap = false;
      boundary = false;
      continue;
    }
    result.push(lines[i]);
  }
  return result.join(content.includes('\r\n') ? '\r\n' : '\n');
}


type SegmentInfo = { dir: string; host: string; path: string; identity: string };
type V4Part = {
  tag: string; uri: string; seconds: number; info: SegmentInfo; key: string;
  groupId: number; cue: boolean; remove: boolean; index: number;
};
type V4Group = { parts: V4Part[]; ppvod: boolean };
type V4Candidate = { g: V4Group; interior: boolean };

// Conservative extension for explicit-IV AES-128 and new ad URL indicators.
// Reject unsupported tags rather than risking changes to stateful HLS metadata.
function stripV4Segments(original: string): string {
  try {
    const lines = original.split(/\r?\n/).map(x => x.trim());
    if (lines[0] !== '#EXTM3U') return original;
    const header = [lines[0]];
    const parts: V4Part[] = [], groups: V4Group[] = [];
    let group: V4Part[] = [];
    let groupId = 0, key = '', cue = false;
    let cueCount = 0, marked = false, markerPending = false, ended = false;
    let disc = false;
    const sum = (a: V4Part[]) => a.reduce((n, p) => n + p.seconds, 0);
    const clear = (k: string) => !k || k === '#EXT-X-KEY:METHOD=NONE';
    // Accept attribute order variations, but only identity keys with explicit IVs.
    function supportedKey(k: string): boolean {
      if (clear(k)) return true;
      const body = k.slice('#EXT-X-KEY:'.length);
      const fields = body.match(/(?:[A-Z-]+=(?:"[^"]*"|[^,]+))(?:,|$)/g);
      if (!fields || fields.join('') !== body || body.endsWith(',')) return false;
      const attributes = new Map<string, string>();
      for (const field of fields) {
        const pair = field.replace(/,$/, '');
        const equals = pair.indexOf('=');
        const name = pair.slice(0, equals);
        if (attributes.has(name) || !['METHOD', 'URI', 'IV', 'KEYFORMAT'].includes(name)) return false;
        attributes.set(name, pair.slice(equals + 1));
      }
      return attributes.get('METHOD') === 'AES-128' &&
        /^"[^"\r\n]+"$/.test(attributes.get('URI') || '') &&
        /^0x[0-9a-f]{32}$/i.test(attributes.get('IV') || '') &&
        (!attributes.has('KEYFORMAT') || attributes.get('KEYFORMAT') === '"identity"');
    }
    function urlInfo(uri: string): SegmentInfo {
      let u = new URL(uri, 'https://relative.invalid/');
      if (['/api/proxy/vod/segment','/api/proxy/segment'].includes(u.pathname)) {
        const a = u.searchParams.getAll('url');
        if (a.length !== 1 || !/^https?:\/\//i.test(a[0])) throw Error('proxy');
        u = new URL(a[0]);
        if (u.pathname.startsWith('/api/proxy/')) throw Error('nested proxy');
      }
      if (!/^https?:$/.test(u.protocol)) throw Error('URI');
      // Bare relative names have no known directory; do not infer one.
      const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
      return { dir: dir === '/' ? '' : dir, host: u.hostname,
        path: u.pathname, identity: uri };
    }
    const adPath = /(?:^|\/)(?:ad|ads|adverts?|advertisements?|adserver|ad-server|adjump|advideo|adclip|preroll|midroll|postroll|guanggao|ggvideo|ggclip|sponsor|sponsored|ad_segment|ad_insert|ad_break|redtraffic)(?:\/|[-_.]|$)/i;
    const adHosts = ['doubleclick.net','googlesyndication.com','redtraffic.net','adservice.google.com'];
    const explicit = (p: V4Part) => adPath.test(p.info.path) || adHosts.some(h =>
      p.info.host === h || p.info.host.endsWith('.' + h));
    function closeGroup() {
      if (!group.length) throw Error('empty group');
      groups.push({parts: group, ppvod: marked});
      group = []; marked = false;
    }
    for (let i = 1; i < lines.length; i++) {
      const l = lines[i];
      if (!l) continue;
      if (ended) return original;
      if (markerPending && l !== '#EXT-X-DISCONTINUITY') return original;
      if (l === '#EXT-X-ENDLIST') {
        if (cue || markerPending || !group.length) return original;
        closeGroup(); ended = true; continue;
      }
      if (l === '# ppvod-ad-injected v1' || l === '#ppvod-ad-injected v1') {
        if (!group.length || markerPending) return original;
        markerPending = true; continue;
      }
      if (l === '#EXT-X-DISCONTINUITY') {
        if (!group.length) return original;
        closeGroup(); groupId++; disc = true;
        marked = markerPending; markerPending = false; continue;
      }
      if (/^#EXT-X-CUE-OUT(?::|$)/.test(l)) {
        if (cue) return original;
        cue = true; cueCount = 0; continue;
      }
      if (/^#EXT-X-CUE-OUT-CONT(?::|$)/.test(l)) {
        if (!cue) return original; continue;
      }
      if (/^#EXT-X-CUE-IN(?::|$)/.test(l)) {
        if (!cue || !cueCount) return original;
        cue = false; continue;
      }
      if (l.startsWith('#EXT-X-KEY:')) {
        // Only identity AES-128 with explicit 128-bit IV; no implicit IV.
        if (!supportedKey(l)) return original;
        key = l; continue;
      }
      if (!parts.length && !cue && !disc &&
          (/^#EXT-X-(?:VERSION|TARGETDURATION|PLAYLIST-TYPE|MEDIA-SEQUENCE):/.test(l) ||
           l === '#EXT-X-INDEPENDENT-SEGMENTS')) {
        if (l.startsWith('#EXT-X-PLAYLIST-TYPE:') && l !== '#EXT-X-PLAYLIST-TYPE:VOD') return original;
        header.push(l); continue;
      }
      const m = /^#EXTINF:(\d+(?:\.\d+)?),/.exec(l);
      if (!m || !lines[i+1] || lines[i+1].startsWith('#')) return original;
      const seconds = Number(m[1]);
      if (!Number.isFinite(seconds) || seconds <= 0) return original;
      const uri = lines[++i], info = urlInfo(uri);
      const p: V4Part = {tag:l,uri,seconds,info,key,groupId,cue,remove:false,index:parts.length};
      if (cue) cueCount++;
      parts.push(p); group.push(p); disc = false;
    }
    if (!ended || parts.length < 5) return original;
    const total = sum(parts);
    if (total < 180) return original;

    // 1) Paired CUE and explicit URL markers.
    for (const p of parts) p.remove = p.cue || explicit(p);

    // 2) Repeated short foreign-directory groups (AdGuard 1.1/1.2 + AES).
    const dirs = new Map<string, number>();
    for (const p of parts) dirs.set(p.info.dir, (dirs.get(p.info.dir)||0)+p.seconds);
    const top = Array.from(dirs.entries()).sort((a,b)=>b[1]-a[1])[0];
    const mainDir = top[0], mainDuration = top[1];
    const mainParts = parts.filter(p => p.info.dir === mainDir);
    const mainAES = sum(mainParts.filter(p => !clear(p.key))) / mainDuration >= 0.9;
    const mainClear = parts.every(p => clear(p.key));
    const isMain = (g: V4Group) => g.parts.every(p => p.info.dir === mainDir);
    const candidates = new Map<string, V4Candidate[]>();
    if (mainDuration / total >= 0.8 && mainParts.length >= 20) {
      for (let i = 0; i < groups.length; i++) {
        const g = groups[i], a = g.parts, dir = a[0].info.dir;
        const duration = sum(a), interior = i > 0 && i < groups.length-1;
        if (a.length < 2 || a.length > 32 || duration < 5 || duration > 90 ||
            !dir || dir === mainDir || (!mainDir && !g.ppvod) ||
            dir.split('/').filter(Boolean).length < 2 ||
            !a.every(p => p.info.dir === dir && clear(p.key)) ||
            !(mainAES || mainClear) ||
            (i > 0 && !isMain(groups[i-1])) ||
            (i < groups.length-1 && !isMain(groups[i+1]))) continue;
        const fp = JSON.stringify([g.ppvod, a.map(p => [p.info.identity,p.seconds])]);
        const hits = candidates.get(fp) || [];
        hits.push({g,interior}); candidates.set(fp,hits);
      }
    }
    for (const hits of Array.from(candidates.values())) {
      if (hits.length >= 2 && hits.some(h => h.interior))
        for (const h of hits) for (const p of h.g.parts) p.remove = true;
    }

    // Do not discard unresolved PPVOD comments when rebuilding.
    if (groups.some(g => g.ppvod && !g.parts.every(p=>p.remove))) return original;
    const removed = parts.filter(p=>p.remove);
    const seconds = sum(removed);
    if (!removed.length || seconds / total > 0.15 ||
        parts.length - removed.length < 5) return original;

    // 3) Restore original effective AES keys, IV and splice boundaries.
    const out = header.slice();
    let previous: V4Part | null = null;
    let activeKey = '';
    for (const p of parts) {
      if (p.remove) continue;
      if (previous && (p.groupId !== previous.groupId ||
          partsIndexGap(previous,p))) out.push('#EXT-X-DISCONTINUITY');
      if (p.key !== activeKey) {
        if (p.key) out.push(p.key);
        else if (activeKey) out.push('#EXT-X-KEY:METHOD=NONE');
        activeKey = p.key;
      }
      out.push(p.tag,p.uri); previous = p;
    }
    function partsIndexGap(a: V4Part,b: V4Part) { return b.index !== a.index + 1; }
    out.push('#EXT-X-ENDLIST');
    const newline = original.includes('\r\n') ? '\r\n' : '\n';
    return out.join(newline) + newline;
  } catch { return original; }
}


/**
 * Shared entry point for HLS.js and both filtering proxies.
 * Keep the original AdGuard 1.0–1.2 behavior on unencrypted VOD, then apply
 * the conservative extension. Encrypted playlists never enter legacy rules:
 * sequence-derived IVs and unsupported key formats must remain untouched.
 */
export function stripAdSegments(content: string): string {
  const hasEncryption = content.split(/\r?\n/).some(line =>
    line.trim().startsWith('#EXT-X-KEY:') && line.trim() !== '#EXT-X-KEY:METHOD=NONE'
  );
  if (hasEncryption) return stripV4Segments(content);
  const legacy = stripLegacyAdSegments(content);
  return stripV4Segments(legacy);
}
