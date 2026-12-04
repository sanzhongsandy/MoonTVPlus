export async function resolveLocalAlistPlayback(
  lazyUrl: string
): Promise<{ url: string; mediaType: 'file'; refresh14m: false } | null> {
  if (typeof window === 'undefined') return null;

  if (!lazyUrl.startsWith('/api/openlist/play?')) return null;

  const params = new URL(lazyUrl, window.location.origin).searchParams;
  const folder = params.get('folder');
  const fileName = params.get('fileName');

  if (!folder || !fileName) return null;
  if (folder !== '/Quark' && !folder.startsWith('/Quark/')) return null;

  const base = 'https://local.4u2x.com:5245';
  const path = `${folder.replace(/\/+$/, '')}/${fileName}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(`${base}/api/fs/get`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path,
        password: ''
      }),
      signal: controller.signal,
      credentials: 'omit'
    });

    if (!response.ok) return null;

    const result = await response.json();
    if (result.code !== 200 || !result.data) return null;

    const sign = result.data.sign;
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const url = `${base}/d${encodedPath}${sign ? `?sign=${encodeURIComponent(sign)}` : ''}`;

    return {
      url,
      mediaType: 'file',
      refresh14m: false
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
