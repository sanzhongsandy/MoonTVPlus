import type { AdminConfig } from './admin.types';
import { isRetiredSourceKey } from './retired-source';

/** 普通影视源按管理面板的排序返回。 */
export function getAdminVideoSources(config: AdminConfig | null): AdminConfig['SourceConfig'] {
  if (!config) return [];
  const order = new Map((config.VideoSourceOrder || []).map((key, index) => [key, index]));
  return [...(config.SourceConfig || [])].filter(source => !isRetiredSourceKey(source.key)).sort(
    (a, b) => (order.get(a.key) ?? Number.MAX_SAFE_INTEGER) - (order.get(b.key) ?? Number.MAX_SAFE_INTEGER)
  );
}

export function getAdminVideoSourceKeys(config: AdminConfig): Set<string> {
  return new Set(getAdminVideoSources(config).map(source => source.key));
}

export function setAdminVideoSourceOrder(config: AdminConfig, order: string[]) {
  config.VideoSourceOrder = Array.from(new Set(order));
  const positions = new Map(config.VideoSourceOrder.map((key, index) => [key, index]));
  const position = (key: string) => positions.get(key) ?? Number.MAX_SAFE_INTEGER;
  config.SourceConfig.sort((a, b) => position(a.key) - position(b.key));
}
