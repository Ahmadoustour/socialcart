import { isCloudflareReady, fetchCloudflareStatus } from '../lib/cloudflare';
import { Post, Product, Conversation, Message, Order, User, CartItem, Comment, SellerReview, PaginatedResponse } from '../types';

const inFlightGetJson = new Map<string, Promise<{ ok: boolean; data: any; status?: number }>>();

async function dedupedGetJson(
  url: string,
  init?: RequestInit
): Promise<{ ok: boolean; data: any; status?: number }> {
  if (init?.signal) {
    const res = await fetch(url, init);
    if (!res.ok) return { ok: false, data: null, status: res.status };
    const data = await res.json().catch(() => null);
    return { ok: true, data, status: res.status };
  }
  const key = `${init?.credentials || 'same-origin'}:${url}`;
  const existing = inFlightGetJson.get(key);
  if (existing) return existing;
  const promise = (async () => {
    try {
      const res = await fetch(url, init);
      if (!res.ok) return { ok: false, data: null, status: res.status };
      const data = await res.json().catch(() => null);
      return { ok: true, data, status: res.status };
    } finally {
      inFlightGetJson.delete(key);
    }
  })();
  inFlightGetJson.set(key, promise);
  return promise;
}

/**
 * Checks if Cloudflare KV/D1 storage is configured (replaces retired Firebase check).
 */
export { isCloudflareReady, fetchCloudflareStatus };

// ==========================================
// 1. POSTS PERSISTENCE & REALTIME SYNC
// ==========================================

let postMutationEpoch = 0;
export function bumpPostMutationEpoch(): number {
  postMutationEpoch += 1;
  return postMutationEpoch;
}
export function getPostMutationEpoch(): number {
  return postMutationEpoch;
}

const deletedPostIds = new Set<string>();
const deletedCommentIds = new Set<string>();

export function getDeletedPostIds(): Set<string> {
  return deletedPostIds;
}

export function getDeletedCommentIds(): Set<string> {
  return deletedCommentIds;
}

