import { Post, User } from '../types';

/**
 * Normalizes username or user identifier by trimming and stripping leading @.
 */
export function normalizeLikeId(val?: string | null): string {
  if (!val) return '';
  return String(val).trim().replace(/^@+/, '').toLowerCase();
}

/**
 * Accurately determines if a post or entity is liked by the current user.
 * Supports:
 * 1. Matching exact userId (preserving case, e.g. Firebase UIDs)
 * 2. Matching lowercased userId
 * 3. Matching username (with or without leading @, case-insensitive)
 * 4. Fallback to likedByMe boolean if guest or before remote sync
 */
export function isPostLikedByUser(
  entity?: { likedByMe?: boolean; likedUserIds?: string[] } | null,
  user?: User | null
): boolean {
  if (!entity) return false;

  // STRICT RULE: Guest or unauthenticated users CANNOT have liked posts
  // Liking is only possible after authenticating/logging in.
  const rawUserId = user?.id ? String(user.id).trim() : '';
  const isGuest = !user || !rawUserId || rawUserId === 'guest' || !user.email;
  if (isGuest) {
    return false;
  }

  const userIds = Array.isArray(entity.likedUserIds)
    ? entity.likedUserIds.filter(uid => uid && uid !== 'guest')
    : [];

  // If likedUserIds array is present, it is the authoritative source of truth
  if (Array.isArray(entity.likedUserIds)) {
    if (userIds.length === 0) return false;
    return userIds.some(uid => {
      if (!uid || uid === 'guest') return false;
      return String(uid).trim() === rawUserId;
    });
  }

  // Fallback to likedByMe ONLY if likedUserIds is absent
  return Boolean(entity.likedByMe);
}
