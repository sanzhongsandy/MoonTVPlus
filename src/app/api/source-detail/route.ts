/* eslint-disable @typescript-eslint/no-explicit-any */

import { NextRequest, NextResponse } from 'next/server';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getAvailableApiSites, getCacheTime, getConfig } from '@/lib/config';
import { getDetailFromApiV2 } from '@/lib/downstream';
import { hasFeaturePermission } from '@/lib/permissions';
import {
  createQuarkNetdiskSession,
  getQuarkNetdiskSession,
  parseQuarkNetdiskId,
  refreshQuarkNetdiskSession,
} from '@/lib/netdisk/quark-session-cache';
import {
  LEGACY_QUARK_TEMP_SOURCE,
  NETDISK_QUARK_SOURCE,
  isNetdiskSource,
  normalizeNetdiskSource,
} from '@/lib/netdisk/source';
import {
  executeSavedSourceScript,
  normalizeScriptDetailResult,
  normalizeScriptSources,
  parseScriptSourceValue,
} from '@/lib/source-script';

export const runtime = 'nodejs';

/**
 * 网盘集标题：保留完整文件名（去掉常见视频扩展名），
 * 供前端选集按钮长按/右键查看全名；按钮短标签仍由前端从文件名提取集数。
 * `parsed` 仅用于排序，不再覆盖为「第N集」。
 */
function formatNetdiskEpisodeTitle(
  _parsed: {
    season?: number;
    episode?: number;
  },
  fallback: string
) {
  const name = (fallback || '').trim();
  if (!name) return fallback;
  // 去掉末尾视频扩展名，保留完整可读文件名
  return name.replace(
    /\.(mp4|mkv|ts|m2ts|avi|mov|wmv|flv|webm|m4v|rmvb|iso|mpg|mpeg|m3u8)$/i,
    ''
  );
}

/**
 * 根据 source 和 id 直接获取视频详情
 * 这个API专门用于play页面快速获取当前源的详情
 */
export async function GET(request: NextRequest) {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo || !authInfo.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');
  const sourceCode = normalizeNetdiskSource(searchParams.get('source'));
  const title = searchParams.get('title');
  const specialOnly = searchParams.get('special') === '1';

  if (!id || !sourceCode) {
    return NextResponse.json({ error: '缺少必要参数' }, { status: 400 });
  }

  if (isNetdiskSource(sourceCode)) {
    const allowed = await hasFeaturePermission(
      authInfo.username,
      'netdisk_temp_play'
    );
    if (!allowed) {
      return NextResponse.json(
        { error: '无权限使用临时播放' },
        { status: 403 }
      );
    }
  }

  const parsedScriptSource = parseScriptSourceValue(sourceCode);
  if (parsedScriptSource) {
    try {
      const sourcesExecution = await executeSavedSourceScript({
        key: parsedScriptSource.scriptKey,
        hook: 'getSources',
        payload: {},
      });
      const sources = normalizeScriptSources(sourcesExecution.result);
      const sourceInfo = sources.find(
        (item) => item.id === parsedScriptSource.sourceId
      ) || {
        id: parsedScriptSource.sourceId,
        name: parsedScriptSource.sourceId,
      };

      const detailExecution = await executeSavedSourceScript({
        key: parsedScriptSource.scriptKey,
        hook: 'detail',
        payload: {
          id,
          sourceId: parsedScriptSource.sourceId,
        },
      });

      const normalized = normalizeScriptDetailResult({
        source: sourceCode,
        scriptKey: parsedScriptSource.scriptKey,
        scriptName: detailExecution.meta?.name || parsedScriptSource.scriptKey,
        sourceId: parsedScriptSource.sourceId,
        sourceName: sourceInfo.name,
        detailId: id,
        result: detailExecution.result,
      });

      return NextResponse.json(normalized);
    } catch (error) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: 500 }
      );
    }
  }

  if (
    sourceCode === NETDISK_QUARK_SOURCE ||
    sourceCode === LEGACY_QUARK_TEMP_SOURCE
  ) {
    try {
      const config = await getConfig();
      const quarkConfig = config.NetDiskConfig?.Quark;
      if (!quarkConfig?.Enabled || !quarkConfig.Cookie) {
        throw new Error('夸克网盘未配置或未启用');
      }
      const { parseVideoFileName } = await import('@/lib/video-parser');

      let session =
        refreshQuarkNetdiskSession(id) || getQuarkNetdiskSession(id);
      if (!session) {
        const payload = parseQuarkNetdiskId(id);
        const { listQuarkShareVideos } = await import(
          '@/lib/netdisk/quark.client'
        );
        const result = await listQuarkShareVideos(
          payload.shareUrl,
          quarkConfig.Cookie,
          payload.passcode || ''
        );
        session = createQuarkNetdiskSession({
          title: title || result.title,
          shareUrl: payload.shareUrl,
          passcode: payload.passcode,
          shareId: result.shareId,
          shareToken: result.shareToken,
          files: result.files,
        });
      }
      if (!session) {
        throw new Error('夸克网盘播放信息恢复失败');
      }

      const quarkSession = session;
      const episodes = quarkSession.files
        .map((file, index) => {
          const parsed = parseVideoFileName(file.name);
          return {
            originalIndex: index,
            fileName: file.name,
            episode: parsed.episode || index + 1,
            title: formatNetdiskEpisodeTitle(parsed, file.name),
            isOVA: parsed.isOVA,
          };
        })
        .sort((a, b) => {
          if (a.isOVA && !b.isOVA) return 1;
          if (!a.isOVA && b.isOVA) return -1;
          return a.episode !== b.episode
            ? a.episode - b.episode
            : a.fileName.localeCompare(b.fileName);
        });

      return NextResponse.json({
        source: NETDISK_QUARK_SOURCE,
        source_name: '夸克网盘',
        id: quarkSession.id,
        title: title || quarkSession.title,
        poster: '',
        year: '',
        douban_id: 0,
        desc: `夸克网盘分享：${quarkSession.shareUrl}`,
        episodes: episodes.map(
          (ep) =>
            `/api/netdisk/quark/play?id=${encodeURIComponent(
              quarkSession.id
            )}&episodeIndex=${ep.originalIndex}`
        ),
        episodes_titles: episodes.map((ep) => ep.title),
        proxyMode: false,
      });
    } catch (error) {
      return NextResponse.json(
        { error: (error as Error).message },
        { status: 500 }
      );
    }
  }

  if (!/^[\w-]+$/.test(id)) {
    return NextResponse.json({ error: '无效的视频ID格式' }, { status: 400 });
  }

  // 对于其他采集源，直接按 id 获取详情。
  try {
    const apiSites = await getAvailableApiSites(authInfo.username, specialOnly);
    const apiSite = apiSites.find((site) => site.key === sourceCode);

    if (!apiSite) {
      return NextResponse.json({ error: '无效的API来源' }, { status: 400 });
    }

    const result = await getDetailFromApiV2(apiSite, id);

    // 添加 proxyMode 到返回结果
    const resultWithProxy = {
      ...result,
      proxyMode: apiSite.proxyMode || false,
    };

    const cacheTime = await getCacheTime();

    return NextResponse.json(resultWithProxy, {
      headers: {
        'Cache-Control': `public, max-age=${cacheTime}, s-maxage=${cacheTime}`,
        'CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        'Vercel-CDN-Cache-Control': `public, s-maxage=${cacheTime}`,
        'Netlify-Vary': 'query',
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: (error as Error).message },
      { status: 500 }
    );
  }
}