function sortCommentsDeterministic(comments: any[]): any[] {
  return [...comments].sort((a, b) => {
    const timeA = new Date(a?.createdAt || 0).getTime() || 0;
    const timeB = new Date(b?.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

export async function fetchRemotePostsWithStatus(): Promise<{ posts: Post[]; authoritative: boolean }> {
  let serverPosts: Post[] = [];
  let serverOk = false;
  try {
    const { ok, data } = await dedupedGetJson('/api/posts');
    if (ok && data !== null) {
      const rawArr = Array.isArray(data) ? data : (Array.isArray(data?.posts) ? data.posts : null);
      if (rawArr) {
        serverOk = true;
        serverPosts = rawArr.filter(
          (p: Post) => p && p.id && !deletedPostIds.has(p.id)
        );
      }
    }
  } catch (err) {
    console.warn('Notice: Server posts fetch:', err);
  }

  const postMap = new Map<string, Post>();
  serverPosts.forEach(p => {
    if (p && p.id && !deletedPostIds.has(p.id)) {
      const cleanComments = sortCommentsDeterministic(
        (Array.isArray(p.comments) ? p.comments : []).filter(c => c && c.id && !deletedCommentIds.has(c.id))
      );
      const cleanLikes = Array.from(new Set((Array.isArray(p.likedUserIds) ? p.likedUserIds : []).filter(uid => uid && uid !== 'guest')));
      postMap.set(p.id, {
        ...p,
        comments: cleanComments,
        likedUserIds: cleanLikes,
        likesCount: cleanLikes.length
      });
    }
  });

  const combined = Array.from(postMap.values());
  combined.sort((a, b) => {
    const timeA = new Date(a.createdAt || 0).getTime() || 0;
    const timeB = new Date(b.createdAt || 0).getTime() || 0;
    if (timeB !== timeA) return timeB - timeA;
    return String(b.id).localeCompare(String(a.id));
  });
  return { posts: combined, authoritative: serverOk };
}

export async function addRemoteComment(
  postId: string,
  comment: any,
  postFallback?: Post
): Promise<{ comment?: any; comments?: any[]; post?: Post } | null> {
  bumpPostMutationEpoch();

  // 1. Validate & deduplicate on Express Backend FIRST
  try {
    const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/comments`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment })
    });
    bumpPostMutationEpoch();
    if (res.ok) {
      const data = await res.json();
      return {
        comment: data.comment,
        comments: Array.isArray(data.comments) ? data.comments : undefined,
        post: data.post
      };
    }
  } catch (err) {
    console.warn('Notice: Server add comment:', err);
  } finally {
    bumpPostMutationEpoch();
  }
  return null;
}

export async function deleteRemoteComment(
  postId: string,
  commentId: string,
  requester?: { username?: string; userId?: string }
): Promise<boolean> {
  deletedCommentIds.add(commentId);
  bumpPostMutationEpoch();

  // 1. Update on Express Server
  try {
    const params = new URLSearchParams();
    if (requester?.username) params.set('requesterUsername', requester.username);
    if (requester?.userId) params.set('requesterUserId', requester.userId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}${qs}`, {
      method: 'DELETE',
      credentials: 'include'
    });

    bumpPostMutationEpoch();
    return res.ok;
  } catch (err) {
    console.warn('Notice: Server delete comment:', err);
    return false;
  }
}

export async function saveRemotePost(post: Post): Promise<Post | null> {
  bumpPostMutationEpoch();

  // 1. Validate & deduplicate on Express Backend FIRST
  try {
    const res = await fetch('/api/posts', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(post)
    });
    bumpPostMutationEpoch();
    if (res.ok) {
      const savedPost: Post = await res.json();
      return savedPost;
    }
    console.warn('Notice: Server save post returned status:', res.status);
  } catch (err) {
    console.warn('Notice: Server save post:', err);
  } finally {
    bumpPostMutationEpoch();
  }
  return null;
}

export async function toggleRemotePostLike(
  postId: string,
  userId: string,
  username: string,
  postFallback?: Partial<Post> | null,
  desiredLiked?: boolean
): Promise<{ likedUserIds: string[]; likesCount: number } | null> {
  bumpPostMutationEpoch();
  let result: { likedUserIds: string[]; likesCount: number } | null = null;

  try {
    const res = await fetch(`/api/posts/${encodeURIComponent(postId)}/like`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ desiredLiked })
    });
    if (res.ok) {
      const data = await res.json();
      const cleanIds = (Array.isArray(data.likedUserIds) ? data.likedUserIds : []).filter(
        (uid: any) => uid && uid !== 'guest'
      );
      result = {
        likedUserIds: cleanIds,
        likesCount: cleanIds.length
      };
    }
  } catch (err) {
    console.warn('Notice: Server toggle post like:', err);
  }

  bumpPostMutationEpoch();
  return result;
}

export async function deleteRemotePost(postId: string, requesterUserId?: string): Promise<void> {
  deletedPostIds.add(postId);
  bumpPostMutationEpoch();

  try {
    const qs = requesterUserId ? `?requesterUserId=${encodeURIComponent(requesterUserId)}` : '';
    await fetch(`/api/posts/${encodeURIComponent(postId)}${qs}`, { method: 'DELETE', credentials: 'include' });
  } catch (err) {
    console.warn('Notice: Server delete post:', err);
  } finally {
    bumpPostMutationEpoch();
  }
}

export async function syncRemoteAuthorProfile(params: {
  userId?: string;
  oldUsername?: string;
  newUsername?: string;
  displayName?: string;
  avatar?: string;
}): Promise<void> {
  bumpPostMutationEpoch();

  try {
    await fetch('/api/posts/sync-author', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params)
    });
  } catch (err) {
    console.warn('Notice: Server author sync:', err);
  } finally {
    bumpPostMutationEpoch();
  }
}

