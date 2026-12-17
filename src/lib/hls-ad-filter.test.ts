import { stripAdSegments } from './hls-ad-filter';

const sample = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:5.006256,\nindexBfCcDc5g54C37fF4.png\n#EXT-X-DISCONTINUITY\n#EXT-X-KEY:METHOD=NONE\n#EXT-X-CUE-OUT:DURATION=17.578\n#EXTINF:7.933333,\n/stream/6afe98178988f1cd78505321/index0.ts\n#EXTINF:8.333333,\n/stream/6afe98178988f1cd78505321/index1.ts\n#EXTINF:1.300000,\n/stream/6afe98178988f1cd78505321/index2.ts\n#EXT-X-DISCONTINUITY\n#EXT-X-CUE-IN\n#EXTINF:5.006256,\nindex5eaDG78cc0ca6aFa.png\n#EXT-X-ENDLIST\n";
const expected = "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:5.006256,\nindexBfCcDc5g54C37fF4.png\n#EXT-X-DISCONTINUITY\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:5.006256,\nindex5eaDG78cc0ca6aFa.png\n#EXT-X-ENDLIST\n";

test('removes three cue-marked ad segments and preserves the splice boundary', () => expect(stripAdSegments(sample)).toBe(expected));
test('is idempotent and preserves normal discontinuities', () => expect(stripAdSegments(expected)).toBe(expected));
test.each([
  sample.replace('#EXT-X-CUE-IN\n', ''),
  sample.replace('#EXT-X-ENDLIST\n', ''),
  sample.replace('METHOD=NONE', 'METHOD=AES-128,URI="key"'),
  sample.replace('#EXTINF:7.933333,', '#EXT-X-UNKNOWN:1\n#EXTINF:7.933333,'),
])('preserves unsupported or ambiguous playlists', (playlist) => expect(stripAdSegments(playlist)).toBe(playlist));


describe('AdGuard 1.1 repeated foreign-directory groups', () => {
  const header = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MEDIA-SEQUENCE:0\n';
  const movie = (group: string) => Array.from({ length: 40 }, (_, i) =>
    '#EXTINF:2,\nhttps://movie.example/20261203/D3dFrega/1189kb/hls/' + group + '-' + i + '.ts\n'
  ).join('');
  const ad = '#EXT-X-DISCONTINUITY\n#EXT-X-KEY:METHOD=NONE\n' +
    [3, 3, 5, 3, 3, 0.64].map((s, i) =>
      '#EXTINF:' + s + ',\n/20261119/VD50zTBF/10069kb/hls/ad' + i + '.ts\n'
    ).join('');
  const boundary = '#EXT-X-DISCONTINUITY\n';
  const end = '#EXT-X-ENDLIST\n';
  const sample = header + movie('a') + ad + boundary + movie('b') + ad + boundary + movie('c') + ad + end;
  const expected = header + movie('a') + boundary + movie('b') + boundary + movie('c') + end;
  const single = header + movie('a') + ad + boundary + movie('b') + end;
  const ordinary = header + movie('a') + boundary + movie('b') + end;
  const sameDirectory = sample.replaceAll('/20261119/VD50zTBF/10069kb/hls/', '/20261203/D3dFrega/1189kb/hls/');

  test('removes all three identical ad groups including the tail, retaining splice boundaries', () => {
    expect(stripAdSegments(sample)).toBe(expected);
    expect(stripAdSegments(expected)).toBe(expected);
  });

  test('preserves a single foreign-directory insert', () => expect(stripAdSegments(single)).toBe(single));
  test('preserves ordinary discontinuities', () => expect(stripAdSegments(ordinary)).toBe(ordinary));
  test('preserves repeated same-directory content', () => expect(stripAdSegments(sameDirectory)).toBe(sameDirectory));
  test('preserves groups when URI identities differ', () => {
    const other = ad.replaceAll('/ad', '/different');
    const distinct = header + movie('a') + ad + boundary + movie('b') + other + end;
    expect(stripAdSegments(distinct)).toBe(distinct);
  });
  test('preserves playlists with unsupported tags or encryption', () => {
    for (const playlist of [
      sample.replace(end, ''),
      sample.replace('METHOD=NONE', 'METHOD=AES-128,URI="key"'),
      sample.replace('#EXTINF:3,', '#EXT-X-UNKNOWN:1\n#EXTINF:3,'),
    ]) expect(stripAdSegments(playlist)).toBe(playlist);
  });
});


