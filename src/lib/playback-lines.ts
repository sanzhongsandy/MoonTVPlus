export const MAX_MULTI_LINE_SOURCES = 10;
export const MAX_TEST_LINES = 5;

export interface PlaybackLine {
  /** 线路名，即 /api/play 的 flag */
  name: string;
  /** 该线路的剧集标识（/api/play 的 id） */
  episodes: string[];
  /** 该线路的剧集名 */
  episodes_titles: string[];
}

export function normalizePlaybackLines(
  lines: PlaybackLine[] | undefined
): PlaybackLine[] {
  if (!Array.isArray(lines)) return [];
  return lines.filter(
    (line) => line && typeof line.name === 'string' && Array.isArray(line.episodes)
  );
}

/** 按序号保持切线路时的集号；线路集数不够时落到最后一集 */
export function resolveEpisodeIndexForLine(
  episodeCount: number,
  currentIndex: number
): number {
  if (episodeCount <= 0) return 0;
  if (currentIndex < 0) return 0;
  return Math.min(currentIndex, episodeCount - 1);
}

/**
 * 从备注里猜集数（"全80集"、"更新至25集"、"更新到第12话"）。
 *
 * 某些源搜索阶段的 episodes 为空，
 * 搜索结果卡片只能靠备注显示集数，否则聚合卡上永远是 0 集。
 */
export function parsePlaybackEpisodeCount(remarks?: string): number {
  const text = String(remarks || '').trim();
  if (!text) return 0;
  let max = 0;
  const pattern = /(\d{1,4})\s*(?:集|话|期)/g;
  let matched: RegExpExecArray | null;
  while ((matched = pattern.exec(text)) !== null) {
    const count = Number(matched[1]);
    if (count > max && count < 10000) max = count;
  }
  return max;
}

/**
 * 测速结果 key。
 *
 * 多线路源中，同一条线路才有可比性，
 * 所以 key 里带上线路名；其他源保持原来的「源-id」不变。
 */
export function buildSourceTestKey(
  source: string,
  id: string,
  line?: string
): string {
  return line ? `${source}-${id}#${line}` : `${source}-${id}`;
}

/** 取某个源的线路列表 */
export function getPlaybackLines(source: {
  source?: string;
  lines?: PlaybackLine[];
}): PlaybackLine[] {
  return normalizePlaybackLines(source.lines);
}

/** 取某个源当前生效的线路（无 lines 时返回 undefined） */
export function getActivePlaybackLine(source: {
  source?: string;
  lines?: PlaybackLine[];
  activeLine?: string;
}): PlaybackLine | undefined {
  const lines = getPlaybackLines(source);
  if (lines.length === 0) return undefined;
  if (source.activeLine) {
    const matched = lines.find((line) => line.name === source.activeLine);
    if (matched) return matched;
  }
  return lines[0];
}