export function subscribeToRemotePosts(
  onUpdate: (posts: Post[], isAuthoritative?: boolean) => void
): () => void {
  // Periodic polling against Cloudflare-backed server API to keep browsers in sync
  // Guarded by postMutationEpoch so stale in-flight polls NEVER overwrite local optimistic changes
  let pollInFlight = false;
  const pollInterval = setInterval(() => {
    if (pollInFlight) return;
    pollInFlight = true;
    const epochAtStart = postMutationEpoch;
    dedupedGetJson('/api/posts')
      .then(({ ok, data }) => {
        if (!ok || !Array.isArray(data)) return;
        const serverPosts = data as Post[];
        if (postMutationEpoch !== epochAtStart) {
          // A local post/comment/like mutation happened while this poll was in flight -> skip stale snapshot!
          return;
        }
        const filtered = serverPosts.filter(p => p && p.id && !deletedPostIds.has(p.id));
        const sorted = [...filtered].sort((a, b) => {
          const timeA = new Date(a.createdAt || 0).getTime() || 0;
          const timeB = new Date(b.createdAt || 0).getTime() || 0;
          if (timeB !== timeA) return timeB - timeA;
          return String(b.id).localeCompare(String(a.id));
        });
        onUpdate(sorted, true);
      })
      .catch(() => {})
      .finally(() => {
        pollInFlight = false;
      });
  }, 7000);

  return () => {
    clearInterval(pollInterval);
  };
}

// ==========================================
// 2. PRODUCTS PERSISTENCE & REALTIME SYNC
// ==========================================

let productMutationEpoch = 0;
export function bumpProductMutationEpoch(): number {
  productMutationEpoch += 1;
  return productMutationEpoch;
}

const deletedProductIds = new Set<string>();
const deletedReviewIds = new Set<string>();

export function getDeletedProductIds(): Set<string> {
  return deletedProductIds;
}

export function getDeletedReviewIds(): Set<string> {
  return deletedReviewIds;
}

function sanitizeProductReviews(p: Product): Product {
  const reviews = (Array.isArray(p.reviews) ? p.reviews : []).filter(
    r => r && r.id && !deletedReviewIds.has(r.id)
  );
  const count = reviews.length;
  const avg = count > 0
    ? Number((reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / count).toFixed(1))
    : 0;
  return {
    ...p,
    reviews,
    seller: p.seller
      ? {
          ...p.seller,
          rating: avg,
          reviewsCount: count
        }
      : p.seller
  };
}

export async function fetchRemoteProductsWithStatus(): Promise<{ products: Product[]; authoritative: boolean }> {
  let serverProducts: Product[] = [];
  let serverOk = false;
  try {
    const { ok, data } = await dedupedGetJson('/api/products');
    if (ok && data !== null) {
      const rawArr = Array.isArray(data) ? data : (Array.isArray(data?.products) ? data.products : null);
      if (rawArr) {
        serverOk = true;
        serverProducts = rawArr
          .filter((p: Product) => p && p.id && !deletedProductIds.has(p.id))
          .map((p: Product) => sanitizeProductReviews(p));
      }
    }
  } catch (err) {
    console.warn('Notice: Server products fetch:', err);
  }

  const prodMap = new Map<string, Product>();
  serverProducts.forEach(p => { if (p && p.id) prodMap.set(p.id, p); });

  return {
    products: Array.from(prodMap.values()),
    authoritative: serverOk
  };
}

export async function saveRemoteProduct(product: Product): Promise<void> {
  try {
    const res = await fetch('/api/products', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(product)
    });
    if (!res.ok) return;
    await res.json().catch(() => null);
  } catch (err) {
    console.warn('Notice: Server save product:', err);
  }
}

export async function deleteRemoteProduct(productId: string, requesterUserId?: string): Promise<void> {
  deletedProductIds.add(productId);
  bumpProductMutationEpoch();

  try {
    const qs = requesterUserId ? `?requesterUserId=${encodeURIComponent(requesterUserId)}` : '';
    await fetch(`/api/products/${encodeURIComponent(productId)}${qs}`, { method: 'DELETE', credentials: 'include' });
  } catch (err) {
    console.warn('Notice: Server delete product:', err);
  }
}

export async function deleteRemoteReview(productId: string, reviewId: string, requesterUserId?: string): Promise<void> {
  deletedReviewIds.add(reviewId);
  bumpProductMutationEpoch();

  try {
    const qs = requesterUserId ? `?requesterUserId=${encodeURIComponent(requesterUserId)}` : '';
    await fetch(`/api/products/${encodeURIComponent(productId)}/reviews/${encodeURIComponent(reviewId)}${qs}`, { method: 'DELETE', credentials: 'include' });
  } catch (err) {
    console.warn('Notice: Server delete review:', err);
  }
}

