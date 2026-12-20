export const FEATURE_PERMISSION_OPTIONS = [
  { key: 'private_library', label: '夸克', description: '夸克私人网盘访问' },
  { key: 'netdisk_transfer', label: '网盘转存', description: '夸克网盘转存' },
  { key: 'netdisk_temp_play', label: '临时播放', description: '网盘资源临时播放' },
  { key: 'music', label: '音乐', description: '音乐视听功能' },
  { key: 'books', label: '电子书馆', description: 'OPDS 电子书浏览、阅读与书架' },
] as const;

export type FeaturePermissionKey = (typeof FEATURE_PERMISSION_OPTIONS)[number]['key'];

export const ALL_FEATURE_PERMISSION_KEYS = FEATURE_PERMISSION_OPTIONS.map(
  (item) => item.key
) as FeaturePermissionKey[];

export function sanitizeFeaturePermissions(
  permissions?: string[] | null
): FeaturePermissionKey[] {
  if (!Array.isArray(permissions)) return [];
  const allowed = new Set<FeaturePermissionKey>(ALL_FEATURE_PERMISSION_KEYS);
  return Array.from(
    new Set(
      permissions.filter(
        (item): item is FeaturePermissionKey =>
          typeof item === 'string' && allowed.has(item as FeaturePermissionKey)
      )
    )
  );
}
