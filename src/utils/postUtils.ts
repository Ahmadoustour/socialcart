import { Post, User } from '../types';
import { isPostLikedByUser } from './likeUtils';

export const FAKE_USERNAMES = new Set([
  'sarah_art',
  'ahmed_tech',
  'usr_sarah_art',
  'usr_ahmed_tech',
  'ahmed_dev',
  'usr_me',
  'demo_seller',
  'seller',
  'member',
  'sara_dev',
  'faisal_designer',
  'nour_crypto',
  'layla_ui',
  'dev_omar',
  'fake_user',
  'test_user',
  'demo_user'
]);

export function isFakePost(p: any): boolean {
  if (!p || !p.id) return true;
  const idStr = String(p.id).toLowerCase();
  if (idStr.startsWith('demo_') || idStr.startsWith('sample_') || idStr.startsWith('test_')) return true;
  if (['demo_post_1', 'demo_post_2', 'demo_post_3', 'post_init_1', 'post_init_2'].includes(idStr)) return true;
  
  const authorUser = (p.author?.username || p.username || '').toLowerCase().trim();
  if (FAKE_USERNAMES.has(authorUser)) return true;

  const authorId = (p.author?.id || p.userId || '').toLowerCase().trim();
  if (FAKE_USERNAMES.has(authorId)) return true;

  return false;
}

export function isFakeComment(c: any): boolean {
  if (!c || !c.id) return true;
  const idStr = String(c.id).toLowerCase();
  if (idStr.startsWith('c_demo_') || idStr.startsWith('demo_') || idStr.startsWith('test_')) return true;
  
  const username = (c.username || '').toLowerCase().trim();
  if (FAKE_USERNAMES.has(username)) return true;

  const userId = (c.userId || '').toLowerCase().trim();
  if (FAKE_USERNAMES.has(userId)) return true;

  return false;
}

export interface MergePostOptions {
  pendingLikePostIds?: Set<string>;
  pendingCommentPostIds?: Set<string>;
  pendingCreatePostIds?: Set<string>;
  deletedPostIds?: Set<string>;
  deletedCommentIds?: Set<string>;
  isAuthoritativeSnapshot?: boolean;
  isPartialPage?: boolean;
}