export function subscribeToRemoteProducts(onUpdate: (products: Product[], isAuthoritative?: boolean) => void): () => void {

  let pollInFlight = false;
  const pollInterval = setInterval(() => {
    if (pollInFlight) return;
    pollInFlight = true;
    const epochAtStart = productMutationEpoch;
    dedupedGetJson('/api/products')
      .then(({ ok, data }) => {
        if (!ok || !Array.isArray(data)) return;
        const serverProds = data as Product[];
        if (productMutationEpoch !== epochAtStart) return;
        const clean = serverProds
          .filter(p => p && p.id && !deletedProductIds.has(p.id))
          .map(p => sanitizeProductReviews(p));
        onUpdate(clean, true);
      })
      .catch(() => {})
      .finally(() => {
        pollInFlight = false;
      });
  }, 7000);

  return () => {
    clearInterval(pollInterval);
  };
}

// ==========================================
// 3. CONVERSATIONS & MESSAGES (CROSS-BROWSER)
// ==========================================

export async function fetchRemoteConversations(userId: string, username?: string): Promise<Conversation[]> {
  if (!userId || userId === 'guest') return [];

  const cleanUser = (username || '').replace(/^@/, '').toLowerCase().trim();
  let serverConvs: Conversation[] = [];
  try {
    const { ok, data } = await dedupedGetJson(
      `/api/conversations?userId=${encodeURIComponent(userId)}&username=${encodeURIComponent(cleanUser)}`,
      { credentials: 'include' }
    );
    if (ok && Array.isArray(data)) {
      serverConvs = data;
    }
  } catch (err) {
    console.warn('Notice: Server conversations fetch:', err);
  }

  const convMap = new Map<string, Conversation>();
  serverConvs.forEach(c => { if (c && c.id) convMap.set(c.id, c); });

  return Array.from(convMap.values());
}

export async function saveRemoteConversation(conv: Conversation): Promise<void> {
  // Ensure normalized participants array
  const participants = Array.from(new Set([
    conv.creatorUsername || '',
    conv.participantUsername || ''
  ].map(u => (u || '').replace(/^@/, '').toLowerCase().trim()).filter(Boolean)));

  const cleanConv: Conversation = {
    ...conv,
    participants: participants.length > 0 ? participants : (conv.participants || [])
  };

  try {
    await fetch('/api/conversations', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(cleanConv)
    });
  } catch (err) {
    console.warn('Notice: Server save conversation:', err);
  }
}

export async function resolveRemoteUserId(username: string): Promise<string | null> {
  const clean = (username || '').replace(/^@/, '').trim().toLowerCase();
  if (!clean) return null;
  try {
    const { ok, data } = await dedupedGetJson(`/api/users/${encodeURIComponent(clean)}`, { credentials: 'include' });
    if (!ok) return null;
    return typeof data?.id === 'string' && data.id.trim() ? data.id.trim() : null;
  } catch {
    return null;
  }
}

export async function sendRemoteMessage(
  convId: string,
  message: Message,
  unreadCountBy?: Record<string, number>,
  conversation?: Conversation,
  unreadCountById?: Record<string, number>
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const res = await fetch(`/api/conversations/${convId}/messages`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, unreadCountBy, unreadCountById, conversation })
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: 'SEND_FAILED' };
    }
    try {
      window.dispatchEvent(new CustomEvent('socialcart_conversation_updated', { detail: { convId } }));
    } catch {}
    return { ok: true, status: res.status };
  } catch (err) {
    console.warn('Notice: Server send message:', err);
    return { ok: false, status: 0, error: 'NETWORK_ERROR' };
  }
}

export async function markRemoteConversationRead(convId: string, username: string, userId?: string): Promise<void> {
  const cleanU = (username || '').toLowerCase().trim().replace(/^@+/, '');
  const cleanId = (userId || '').trim();
  if (!cleanU && !cleanId) return;

  try {
    await fetch(`/api/conversations/${convId}/read`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: cleanId || undefined, username: cleanU })
    });
    try {
      window.dispatchEvent(new CustomEvent('socialcart_conversation_updated', { detail: { convId } }));
    } catch {}
  } catch (err) {}
}

export async function markRemoteConversationUnread(
  convId: string,
  username: string,
  unreadCount: number,
  userId?: string
): Promise<void> {
  const cleanU = (username || '').toLowerCase().trim().replace(/^@+/, '');
  const cleanId = (userId || '').trim();
  if (!cleanU && !cleanId) return;

  try {
    await fetch(`/api/conversations/${convId}/unread`, {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: cleanId || undefined, username: cleanU, unreadCount })
    });
    try {
      window.dispatchEvent(new CustomEvent('socialcart_conversation_updated', { detail: { convId } }));
    } catch {}
  } catch {}
}

