import { NextRequest, NextResponse } from 'next/server';
import { cache } from 'react';

import { getAuthInfoFromCookie } from '@/lib/auth';
import { getConfig } from '@/lib/config';
import { db } from '@/lib/db';
import {
  ALL_FEATURE_PERMISSION_KEYS,
  type FeaturePermissionKey,
  sanitizeFeaturePermissions,
} from '@/lib/feature-permissions';

export type FeatureAccessMap = Record<FeaturePermissionKey, boolean>;
const retiredPermissions = new Set<FeaturePermissionKey>(['music','books']);

export function createEmptyFeatureAccessMap(): FeatureAccessMap {
  return ALL_FEATURE_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = false;
    return acc;
  }, {} as FeatureAccessMap);
}

function createFullFeatureAccessMap(username: string): FeatureAccessMap {
  return ALL_FEATURE_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = !retiredPermissions.has(key) && (key !== 'private_library' || username === process.env.USERNAME);
    return acc;
  }, {} as FeatureAccessMap);
}

function isPrivilegedRole(role?: string) {
  return role === 'owner' || role === 'admin';
}

async function getUserFeatureAccessMap(username: string): Promise<FeatureAccessMap> {
  if (username === process.env.USERNAME) return createFullFeatureAccessMap(username);
  const storageType = process.env.NEXT_PUBLIC_STORAGE_TYPE || 'localstorage';
  if (storageType === 'localstorage') {
    return createFullFeatureAccessMap(username);
  }

  const userInfo = await db.getUserInfoV2(username);
  if (!userInfo || userInfo.banned) {
    return createEmptyFeatureAccessMap();
  }

  if (username === process.env.USERNAME || isPrivilegedRole(userInfo.role)) {
    return createFullFeatureAccessMap(username);
  }

  const config = await getConfig();
  const tags = Array.isArray(userInfo.tags) ? userInfo.tags : [];

  // 兼容旧用户：未分配用户组时，默认拥有全部功能权限
  if (tags.length === 0) {
    return createFullFeatureAccessMap(username);
  }

  const allowedPermissions = new Set<FeaturePermissionKey>();

  tags.forEach((tagName) => {
    const group = config.UserConfig.Tags?.find((item) => item.name === tagName);
    sanitizeFeaturePermissions(group?.permissions).forEach((permission) =>
      allowedPermissions.add(permission)
    );
  });

  return ALL_FEATURE_PERMISSION_KEYS.reduce((acc, key) => {
    acc[key] = key !== 'private_library' && !retiredPermissions.has(key) && allowedPermissions.has(key);
    return acc;
  }, {} as FeatureAccessMap);
}

export const getUserFeatureAccess = cache(async function(username?: string | null): Promise<FeatureAccessMap> {
  if (!username) return createEmptyFeatureAccessMap();
  try {
    return await getUserFeatureAccessMap(username);
  } catch (error) {
    console.error('[Permissions] Failed to load feature access:', error);
    return username === process.env.USERNAME
      ? createFullFeatureAccessMap(username)
      : createEmptyFeatureAccessMap();
  }
});

export async function hasFeaturePermission(
  username: string,
  permission: FeaturePermissionKey
): Promise<boolean> {
  const accessMap = await getUserFeatureAccessMap(username);
  return accessMap[permission] === true;
}

export async function requireFeaturePermission(
  request: NextRequest,
  permission: FeaturePermissionKey,
  errorMessage = '无权限访问该功能'
): Promise<{ username: string } | NextResponse> {
  const authInfo = getAuthInfoFromCookie(request);
  if (!authInfo?.username) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const allowed = await hasFeaturePermission(authInfo.username, permission);
  if (!allowed) {
    return NextResponse.json({ error: errorMessage }, { status: 403 });
  }

  return { username: authInfo.username };
}