describe('AdGuard 1.2 PPVOD injected groups', () => {
  const head = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:8\n#EXT-X-MEDIA-SEQUENCE:0\n';
  const end = '#EXT-X-ENDLIST\n';
  const disc = '#EXT-X-DISCONTINUITY\n';
  const marker = '# ppvod-ad-injected v1\n';
  const movie = (prefix: string) => Array.from({ length: 40 }, (_, i) =>
    '#EXTINF:4.000000,\n' + prefix + i + '.ts\n'
  ).join('');
  const ad = marker + disc + [4, 4, 4, 4, 4, 4, 1.76].map((s, i) =>
    '#EXTINF:' + s + ',\n/20261003/84_9109598f/2000k/hls/ad' + i + '.ts\n'
  ).join('');
  const sample = head + movie('a') + ad + disc + movie('b') + ad + disc + movie('c') + end;
  const expected = head + movie('a') + disc + movie('b') + disc + movie('c') + end;
  const absolute = (playlist: string) => playlist.replace(/^(?!#)(\S+\.ts)$/gm, (_, uri) =>
    'https://example.test' + (uri.startsWith('/') ? uri : '/20261203/main/2000k/hls/' + uri)
  );
  test('removes marked repeated groups for relative and absolute movie URLs', () => {
    expect(stripAdSegments(sample)).toBe(expected);
    expect(stripAdSegments(absolute(sample))).toBe(absolute(expected));
    expect(stripAdSegments(expected)).toBe(expected);
  });
  test('distinguishes upstream directories even after full VOD proxy rewriting', () => {
    const wrap = (playlist: string, origin: string) =>
      absolute(playlist).replace(/^(https:\/\/[^\n]+)$/gm, (_, uri) =>
        origin + '/api/proxy/vod/segment?url=' + encodeURIComponent(uri) + '&source=cj.lzcaiji.com'
      );
    for (const origin of ['https://tv.example', '']) {
      const filtered = wrap(expected, origin);
      expect(stripAdSegments(wrap(sample, origin))).toBe(filtered);
      expect(stripAdSegments(filtered)).toBe(filtered);
      const single = wrap(head + movie('a') + ad + disc + movie('b') + end, origin);
      expect(stripAdSegments(single)).toBe(single);
    }
  });
  test('preserves isolated, unmarked-relative, malformed, or live playlists', () => {
    for (const playlist of [
      head + movie('a') + ad + disc + movie('b') + end,
      sample.split(marker).join(''),
      sample.replace(marker, marker + '# unknown\n'),
      sample.replace(end, ''),
    ]) expect(stripAdSegments(playlist)).toBe(playlist);
  });
});


describe('AdGuard 4.0 shared explicit-IV AES filter', () => {
  const head = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXT-X-PLAYLIST-TYPE:VOD\n#EXT-X-MEDIA-SEQUENCE:0\n';
  const end = '#EXT-X-ENDLIST\n';
  const disc = '#EXT-X-DISCONTINUITY\n';
  const iv = '0x00000000000000000000000000000000';
  const key = '#EXT-X-KEY:METHOD=AES-128,URI="/movie/2026/key.key",IV=' + iv + '\n';
  const otherKey = '#EXT-X-KEY:IV=' + iv + ',URI="/movie/2026/other.key",METHOD=AES-128\n';
  const clear = '#EXT-X-KEY:METHOD=NONE\n';
  const movie = (prefix: string) => Array.from({ length: 60 }, (_, i) =>
    '#EXTINF:2,\n/movie/2026/' + prefix + i + '.ts\n'
  ).join('');
  const ad = [5, 5, 5, 2.567].map((s, i) =>
    '#EXTINF:' + s + ',\n/insert/2026/x' + i + '.ts\n'
  ).join('');
  const input = head + key + movie('a') + disc + clear + ad +
    disc + key + movie('b') + disc + clear + ad +
    disc + otherKey + movie('c') + disc + clear + ad + end;
  const expected = head + key + movie('a') + disc + movie('b') +
    disc + otherKey + movie('c') + end;

  test('removes identical clear groups inside and at the tail of encrypted content', () => {
    expect(stripAdSegments(input)).toBe(expected);
    expect(stripAdSegments(expected)).toBe(expected);
  });

  test('keeps implicit IV and non-identity or duplicate key attributes untouched', () => {
    for (const playlist of [
      input.replaceAll(',IV=' + iv, ''),
      input.replaceAll('METHOD=AES-128', 'METHOD=SAMPLE-AES'),
      input.replaceAll('METHOD=AES-128', 'METHOD=AES-128,KEYFORMAT="other"'),
      input.replaceAll('METHOD=AES-128', 'METHOD=AES-128,METHOD=AES-128'),
      input.replaceAll('METHOD=AES-128', 'METHOD=AES-128,KEYFORMATVERSIONS="1"'),
    ]) expect(stripAdSegments(playlist)).toBe(playlist);
  });

  test('preserves clear segments that occur only once or differ by query identity', () => {
    const single = head + key + movie('a') + disc + clear + ad + disc + key + movie('b') + end;
    expect(stripAdSegments(single)).toBe(single);
    const distinct = single.replace(end, disc + clear + ad.replace('x0.ts', 'x0.ts?token=other') + end);
    expect(stripAdSegments(distinct)).toBe(distinct);
  });

  test('recognizes full-proxy segment URLs without rewriting remaining URLs', () => {
    const wrap = (s: string) => s.replace(/^\/[^\n]+\.ts$/gm, uri =>
      '/api/proxy/vod/segment?url=' + encodeURIComponent('https://cdn.example' + uri));
    expect(stripAdSegments(wrap(input))).toBe(wrap(expected));
  });

  test('leaves live, master, timed metadata, fMP4 and byte range playlists unchanged', () => {
    for (const s of [
      input.replace(end, ''),
      '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nchild.m3u8\n',
      input.replace(disc, '#EXT-X-DATERANGE:ID="x"\n' + disc),
      input.replace(disc, '#EXT-X-MAP:URI="init.mp4"\n' + disc),
      input.replace(disc, '#EXT-X-BYTERANGE:10@0\n' + disc),
      input.replace(disc, '#EXT-X-DISCONTINUITY-SEQUENCE:3\n' + disc),
      input.replace(disc, '#EXT-X-UNKNOWN:1\n' + disc),
    ]) expect(stripAdSegments(s)).toBe(s);
  });

  test('new ad-domain and path indicators work on clear or explicit-IV content', () => {
    const a = '#EXTINF:4,\nhttps://sub.doubleclick.net/clip.ts\n';
    const b = '#EXTINF:4,\n/midroll/clip.ts\n';
    for (const k of ['', key]) {
      const s = head + k + movie('a') + a + b + movie('b') + end;
      expect(stripAdSegments(s)).toBe(head + k + movie('a') + disc + movie('b') + end);
    }
  });

  test('caps newly inferred deletions at fifteen percent of duration', () => {
    const large = Array.from({ length: 50 }, (_, i) =>
      '#EXTINF:4,\n/midroll/' + i + '.ts\n').join('');
    const s = head + key + movie('a') + large + movie('b') + end;
    expect(stripAdSegments(s)).toBe(s);
  });

  test('preserves CRLF and paired CUE splices with explicit IVs', () => {
    const s = head + key + movie('a') + disc + clear +
      '#EXT-X-CUE-OUT:DURATION=17.567\n' + ad + disc +
      '#EXT-X-CUE-IN\n' + key + movie('b') + end;
    const want = head + key + movie('a') + disc + movie('b') + end;
    expect(stripAdSegments(s.replaceAll('\n', '\r\n'))).toBe(want.replaceAll('\n', '\r\n'));
    const unpaired = s.replace('#EXT-X-CUE-IN\n', '');
    expect(stripAdSegments(unpaired)).toBe(unpaired);
  });
});