export async function deleteRemoteConversation(convId: string, userId?: string): Promise<void> {
  const cleanId = (userId || '').trim();

  try {
    const qs = cleanId ? `?userId=${encodeURIComponent(cleanId)}` : '';
    await fetch(`/api/conversations/${convId}${qs}`, { method: 'DELETE', credentials: 'include' });
  } catch (err) {}
}

export function subscribeToRemoteConversations(
  userId: string,
  username: string,
  onUpdate: (convs: Conversation[]) => void
): () => void {
  if (!userId || userId === 'guest') return () => {};

  const cleanUser = (username || '').replace(/^@/, '').toLowerCase().trim();

  let pollInFlight = false;
  let queuedRefresh = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let active = true;

  const fetchLatest = () => {
    if (!active) return;
    if (pollInFlight) {
      queuedRefresh = true;
      return;
    }
    pollInFlight = true;
    dedupedGetJson(
      `/api/conversations?userId=${encodeURIComponent(userId)}&username=${encodeURIComponent(cleanUser)}`,
      { credentials: 'include' }
    )
      .then(({ ok, data }) => {
        if (active && ok && Array.isArray(data)) {
          onUpdate(data as Conversation[]);
        }
      })
      .catch(() => {})
      .finally(() => {
        pollInFlight = false;
        if (queuedRefresh && active) {
          queuedRefresh = false;
          if (debounceTimer) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            fetchLatest();
          }, 150);
        }
      });
  };

  // Ultra-fast polling every 1200ms to eliminate messaging latency (guarded against overlapping requests)
  const pollInterval = setInterval(fetchLatest, 1200);

  // Debounced response to local message events
  const handleLocalUpdate = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      fetchLatest();
    }, 150);
  };
  window.addEventListener('socialcart_conversation_updated', handleLocalUpdate);

  return () => {
    active = false;
    if (debounceTimer) clearTimeout(debounceTimer);
    clearInterval(pollInterval);
    window.removeEventListener('socialcart_conversation_updated', handleLocalUpdate);
  };
}

// ==========================================
// 4. ORDERS PERSISTENCE
// ==========================================

export async function fetchRemoteOrders(userId: string, _email?: string): Promise<Order[]> {
  if (!userId || userId === 'guest') return [];

  let serverOrders: Order[] = [];
  try {
    const { ok, data } = await dedupedGetJson(`/api/orders?userId=${encodeURIComponent(userId)}`, { credentials: 'include' });
    if (ok && Array.isArray(data)) serverOrders = data;
  } catch (err) {}

  const orderMap = new Map<string, Order>();
  serverOrders.forEach(o => { if (o && o.id) orderMap.set(o.id, o); });

  return Array.from(orderMap.values());
}

export async function saveRemoteOrder(order: Order): Promise<void> {
  try {
    await fetch('/api/orders', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(order)
    });
  } catch (err) {}
}

export async function saveRemoteOrdersBatch(orders: Order[]): Promise<void> {
  if (!Array.isArray(orders) || orders.length === 0) return;
  try {
    await fetch('/api/orders', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(orders)
    });
  } catch (err) {}
}

// ==========================================
// 5. USERS PERSISTENCE
// ==========================================

export async function fetchRemoteUser(identifier: string): Promise<User | null> {
  if (!identifier) return null;
  const rawId = identifier.trim();

  try {
    const { ok, data } = await dedupedGetJson(`/api/users/${encodeURIComponent(rawId)}`, {
      credentials: 'include'
    });
    if (ok && data) {
      return data as User;
    }
  } catch (err) {}

  return null;
}

const inFlightSaveUser = new Map<string, Promise<User | null>>();

