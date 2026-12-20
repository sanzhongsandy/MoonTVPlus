/* eslint-disable @typescript-eslint/no-explicit-any */

// 用户信息缓存
interface CachedUserInfo {
  role: 'owner' | 'admin' | 'user';
  banned: boolean;
  tags?: string[];
  oidcSub?: string;
  enabledApis?: string[];
  created_at: number;
  playrecord_migrated?: boolean;
  favorite_migrated?: boolean;
  skip_migrated?: boolean;
  last_movie_request_time?: number;
  email?: string;
  emailNotifications?: boolean;
  cachedAt: number;
}

type UserInfo = Omit<CachedUserInfo, 'cachedAt'>;

class UserInfoCache {
  private cache: Map<string, CachedUserInfo> = new Map();
  private pending = new Map<string, Promise<UserInfo | null>>();
  private readonly TTL = 30 * 1000; // Keep permission changes bounded.

  get(username: string): CachedUserInfo | null {
    const cached = this.cache.get(username);
    if (!cached) return null;

    // 检查是否过期
    if (Date.now() - cached.cachedAt > this.TTL) {
      this.cache.delete(username);
      return null;
    }

    return cached;
  }

  // Coalesce concurrent cold reads without extending the existing permission TTL.
  async getOrLoad(username: string, load: () => Promise<UserInfo | null>): Promise<UserInfo | null> {
    const cached = this.get(username);
    if (cached) return cached;
    const existing = this.pending.get(username);
    if (existing) return existing;

    const task = Promise.resolve().then(load);
    this.pending.set(username, task);
    try {
      const info = await task;
      // A concurrent admin update/delete invalidates in-flight reads as well.
      if (info && this.pending.get(username) === task) this.set(username, info);
      return info;
    } finally {
      if (this.pending.get(username) === task) this.pending.delete(username);
    }
  }

  set(username: string, userInfo: UserInfo): void {
    if(this.cache.size>=256&&!this.cache.has(username)){const first=this.cache.keys().next().value;if(first!==undefined)this.cache.delete(first);}
    this.cache.set(username, {
      ...userInfo,
      cachedAt: Date.now(),
    });
  }

  delete(username: string): void {
    this.cache.delete(username);
    this.pending.delete(username);
  }

  clear(): void {
    this.cache.clear();
    this.pending.clear();
  }

  // 清理过期的缓存
  cleanup(): void {
    const now = Date.now();
    const entries = Array.from(this.cache.entries());
    for (const [username, cached] of entries) {
      if (now - cached.cachedAt > this.TTL) {
        this.cache.delete(username);
      }
    }
  }
}

// 站长存在状态缓存
class OwnerExistenceCache {
  private cache: Map<string, { exists: boolean; cachedAt: number }> = new Map();
  private readonly TTL = 10 * 60 * 1000; // 10分钟过期

  get(ownerUsername: string): boolean | null {
    const cached = this.cache.get(ownerUsername);
    if (!cached) return null;

    // 检查是否过期
    if (Date.now() - cached.cachedAt > this.TTL) {
      this.cache.delete(ownerUsername);
      return null;
    }

    return cached.exists;
  }

  set(ownerUsername: string, exists: boolean): void {
    if (this.cache.size >= 16 && !this.cache.has(ownerUsername)) {
      const first = this.cache.keys().next().value;
      if (first !== undefined) this.cache.delete(first);
    }
    this.cache.set(ownerUsername, {
      exists,
      cachedAt: Date.now(),
    });
  }

  delete(ownerUsername: string): void {
    this.cache.delete(ownerUsername);
  }

  clear(): void {
    this.cache.clear();
  }

  // 清理过期的缓存
  cleanup(): void {
    const now = Date.now();
    const entries = Array.from(this.cache.entries());
    for (const [username, cached] of entries) {
      if (now - cached.cachedAt > this.TTL) {
        this.cache.delete(username);
      }
    }
  }
}

// 全局单例
const globalKey = Symbol.for('__MOONTV_USER_INFO_CACHE__');
let _userInfoCache: UserInfoCache | undefined = (global as any)[globalKey];

if (!_userInfoCache) {
  _userInfoCache = new UserInfoCache();
  (global as any)[globalKey] = _userInfoCache;

}

export const userInfoCache = _userInfoCache as UserInfoCache;

const ownerExistenceGlobalKey = Symbol.for('__MOONTV_OWNER_EXISTENCE_CACHE__');
let _ownerExistenceCache: OwnerExistenceCache | undefined = (global as any)[ownerExistenceGlobalKey];

if (!_ownerExistenceCache) {
  _ownerExistenceCache = new OwnerExistenceCache();
  (global as any)[ownerExistenceGlobalKey] = _ownerExistenceCache;

}

export const ownerExistenceCache = _ownerExistenceCache as OwnerExistenceCache;