function sortCommentsList(comments: any[]): any[] {
  return [...comments].sort((a, b) => {
    const tA = new Date(a?.createdAt || 0).getTime() || 0;
    const tB = new Date(b?.createdAt || 0).getTime() || 0;
    if (tB !== tA) return tB - tA;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

/**
 * Intelligently merges existing posts in state with incoming remote posts.
 * - Filters out any fake or dummy posts and comments.
 * - Respects in-flight local likes/comments/creations and local deletions to guarantee zero UI flicker.
 * - Removes posts deleted remotely by another user when merging an authoritative server snapshot.
 * - STABILITY GUARANTEE: Existing posts retain their exact position in the feed;
 *   they will NEVER jump up or down. Genuinely newer posts are sorted deterministically
 *   and prepended, while older incoming posts (from pagination or polling) are appended.
 * - IMMUTABILITY: A post's createdAt timestamp is strictly preserved.
 */
export function mergePostLists(
  currentPosts: Post[],
  incomingPosts: Post[],
  activeUser: User,
  options: MergePostOptions = {}
): Post[] {
  const {
    pendingLikePostIds,
    pendingCommentPostIds,
    pendingCreatePostIds,
    deletedPostIds,
    deletedCommentIds,
    isAuthoritativeSnapshot,
    isPartialPage
  } = options;

  const isDeletedPost = (id: string) => Boolean(deletedPostIds && deletedPostIds.has(id));
  const isDeletedComment = (id: string) => Boolean(deletedCommentIds && deletedCommentIds.has(id));

  const currentPostMap = new Map<string, Post>();
  currentPosts.forEach(p => {
    if (p && p.id && !isFakePost(p) && !isDeletedPost(p.id)) {
      currentPostMap.set(p.id, p);
    }
  });

  const incomingMap = new Map<string, Post>();
  incomingPosts.forEach(p => {
    if (p && p.id && !isFakePost(p) && !isDeletedPost(p.id)) {
      incomingMap.set(p.id, p);
    }
  });

  // 1. Update existing posts while strictly PRESERVING their exact position in the feed
  const updatedExistingPosts: Post[] = [];
  currentPosts.forEach(existing => {
    if (!existing || !existing.id || isFakePost(existing) || isDeletedPost(existing.id)) return;
    const incoming = incomingMap.get(existing.id);

    if (!incoming) {
      if (!isAuthoritativeSnapshot || isPartialPage || (pendingCreatePostIds && pendingCreatePostIds.has(existing.id))) {
        updatedExistingPosts.push(existing);
      }
      return;
    }

    const existingComments = (Array.isArray(existing.comments) ? existing.comments : []).filter(
      c => c && c.id && !isFakeComment(c) && !isDeletedComment(c.id)
    );
    const incomingComments = (Array.isArray(incoming.comments) ? incoming.comments : []).filter(
      c => c && c.id && !isFakeComment(c) && !isDeletedComment(c.id)
    );

    let mergedComments: any[];
    if (pendingCommentPostIds?.has(existing.id)) {
      // Preserve in-flight local comments alongside server comments
      const commentMap = new Map<string, any>();
      incomingComments.forEach(c => commentMap.set(c.id, c));
      existingComments.forEach(c => {
        if (!commentMap.has(c.id)) commentMap.set(c.id, c);
      });
      mergedComments = sortCommentsList(Array.from(commentMap.values()));
    } else if (Array.isArray(incoming.comments)) {
      mergedComments = sortCommentsList(incomingComments);
    } else {
      mergedComments = sortCommentsList(existingComments);
    }

    // Likes sync: never overwrite an in-flight local like toggle with stale server state
    const hasPendingLike = Boolean(pendingLikePostIds?.has(existing.id));
    let likedUserIds: string[];
    let likesCount: number;
    let isLiked: boolean;

    if (hasPendingLike) {
      likedUserIds = (Array.isArray(existing.likedUserIds) ? existing.likedUserIds : []).filter(uid => uid && uid !== 'guest');
      likesCount = likedUserIds.length;
      isLiked = isPostLikedByUser({ ...existing, likedUserIds }, activeUser);
    } else if (Array.isArray(incoming.likedUserIds)) {
      likedUserIds = incoming.likedUserIds.filter(uid => uid && uid !== 'guest');
      likesCount = likedUserIds.length;
      isLiked = isPostLikedByUser({ ...incoming, likedUserIds }, activeUser);
    } else {
      likedUserIds = (Array.isArray(existing.likedUserIds) ? existing.likedUserIds : []).filter(uid => uid && uid !== 'guest');
      likesCount = typeof incoming.likesCount === 'number' ? incoming.likesCount : likedUserIds.length;
      isLiked = isPostLikedByUser({ ...existing, likedUserIds }, activeUser);
    }

    updatedExistingPosts.push({
      ...existing,
      ...incoming,
      id: existing.id,
      // CRITICAL: createdAt is 100% immutable! Never allow incoming to change an existing post's timestamp!
      createdAt: existing.createdAt || incoming.createdAt || new Date().toISOString(),
      title: incoming.title || existing.title,
      description: incoming.description !== undefined ? incoming.description : existing.description,
      media: (Array.isArray(incoming.media) && incoming.media.length > 0) ? incoming.media : (existing.media || []),
      tags: (Array.isArray(incoming.tags) && incoming.tags.length > 0) ? incoming.tags : (existing.tags || []),
      comments: mergedComments,
      commentsCount: typeof incoming.commentsCount === 'number' ? Math.max(incoming.commentsCount, mergedComments.length) : mergedComments.length,
      likedUserIds,
      likesCount,
      likedByMe: isLiked
    });
  });

  // 2. Identify brand-new posts that weren't in the feed yet
  const brandNewPosts: Post[] = [];
  incomingPosts.forEach(incoming => {
    if (!incoming || !incoming.id || isFakePost(incoming) || isDeletedPost(incoming.id)) return;
    if (!currentPostMap.has(incoming.id)) {
      const cleanComments = sortCommentsList(
        (Array.isArray(incoming.comments) ? incoming.comments : []).filter(
          c => c && c.id && !isFakeComment(c) && !isDeletedComment(c.id)
        )
      );
      const likedUserIds = (Array.isArray(incoming.likedUserIds) ? incoming.likedUserIds : []).filter(uid => uid && uid !== 'guest');
      const isLiked = isPostLikedByUser({ ...incoming, likedUserIds }, activeUser);
      brandNewPosts.push({
        ...incoming,
        comments: cleanComments,
        commentsCount: typeof incoming.commentsCount === 'number' ? Math.max(incoming.commentsCount, cleanComments.length) : cleanComments.length,
        likedUserIds,
        likesCount: Array.isArray(incoming.likedUserIds) ? likedUserIds.length : (typeof incoming.likesCount === 'number' ? incoming.likesCount : 0),
        likedByMe: isLiked,
        createdAt: incoming.createdAt || new Date().toISOString()
      });
    }
  });

  const getPostTime = (p: Post) => new Date(p.createdAt || 0).getTime() || 0;
  const comparePostsDesc = (a: Post, b: Post) => {
    const timeA = getPostTime(a);
    const timeB = getPostTime(b);
    if (timeB !== timeA) return timeB - timeA;
    return String(b.id).localeCompare(String(a.id));
  };

  // Sort brand-new posts deterministically (newest first, with secondary tie-breaker by ID)
  brandNewPosts.sort(comparePostsDesc);

  if (updatedExistingPosts.length === 0) {
    return brandNewPosts;
  }

  // Anchor on the newest existing post so genuinely new posts are prepended
  // while older posts from pagination or polling are appended instead of jumping to the top.
  let newestExisting = updatedExistingPosts[0];
  for (let i = 1; i < updatedExistingPosts.length; i++) {
    if (comparePostsDesc(updatedExistingPosts[i], newestExisting) < 0) {
      newestExisting = updatedExistingPosts[i];
    }
  }

  const newerPosts: Post[] = [];
  const olderPosts: Post[] = [];
  for (const post of brandNewPosts) {
    if (comparePostsDesc(post, newestExisting) < 0) {
      newerPosts.push(post);
    } else {
      olderPosts.push(post);
    }
  }

  return [...newerPosts, ...updatedExistingPosts, ...olderPosts];
}