export async function saveRemoteUser(user: User, signal?: AbortSignal): Promise<User | null> {
  if (!user || (!user.id && !user.email) || signal?.aborted) return null;

  // Never persist plaintext passwords or card data through the generic profile sync route
  const safeUser: Partial<User> = { ...user };
  delete safeUser.password;
  delete safeUser.savedCard;
  const serialized = JSON.stringify(safeUser);
  const dedupKey = `${safeUser.id || safeUser.email}:${serialized}`;

  if (!signal) {
    const existing = inFlightSaveUser.get(dedupKey);
    if (existing) return existing;
  }

  const runSave = async (): Promise<User | null> => {
    let resolvedUser: User | null = null;
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: serialized,
        signal
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && typeof data === 'object' && data.id) {
          resolvedUser = data as User;
        }
      }
    } catch (err) {}

    return resolvedUser;
  };

  const promise = runSave();
  if (!signal) {
    inFlightSaveUser.set(dedupKey, promise);
    promise.finally(() => {
      if (inFlightSaveUser.get(dedupKey) === promise) {
        inFlightSaveUser.delete(dedupKey);
      }
    });
  }
  return promise;
}

export async function deleteRemoteUser(_userId: string): Promise<void> {
  // User deletion and revocation are executed atomically on the Cloudflare-backed server API.
}

// ==========================================
// 6. CART PERSISTENCE (PER-USER)
// ==========================================

export async function fetchRemoteCart(
  userId: string,
  signal?: AbortSignal
): Promise<{ items: CartItem[]; authoritative: boolean; version: number }> {
  if (!userId || userId === 'guest' || signal?.aborted) {
    return { items: [], authoritative: false, version: 0 };
  }

  try {
    const { ok, data } = await dedupedGetJson(
      `/api/cart?userId=${encodeURIComponent(userId)}&includeVersion=true`,
      { signal, credentials: 'include' }
    );
    if (ok && data) {
      const rawItems = Array.isArray(data) ? data : (Array.isArray(data.items) ? data.items : null);
      if (rawItems) {
        const version = typeof data?.version === 'number' && Number.isFinite(data.version) && data.version >= 0
          ? data.version
          : 0;
        return {
          items: rawItems.filter(c => c && c.product && c.product.id && Number(c.quantity) > 0),
          authoritative: true,
          version
        };
      }
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.warn('Notice: Server cart fetch:', err);
    }
  }

  return { items: [], authoritative: false, version: 0 };
}

export interface SaveCartResult {
  ok: boolean;
  stale?: boolean;
  unchanged?: boolean;
  version?: number;
  items?: CartItem[];
}

export async function saveRemoteCart(
  userId: string,
  items: CartItem[],
  signal?: AbortSignal,
  version?: number
): Promise<SaveCartResult> {
  if (!userId || userId === 'guest' || signal?.aborted) return { ok: false };

  try {
    const payload: { userId: string; items: CartItem[]; version?: number } = { userId, items };
    if (typeof version === 'number') payload.version = version;
    const res = await fetch('/api/cart', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal
    });
    if (!res.ok) return { ok: false };
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') return { ok: true };
    return {
      ok: true,
      stale: Boolean(data.stale),
      unchanged: Boolean(data.unchanged),
      version: typeof data.version === 'number' && Number.isFinite(data.version) ? data.version : undefined,
      items: Array.isArray(data.items) ? data.items : undefined
    };
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      console.warn('Notice: Server cart save:', err);
    }
    return { ok: false };
  }
}

// ==========================================
// 6. CURSOR PAGINATION HELPERS
// ==========================================

export function getProductMutationEpoch(): number {
  return productMutationEpoch;
}

function buildQueryString(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && String(v).trim() !== '') {
      sp.set(k, String(v).trim());
    }
  });
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

function normalizePaginated<T>(data: any, fallbackLimit: number): PaginatedResponse<T> | null {
  if (!data) return null;
  if (Array.isArray(data)) {
    return {
      items: data as T[],
      nextCursor: null,
      hasMore: false,
      meta: { limit: fallbackLimit, total: data.length }
    };
  }
  if (Array.isArray(data.items)) {
    return {
      items: data.items as T[],
      nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : null,
      hasMore: Boolean(data.hasMore),
      meta: data.meta && typeof data.meta === 'object'
        ? { limit: fallbackLimit, total: data.items.length, ...data.meta }
        : { limit: fallbackLimit, total: data.items.length }
    };
  }
  return null;
}

function isAbortError(err: any): boolean {
  return Boolean(err && (err.name === 'AbortError' || String(err?.message || '').toLowerCase().includes('abort')));
}

export interface PageFetchOutcome<T> {
  ok: boolean;
  page: PaginatedResponse<T> | null;
  error?: string;
  aborted?: boolean;
  status?: number;
}

export async function fetchRemotePostsPage(options: {
  limit?: number;
  cursor?: string | null;
  q?: string;
  tag?: string;
  authorId?: string;
  signal?: AbortSignal;
} = {}): Promise<PageFetchOutcome<Post> & { epoch: number }> {
  const epoch = postMutationEpoch;
  if (options.signal?.aborted) return { ok: false, page: null, aborted: true, epoch };
  const limit = options.limit ?? 20;
  const cleanQ = typeof options.q === 'string' ? options.q.trim() : '';
  const qs = buildQueryString({
    limit,
    cursor: options.cursor || undefined,
    q: cleanQ || undefined,
    tag: options.tag || undefined,
    authorId: options.authorId || undefined
  });
  try {
    const { ok, data, status } = await dedupedGetJson(
      `/api/posts${qs}`,
      options.signal ? { signal: options.signal } : undefined
    );
    if (!ok) return { ok: false, page: null, error: 'HTTP_ERROR', status, epoch };
    const normalized = normalizePaginated<Post>(data, limit);
    if (!normalized) return { ok: false, page: null, error: 'INVALID_RESPONSE', status, epoch };
    normalized.items = normalized.items.filter(p => p && p.id && !deletedPostIds.has(p.id));
    return { ok: true, page: normalized, status, epoch };
  } catch (err: any) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { ok: false, page: null, aborted: true, epoch };
    }
    return { ok: false, page: null, error: 'NETWORK_ERROR', epoch };
  }
}

export async function fetchRemoteProductsPage(options: {
  limit?: number;
  cursor?: string | null;
  q?: string;
  category?: string;
  sortBy?: 'rating' | 'sales' | 'price-asc' | 'price-desc' | 'newest';
  sellerId?: string;
  signal?: AbortSignal;
} = {}): Promise<PageFetchOutcome<Product> & { epoch: number }> {
  const epoch = productMutationEpoch;
  if (options.signal?.aborted) return { ok: false, page: null, aborted: true, epoch };
  const limit = options.limit ?? 20;
  const cleanQ = typeof options.q === 'string' ? options.q.trim() : '';
  const qs = buildQueryString({
    limit,
    cursor: options.cursor || undefined,
    q: cleanQ || undefined,
    category: options.category && options.category !== 'الكل' ? options.category : undefined,
    sortBy: options.sortBy || undefined,
    sellerId: options.sellerId || undefined
  });
  try {
    const { ok, data, status } = await dedupedGetJson(
      `/api/products${qs}`,
      options.signal ? { signal: options.signal } : undefined
    );
    if (!ok) return { ok: false, page: null, error: 'HTTP_ERROR', status, epoch };
    const normalized = normalizePaginated<Product>(data, limit);
    if (!normalized) return { ok: false, page: null, error: 'INVALID_RESPONSE', status, epoch };
    normalized.items = normalized.items
      .filter(p => p && p.id && !deletedProductIds.has(p.id))
      .map(p => sanitizeProductReviews(p));
    return { ok: true, page: normalized, status, epoch };
  } catch (err: any) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { ok: false, page: null, aborted: true, epoch };
    }
    return { ok: false, page: null, error: 'NETWORK_ERROR', epoch };
  }
}

export async function fetchRemoteConversationsPage(options: {
  limit?: number;
  cursor?: string | null;
  type?: 'social' | 'market';
  q?: string;
  signal?: AbortSignal;
} = {}): Promise<PageFetchOutcome<Conversation>> {
  if (options.signal?.aborted) return { ok: false, page: null, aborted: true };
  const limit = options.limit ?? 20;
  const cleanQ = typeof options.q === 'string' ? options.q.trim() : '';
  const qs = buildQueryString({
    limit,
    cursor: options.cursor || undefined,
    type: options.type || undefined,
    q: cleanQ || undefined
  });
  try {
    const init: RequestInit = options.signal
      ? { credentials: 'include', signal: options.signal }
      : { credentials: 'include' };
    const { ok, data, status } = await dedupedGetJson(`/api/conversations${qs}`, init);
    if (!ok) return { ok: false, page: null, error: 'HTTP_ERROR', status };
    const normalized = normalizePaginated<Conversation>(data, limit);
    if (!normalized) return { ok: false, page: null, error: 'INVALID_RESPONSE', status };
    return { ok: true, page: normalized, status };
  } catch (err: any) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { ok: false, page: null, aborted: true };
    }
    return { ok: false, page: null, error: 'NETWORK_ERROR' };
  }
}

export async function fetchRemoteOrdersPage(options: {
  limit?: number;
  cursor?: string | null;
  role?: 'buyer' | 'seller' | 'all';
  q?: string;
  signal?: AbortSignal;
} = {}): Promise<PageFetchOutcome<Order>> {
  if (options.signal?.aborted) return { ok: false, page: null, aborted: true };
  const limit = options.limit ?? 20;
  const cleanQ = typeof options.q === 'string' ? options.q.trim() : '';
  const qs = buildQueryString({
    limit,
    cursor: options.cursor || undefined,
    role: options.role || undefined,
    q: cleanQ || undefined
  });
  try {
    const init: RequestInit = options.signal
      ? { credentials: 'include', signal: options.signal }
      : { credentials: 'include' };
    const { ok, data, status } = await dedupedGetJson(`/api/orders${qs}`, init);
    if (!ok) return { ok: false, page: null, error: 'HTTP_ERROR', status };
    const normalized = normalizePaginated<Order>(data, limit);
    if (!normalized) return { ok: false, page: null, error: 'INVALID_RESPONSE', status };
    return { ok: true, page: normalized, status };
  } catch (err: any) {
    if (isAbortError(err) || options.signal?.aborted) {
      return { ok: false, page: null, aborted: true };
    }
    return { ok: false, page: null, error: 'NETWORK_ERROR' };
  }
}

export async function fetchRemoteCommentsPage(
  postId: string,
  options: { limit?: number; cursor?: string | null } = {}
): Promise<PaginatedResponse<Comment> | null> {
  if (!postId) return null;
  const limit = options.limit ?? 20;
  const qs = buildQueryString({ limit, cursor: options.cursor || undefined });
  try {
    const { ok, data } = await dedupedGetJson(`/api/posts/${encodeURIComponent(postId)}/comments${qs}`);
    if (!ok) return null;
    return normalizePaginated<Comment>(data, limit);
  } catch {
    return null;
  }
}

export async function fetchRemoteReviewsPage(
  productId: string,
  options: { limit?: number; cursor?: string | null } = {}
): Promise<PaginatedResponse<SellerReview> | null> {
  if (!productId) return null;
  const limit = options.limit ?? 20;
  const qs = buildQueryString({ limit, cursor: options.cursor || undefined });
  try {
    const { ok, data } = await dedupedGetJson(`/api/products/${encodeURIComponent(productId)}/reviews${qs}`);
    if (!ok) return null;
    return normalizePaginated<SellerReview>(data, limit);
  } catch {
    return null;
  }
}

export async function fetchRemoteMessagesPage(
  conversationId: string,
  options: { limit?: number; before?: string | null } = {}
): Promise<PaginatedResponse<Message> | null> {
  if (!conversationId) return null;
  const limit = options.limit ?? 30;
  const qs = buildQueryString({ limit, before: options.before || undefined });
  try {
    const { ok, data } = await dedupedGetJson(
      `/api/conversations/${encodeURIComponent(conversationId)}/messages${qs}`,
      { credentials: 'include' }
    );
    if (!ok) return null;
    return normalizePaginated<Message>(data, limit);
  } catch {
    return null;
  }
}

export async function addRemoteProductReview(params: {
  productId: string;
  orderId: string;
  rating: number;
  comment: string;
  reviewId?: string;
}): Promise<{ ok: boolean; status?: number; review?: SellerReview; product?: Product; order?: Order }> {
  try {
    const res = await fetch(`/api/products/${encodeURIComponent(params.productId)}/reviews`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        orderId: params.orderId,
        rating: params.rating,
        comment: params.comment,
        reviewId: params.reviewId
      })
    });
    if (!res.ok) return { ok: false, status: res.status };
    const data = await res.json().catch(() => null);
    if (!data?.success) return { ok: false, status: res.status };
    return { ok: true, status: res.status, review: data.review, product: data.product, order: data.order };
  } catch {
    return { ok: false };
  }
}

