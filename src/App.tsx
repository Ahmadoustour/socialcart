import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { Lock } from 'lucide-react';
import { Header } from './components/Header';
import { SocialFeed } from './components/SocialFeed';
import { Marketplace } from './components/Marketplace';
import { MessagesHub } from './components/MessagesHub';
import { CartView } from './components/CartView';
import { PurchasesView } from './components/PurchasesView';
import { ProfileView } from './components/ProfileView';
import { CreatePostModal } from './components/CreatePostModal';
import { CreateProductModal } from './components/CreateProductModal';
import { CheckoutModal } from './components/CheckoutModal';
import { ReviewModal } from './components/ReviewModal';
import { ReportModal } from './components/ReportModal';
import { ProductReviewsModal } from './components/ProductReviewsModal';
import { BottomNavBar } from './components/BottomNavBar';
import { AuthModal } from './components/AuthModal';
import { AccountMenuModal } from './components/AccountMenuModal';
import { LogoutConfirmModal } from './components/LogoutConfirmModal';
import { fetchWith502Retry } from './utils/authSecurity';
import { isPostLikedByUser } from './utils/likeUtils';
import { generateEntityId } from './utils/idUtils';
import { getSafeHttpUrl } from './utils/urlUtils';

import { auth } from './lib/firebase';
import { onAuthStateChanged, signOut, updatePassword, updateProfile, updateEmail, deleteUser } from 'firebase/auth';
import {
  fetchRemotePostsWithStatus,
  saveRemotePost,
  addRemoteComment,
  deleteRemoteComment,
  toggleRemotePostLike,
  deleteRemotePost,
  syncRemoteAuthorProfile,
  subscribeToRemotePosts,
  getDeletedPostIds,
  getDeletedCommentIds,
  bumpPostMutationEpoch,
  fetchRemoteProductsWithStatus,
  saveRemoteProduct,
  deleteRemoteProduct,
  deleteRemoteReview,
  subscribeToRemoteProducts,
  getDeletedProductIds,
  getDeletedReviewIds,
  bumpProductMutationEpoch,
  fetchRemoteConversations,
  saveRemoteConversation,
  resolveRemoteUserId,
  sendRemoteMessage,
  markRemoteConversationRead,
  markRemoteConversationUnread,
  deleteRemoteConversation,
  subscribeToRemoteConversations,
  fetchRemoteOrders,
  saveRemoteOrder,
  saveRemoteOrdersBatch,
  fetchRemoteUser,
  saveRemoteUser,
  deleteRemoteUser,
  fetchRemoteCart,
  saveRemoteCart,
  fetchRemotePostsPage,
  fetchRemoteProductsPage,
  fetchRemoteConversationsPage,
  fetchRemoteOrdersPage,
  addRemoteProductReview,
  getPostMutationEpoch,
  getProductMutationEpoch
} from './services/dataService';
import { mergePostLists, FAKE_USERNAMES, isFakePost, isFakeComment } from './utils/postUtils';
import { 
  User, 
  SavedCard,
  Post, 
  Product, 
  CartItem, 
  Order, 
  Conversation, 
  Message,
  NotificationItem, 
  MediaItem,
  SellerReview
} from './types';
import { getConversationPartner, getConversationUnreadCount, isConversationDeleted, normalizeUsername } from './utils/conversationUtils';

const GUEST_USER: User = {
  id: 'guest',
  username: 'guest',
  displayName: 'زائر',
  email: '',
  avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
  joinedDate: '2026',
  isVerifiedSeller: false,
  sellerRating: 0,
  sellerReviewsCount: 0,
  totalSales: 0,
  trustScore: 100,
  isEmailVerified: false,
  twoFactorEnabled: false
};

// Safe per-user local storage key generator (preserves legacy keys for guest & usr_<hex-uuid>)
const getUserStorageKey = (prefix: string, userId: string) => {
  const trimmed = userId ? userId.trim() : '';
  if (!trimmed || trimmed.toLowerCase() === 'guest') {
    return `${prefix}_guest`;
  }
  if (/^usr_[0-9a-f-]+$/i.test(trimmed)) {
    return `${prefix}_${trimmed.toLowerCase().replace(/[^a-z0-9_]/g, '_')}`;
  }
  return `${prefix}_enc_${encodeURIComponent(trimmed)}`;
};

// Strip plaintext password before persisting user objects to browser storage/state
const sanitizeClientUser = (u: User): User => {
  const { password, ...safe } = u;
  if (password && safe.hasPassword === undefined) {
    safe.hasPassword = true;
  }
  return safe;
};

function loadUserCart(userId: string): CartItem[] {
  // Clean up legacy unpartitioned cart key to prevent cross-account contamination
  try {
    localStorage.removeItem('socialcart_cart');
  } catch {}

  const userKey = getUserStorageKey('socialcart_cart', userId);
  const saved = localStorage.getItem(userKey);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) return parsed.filter(c => c && c.product && c.product.id);
    } catch {}
  }
  return [];
}

function loadUserOrders(userId: string, userEmail?: string): Order[] {
  // Clean up legacy unpartitioned orders key
  try {
    localStorage.removeItem('socialcart_orders');
  } catch {}

  const userKey = getUserStorageKey('socialcart_orders', userId);
  const saved = localStorage.getItem(userKey);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        return parsed.filter(o =>
          o && o.id && o.buyerId === userId && !o.buyerDeleted
        );
      }
    } catch {}
  }
  return [];
}

function getDeletedConvIds(userId: string): Set<string> {
  try {
    const key = getUserStorageKey('socialcart_deleted_convs', userId);
    const saved = localStorage.getItem(key);
    if (saved) {
      const arr = JSON.parse(saved);
      if (Array.isArray(arr)) return new Set(arr);
    }
  } catch {}
  return new Set();
}

function addDeletedConvId(userId: string, convId: string) {
  try {
    const key = getUserStorageKey('socialcart_deleted_convs', userId);
    const existing = getDeletedConvIds(userId);
    existing.add(convId);
    localStorage.setItem(key, JSON.stringify(Array.from(existing)));
  } catch {}
}

const FAKE_CONVERSATION_IDS = new Set(['conv_sarah_welcome', 'conv_ahmed_inquiry']);

function loadUserConversations(userId: string, username?: string): Conversation[] {
  // Clean up dangerous legacy shared key so it can never leak to new accounts
  try {
    localStorage.removeItem('socialcart_conversations');
  } catch {}

  const deletedSet = getDeletedConvIds(userId);
  const cleanUser = (username || '').replace(/^@/, '').toLowerCase().trim();
  const userKey = getUserStorageKey('socialcart_conversations', userId);
  let userList: Conversation[] = [];

  // 1. Check user-specific storage key
  const saved = localStorage.getItem(userKey);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        userList = parsed.filter(c => {
          if (!c || !c.id) return false;
          if (deletedSet.has(c.id)) return false; // Strictly exclude deleted conversations!
          if (FAKE_CONVERSATION_IDS.has(c.id)) return false; // Strictly exclude fake conversations!
          if (
            FAKE_USERNAMES.has(c.participantUsername?.toLowerCase()) || 
            FAKE_USERNAMES.has(c.participantId?.toLowerCase())
          ) {
            return false; // Strictly exclude fake accounts!
          }

          // STRICT PRIVACY ISOLATION:
          // A conversation belongs to this user ONLY if they are the owner, creator, or participant!
          if (cleanUser) {
            const hasParticipant = c.participants && Array.isArray(c.participants) 
              ? c.participants.map((p: string) => p.toLowerCase()).includes(cleanUser)
              : false;
            const isTarget = c.participantUsername?.toLowerCase() === cleanUser;
            const isCreator = c.creatorUsername?.toLowerCase() === cleanUser;
            const isOwner = c.userId === userId;
            return isOwner || isTarget || isCreator || hasParticipant;
          }
          return c.userId === userId;
        });
      }
    } catch {}
  }

  // Update storage key with cleaned list (no fake demo seeding)
  try {
    localStorage.setItem(userKey, JSON.stringify(userList));
  } catch {}

  // 2. Also check shared conversation registry for cross-user routing
  try {
    const shared = localStorage.getItem('socialcart_shared_conversations_pool');
    if (shared) {
      const parsedShared: Conversation[] = JSON.parse(shared);
      if (Array.isArray(parsedShared)) {
        // Purge fake conversations from shared pool
        const cleanPool = parsedShared.filter(poolConv => {
          if (!poolConv || !poolConv.id) return false;
          if (FAKE_CONVERSATION_IDS.has(poolConv.id)) return false;
          if (
            FAKE_USERNAMES.has(poolConv.participantUsername?.toLowerCase()) ||
            FAKE_USERNAMES.has(poolConv.creatorUsername?.toLowerCase())
          ) {
            return false;
          }
          return true;
        });

        localStorage.setItem('socialcart_shared_conversations_pool', JSON.stringify(cleanPool));

        if (userId && userId !== 'guest') {
          cleanPool.forEach(poolConv => {
            if (deletedSet.has(poolConv.id)) return;
            const hiddenFor = Array.isArray(poolConv.hiddenForUserIds) ? poolConv.hiddenForUserIds : [];
            const deletedFor = Array.isArray(poolConv.deletedParticipantIds) ? poolConv.deletedParticipantIds : [];
            if (hiddenFor.includes(userId) || deletedFor.includes(userId)) return;
            if (poolConv.creatorDeleted && (poolConv.creatorId === userId || (!poolConv.creatorId && poolConv.userId === userId))) return;
            if (poolConv.participantDeleted && poolConv.participantId === userId) return;

            const isIdMatch =
              poolConv.userId === userId ||
              poolConv.creatorId === userId ||
              poolConv.participantId === userId;

            if (isIdMatch) {
              const existingIdx = userList.findIndex(c => c.id === poolConv.id);
              const adapted: Conversation = {
                ...poolConv,
                unreadCount: getConversationUnreadCount(poolConv, cleanUser, null, userId),
                messages: Array.isArray(poolConv.messages)
                  ? poolConv.messages.map(m => {
                      const sU = normalizeUsername(m.senderUsername);
                      return {
                        ...m,
                        isMe: Boolean(sU && sU === cleanUser)
                      };
                    })
                  : []
              };

              if (existingIdx >= 0) {
                userList[existingIdx] = adapted;
              } else {
                userList.push(adapted);
              }
            }
          });
        }
      }
    }
  } catch {}

  return userList.filter(c => !deletedSet.has(c.id) && !FAKE_CONVERSATION_IDS.has(c.id));
}

function loadUserNotifications(userId: string): NotificationItem[] {
  // Clean up legacy key
  try {
    localStorage.removeItem('socialcart_notifications');
  } catch {}

  const userKey = getUserStorageKey('socialcart_notifications', userId);
  const saved = localStorage.getItem(userKey);
  if (saved) {
    try {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) {
        // Only load pure notifications (orders, security, disputes); never message notifications
        return parsed.filter(n => n && n.id && !n.id.startsWith('notif_msg_') && !n.targetConvId);
      }
    } catch {}
  }
  return [];
}

export default function App() {
  // Navigation & Modes
  const [activeSection, setActiveSection] = useState<'social' | 'market'>('social');
  const [activeTab, setActiveTab] = useState<string>('feed');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    return localStorage.getItem('socialcart_theme') === 'dark';
  });

  // Auth & Account State
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => {
    // Purge fake accounts from registered users list in storage
    try {
      const registeredStr = localStorage.getItem('socialcart_registered_users');
      if (registeredStr) {
        const parsed = JSON.parse(registeredStr);
        if (Array.isArray(parsed)) {
          const cleanUsers = parsed.filter((u: any) => 
            u && u.username && !FAKE_USERNAMES.has(u.username.toLowerCase()) && !FAKE_USERNAMES.has(u.id?.toLowerCase())
          );
          localStorage.setItem('socialcart_registered_users', JSON.stringify(cleanUsers));
        }
      }
    } catch {}

    const userStr = localStorage.getItem('socialcart_user');
    if (userStr) {
      try {
        const u = JSON.parse(userStr);
        if (FAKE_USERNAMES.has(u.username?.toLowerCase()) || FAKE_USERNAMES.has(u.id?.toLowerCase()) || !u.id || u.id === 'guest') {
          localStorage.removeItem('socialcart_user');
          localStorage.setItem('socialcart_logged_in', 'false');
          return false;
        }
      } catch (e) {
        return false;
      }
    }
    return localStorage.getItem('socialcart_logged_in') === 'true';
  });
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);

  // Explicit initial remote loading flags (never stuck true on error/abort)
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('socialcart_user');
      if (!saved) return false;
      const u = JSON.parse(saved);
      return Boolean(u && u.id && u.id !== 'guest' && localStorage.getItem('socialcart_logged_in') === 'true');
    } catch {
      return false;
    }
  });
  const [isPostsLoading, setIsPostsLoading] = useState<boolean>(true);
  const [isProductsLoading, setIsProductsLoading] = useState<boolean>(true);
  const [isConversationsLoading, setIsConversationsLoading] = useState<boolean>(false);
  const [isOrdersLoading, setIsOrdersLoading] = useState<boolean>(false);
  const [isCartLoading, setIsCartLoading] = useState<boolean>(false);

  // Collect all known usernames and emails for strict registration uniqueness validation
  const allRegisteredUsernames = useMemo(() => {
    const list: string[] = [];
    const registeredStr = localStorage.getItem('socialcart_registered_users');
    if (registeredStr) {
      try {
        const parsed = JSON.parse(registeredStr);
        if (Array.isArray(parsed)) {
          parsed.forEach((u: any) => {
            if (u && u.username && !FAKE_USERNAMES.has(u.username.toLowerCase())) {
              list.push(u.username);
            }
          });
        }
      } catch {}
    }
    return list;
  }, [isAuthModalOpen]);

  const allRegisteredEmails = useMemo(() => {
    const list: string[] = [];
    const registeredStr = localStorage.getItem('socialcart_registered_users');
    if (registeredStr) {
      try {
        const parsed = JSON.parse(registeredStr);
        if (Array.isArray(parsed)) {
          parsed.forEach((u: any) => {
            if (u && u.email && !FAKE_USERNAMES.has(u.username?.toLowerCase())) {
              list.push(u.email);
            }
          });
        }
      } catch {}
    }
    return list;
  }, [isAuthModalOpen]);

  // Core State
  const [currentUser, setCurrentUser] = useState<User>(() => {
    const saved = localStorage.getItem('socialcart_user');
    if (saved) {
      try {
        const u = JSON.parse(saved);
        if (FAKE_USERNAMES.has(u.username?.toLowerCase()) || FAKE_USERNAMES.has(u.id?.toLowerCase()) || !u.id || u.id === 'guest') {
          return GUEST_USER;
        }
        if (!u.sellerReviewsCount || u.sellerReviewsCount === 0) {
          u.sellerRating = 0;
        }
        return sanitizeClientUser(u);
      } catch (e) {
        return GUEST_USER;
      }
    }
    return GUEST_USER;
  });

  const currentUserRef = useRef<User>(currentUser);
  useEffect(() => {
    currentUserRef.current = currentUser;
  }, [currentUser]);

  // Anti-duplicate creation & action locks (prevent accidental double/multi clicking)
  const isCreatingPostRef = useRef(false);
  const isCreatingProductRef = useRef(false);
  const checkoutCompleteInFlightRef = useRef(false);
  const handledTransactionIdsRef = useRef<Set<string>>(new Set());
  const ratingOrderIdsRef = useRef<Set<string>>(new Set());
  const refundingOrderIdsRef = useRef<Set<string>>(new Set());
  const deletingReviewIdsRef = useRef<Set<string>>(new Set());
  const startingConvKeysRef = useRef<Set<string>>(new Set());
  const lastSentMsgRef = useRef<{ key: string; at: number } | null>(null);
  const isLoggingOutRef = useRef(false);
  const deletingPostIdsRef = useRef<Set<string>>(new Set());
  const deletingProductIdsRef = useRef<Set<string>>(new Set());
  const deletingConvIdsRef = useRef<Set<string>>(new Set());
  const submittedReportKeysRef = useRef<Set<string>>(new Set());
  const isUpdatingProfileRef = useRef(false);

  const [posts, setPosts] = useState<Post[]>(() => {
    const saved = localStorage.getItem('socialcart_posts');
    if (!saved) return [];
    try {
      const parsed: Post[] = JSON.parse(saved);
      if (!Array.isArray(parsed)) return [];
      const clean = parsed
        .filter(p => !isFakePost(p))
        .map(p => ({
          ...p,
          author: p.author || {
            username: 'user',
            displayName: 'مستخدم المنصة',
            avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
            isVerified: false
          },
          media: (Array.isArray(p.media) ? p.media : []).map(m => ({
            ...m,
            caption: '' // Ensure no filenames are stored or rendered
          })),
          comments: (Array.isArray(p.comments) ? p.comments : []).filter(c => !isFakeComment(c)),
          likesCount: typeof p.likesCount === 'number' ? p.likesCount : 0,
          likedByMe: false, // Initial state before auth resolution must always be false
          likedUserIds: (Array.isArray(p.likedUserIds) ? p.likedUserIds : []).filter(uid => uid && uid !== 'guest'),
          sharesCount: typeof p.sharesCount === 'number' ? p.sharesCount : 0,
          tags: Array.isArray(p.tags) ? p.tags : []
        }));
      try {
        localStorage.setItem('socialcart_posts', JSON.stringify(clean));
      } catch {}
      return clean;
    } catch {
      return [];
    }
  });

  const [products, setProducts] = useState<Product[]>(() => {
    const saved = localStorage.getItem('socialcart_products');
    if (!saved) return [];
    try {
      const parsed: Product[] = JSON.parse(saved);
      if (!Array.isArray(parsed)) return [];
      const sampleProdIds = new Set(['demo_prod_1', 'demo_prod_2', 'demo_prod_3', 'prod_1', 'prod_2', 'prod_3']);
      const clean = parsed
        .filter(p => {
          if (!p || !p.id || sampleProdIds.has(p.id)) return false;
          if (p.id.startsWith('demo_') || p.id.startsWith('sample_')) return false;
          const sellerName = p.seller?.username?.toLowerCase() || '';
          if (FAKE_USERNAMES.has(sellerName)) return false;
          return true;
        })
        .map(p => {
          const revs = (Array.isArray(p.reviews) ? p.reviews : []).filter(r => {
            if (!r || !r.id) return false;
            const buyer = (r.buyerUsername || '').toLowerCase();
            return !FAKE_USERNAMES.has(buyer) && !r.id.startsWith('rev_demo_');
          });
          const actualCount = revs.length;
          const actualRating = actualCount > 0
            ? Number((revs.reduce((s, r) => s + Number(r.rating || 0), 0) / actualCount).toFixed(1))
            : 0;

          return {
            ...p,
            media: Array.isArray(p.media) ? p.media : [],
            reviews: revs,
            rating: actualRating,
            seller: {
              ...(p.seller || {
                username: 'seller',
                displayName: 'بائع المنصة',
                avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
                isVerified: false,
                rating: actualRating,
                reviewsCount: actualCount,
                trustScore: 98
              }),
              rating: actualRating,
              reviewsCount: actualCount
            }
          };
        });
      try {
        localStorage.setItem('socialcart_products', JSON.stringify(clean));
      } catch {}
      return clean;
    } catch {
      return [];
    }
  });

  const [orders, setOrders] = useState<Order[]>(() => {
    return loadUserOrders(currentUser.id, currentUser.email);
  });

  const [cartItems, setCartItems] = useState<CartItem[]>(() => {
    return loadUserCart(currentUser.id);
  });

  const [conversations, setConversations] = useState<Conversation[]>(() => {
    return loadUserConversations(currentUser.id, currentUser.username);
  });

  const [selectedSocialConvId, setSelectedSocialConvId] = useState<string | null>(null);
  const [selectedMarketConvId, setSelectedMarketConvId] = useState<string | null>(null);
  const [notifications, setNotifications] = useState<NotificationItem[]>(() => {
    return loadUserNotifications(currentUser.id);
  });

  // Cursor Pagination State (posts, products, conversations, orders)
  const PAGE_LIMIT = 20;
  const [postsCursor, setPostsCursor] = useState<string | null>(null);
  const [postsHasMore, setPostsHasMore] = useState<boolean>(false);
  const [isLoadingMorePosts, setIsLoadingMorePosts] = useState<boolean>(false);
  const [serverAvailableTags, setServerAvailableTags] = useState<string[]>([]);
  const postsHasMoreRef = useRef<boolean>(false);
  useEffect(() => { postsHasMoreRef.current = postsHasMore; }, [postsHasMore]);

  const [productsCursor, setProductsCursor] = useState<string | null>(null);
  const [productsHasMore, setProductsHasMore] = useState<boolean>(false);
  const [isLoadingMoreProducts, setIsLoadingMoreProducts] = useState<boolean>(false);
  const productsHasMoreRef = useRef<boolean>(false);
  useEffect(() => { productsHasMoreRef.current = productsHasMore; }, [productsHasMore]);

  const [convsCursor, setConvsCursor] = useState<string | null>(null);
  const [convsHasMore, setConvsHasMore] = useState<boolean>(false);
  const [isLoadingMoreConvs, setIsLoadingMoreConvs] = useState<boolean>(false);
  const [serverUnreadSocialCount, setServerUnreadSocialCount] = useState<number | null>(null);
  const [serverUnreadMarketCount, setServerUnreadMarketCount] = useState<number | null>(null);

  const [ordersCursor, setOrdersCursor] = useState<string | null>(null);
  const [ordersHasMore, setOrdersHasMore] = useState<boolean>(false);
  const [isLoadingMoreOrders, setIsLoadingMoreOrders] = useState<boolean>(false);

  // Separate Server-Side Search State (never overwrites main lists, localStorage, ProfileView, or unread badges)
  interface ServerSearchState<T> {
    items: T[];
    cursor: string | null;
    hasMore: boolean;
    isLoading: boolean;
    isLoadingMore: boolean;
    error: string | null;
    active: boolean;
  }
  const createEmptySearch = <T,>(): ServerSearchState<T> => ({
    items: [],
    cursor: null,
    hasMore: false,
    isLoading: false,
    isLoadingMore: false,
    error: null,
    active: false
  });

  const [postsSearch, setPostsSearch] = useState<ServerSearchState<Post>>(() => createEmptySearch<Post>());
  const postsSearchRef = useRef<ServerSearchState<Post>>(postsSearch);
  useEffect(() => { postsSearchRef.current = postsSearch; }, [postsSearch]);
  const postsSearchSeqRef = useRef(0);
  const postsSearchAbortRef = useRef<AbortController | null>(null);
  const postsSearchParamsRef = useRef<{ q: string; tag: string | null }>({ q: '', tag: null });
  const [postsSearchResetKey, setPostsSearchResetKey] = useState(0);

  const [productsSearch, setProductsSearch] = useState<ServerSearchState<Product>>(() => createEmptySearch<Product>());
  const productsSearchRef = useRef<ServerSearchState<Product>>(productsSearch);
  useEffect(() => { productsSearchRef.current = productsSearch; }, [productsSearch]);
  const productsSearchSeqRef = useRef(0);
  const productsSearchAbortRef = useRef<AbortController | null>(null);
  const productsSearchParamsRef = useRef<{ q: string; category: string; sortBy: 'rating' | 'sales' | 'price-asc' | 'price-desc' }>({
    q: '',
    category: 'الكل',
    sortBy: 'rating'
  });
  const [productsSearchResetKey, setProductsSearchResetKey] = useState(0);

  const [convsSearch, setConvsSearch] = useState<ServerSearchState<Conversation>>(() => createEmptySearch<Conversation>());
  const convsSearchRef = useRef<ServerSearchState<Conversation>>(convsSearch);
  useEffect(() => { convsSearchRef.current = convsSearch; }, [convsSearch]);
  const convsSearchSeqRef = useRef(0);
  const convsSearchAbortRef = useRef<AbortController | null>(null);
  const convsSearchParamsRef = useRef<{ q: string; type: 'social' | 'market' }>({ q: '', type: 'social' });

  const [ordersSearch, setOrdersSearch] = useState<ServerSearchState<Order>>(() => createEmptySearch<Order>());
  const ordersSearchRef = useRef<ServerSearchState<Order>>(ordersSearch);
  useEffect(() => { ordersSearchRef.current = ordersSearch; }, [ordersSearch]);
  const ordersSearchSeqRef = useRef(0);
  const ordersSearchAbortRef = useRef<AbortController | null>(null);
  const ordersSearchParamsRef = useRef<{ q: string }>({ q: '' });

  const resetPostsSearch = useCallback(() => {
    postsSearchSeqRef.current += 1;
    postsSearchAbortRef.current?.abort();
    postsSearchAbortRef.current = null;
    postsSearchParamsRef.current = { q: '', tag: null };
    const empty = createEmptySearch<Post>();
    postsSearchRef.current = empty;
    setPostsSearch(prev => (prev.active || prev.isLoading || prev.isLoadingMore || prev.error || prev.items.length > 0 ? empty : prev));
  }, []);

  const resetProductsSearch = useCallback(() => {
    productsSearchSeqRef.current += 1;
    productsSearchAbortRef.current?.abort();
    productsSearchAbortRef.current = null;
    productsSearchParamsRef.current = { q: '', category: 'الكل', sortBy: 'rating' };
    const empty = createEmptySearch<Product>();
    productsSearchRef.current = empty;
    setProductsSearch(prev => (prev.active || prev.isLoading || prev.isLoadingMore || prev.error || prev.items.length > 0 ? empty : prev));
  }, []);

  const resetConvsSearch = useCallback(() => {
    convsSearchSeqRef.current += 1;
    convsSearchAbortRef.current?.abort();
    convsSearchAbortRef.current = null;
    convsSearchParamsRef.current = { q: '', type: 'social' };
    const empty = createEmptySearch<Conversation>();
    convsSearchRef.current = empty;
    setConvsSearch(prev => (prev.active || prev.isLoading || prev.isLoadingMore || prev.error || prev.items.length > 0 ? empty : prev));
  }, []);

  const resetOrdersSearch = useCallback(() => {
    ordersSearchSeqRef.current += 1;
    ordersSearchAbortRef.current?.abort();
    ordersSearchAbortRef.current = null;
    ordersSearchParamsRef.current = { q: '' };
    const empty = createEmptySearch<Order>();
    ordersSearchRef.current = empty;
    setOrdersSearch(prev => (prev.active || prev.isLoading || prev.isLoadingMore || prev.error || prev.items.length > 0 ? empty : prev));
  }, []);

  const abortAllSearchRequests = useCallback((resetPrivateOnly = false) => {
    resetConvsSearch();
    resetOrdersSearch();
    if (!resetPrivateOnly) {
      resetPostsSearch();
      resetProductsSearch();
    }
  }, [resetConvsSearch, resetOrdersSearch, resetPostsSearch, resetProductsSearch]);

  useEffect(() => {
    if (activeTab !== 'feed') resetPostsSearch();
    if (activeTab !== 'marketplace') resetProductsSearch();
    if (activeTab !== 'messages') resetConvsSearch();
    if (activeTab !== 'purchases') resetOrdersSearch();
  }, [activeTab, resetPostsSearch, resetProductsSearch, resetConvsSearch, resetOrdersSearch]);

  const updatePostsSearchItems = useCallback((updater: (items: Post[]) => Post[]) => {
    const cur = postsSearchRef.current;
    if (!cur.active && cur.items.length === 0) return;
    const nextItems = updater(cur.items);
    const nextState = { ...cur, items: nextItems };
    postsSearchRef.current = nextState;
    setPostsSearch(prev => (prev.active || prev.items.length > 0 ? { ...prev, items: updater(prev.items) } : prev));
  }, []);

  const updateProductsSearchItems = useCallback((updater: (items: Product[]) => Product[]) => {
    const cur = productsSearchRef.current;
    if (!cur.active && cur.items.length === 0) return;
    const nextItems = updater(cur.items);
    const nextState = { ...cur, items: nextItems };
    productsSearchRef.current = nextState;
    setProductsSearch(prev => (prev.active || prev.items.length > 0 ? { ...prev, items: updater(prev.items) } : prev));
  }, []);

  const updateConvsSearchItems = useCallback((updater: (items: Conversation[]) => Conversation[]) => {
    const cur = convsSearchRef.current;
    if (!cur.active && cur.items.length === 0) return;
    const nextItems = updater(cur.items);
    const nextState = { ...cur, items: nextItems };
    convsSearchRef.current = nextState;
    setConvsSearch(prev => (prev.active || prev.items.length > 0 ? { ...prev, items: updater(prev.items) } : prev));
  }, []);

  const updateOrdersSearchItems = useCallback((updater: (items: Order[]) => Order[]) => {
    const cur = ordersSearchRef.current;
    if (!cur.active && cur.items.length === 0) return;
    const nextItems = updater(cur.items);
    const nextState = { ...cur, items: nextItems };
    ordersSearchRef.current = nextState;
    setOrdersSearch(prev => (prev.active || prev.items.length > 0 ? { ...prev, items: updater(prev.items) } : prev));
  }, []);

  const findPostInAll = useCallback((postId: string): Post | undefined => {
    return postsRef.current.find(p => p.id === postId) || postsSearchRef.current.items.find(p => p.id === postId);
  }, []);

  const findProductInAll = useCallback((productId: string): Product | undefined => {
    return productsRef.current.find(p => p.id === productId) || productsSearchRef.current.items.find(p => p.id === productId);
  }, []);

  const findConvInAll = useCallback((convId: string): Conversation | undefined => {
    return conversationsRef.current.find(c => c.id === convId) || convsSearchRef.current.items.find(c => c.id === convId);
  }, []);

  const findOrderInAll = useCallback((orderId: string): Order | undefined => {
    return ordersRef.current.find(o => o.id === orderId) || ordersSearchRef.current.items.find(o => o.id === orderId);
  }, []);

  // Track user switches to smoothly swap cart, orders, and messages
  const previousUserIdRef = useRef<string>(currentUser.id);
  const cartSyncedUserIdRef = useRef<string | null>(null);
  const cartMutationEpochRef = useRef<number>(0);
  const cartSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cartSaveAbortRef = useRef<AbortController | null>(null);
  const lastSyncedCartJsonRef = useRef<string>('');
  const ordersRef = useRef<Order[]>(orders);
  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);
  const productsRef = useRef<Product[]>(products);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);
  const conversationsRef = useRef<Conversation[]>(conversations);
  useEffect(() => {
    conversationsRef.current = conversations;
  }, [conversations]);

  useEffect(() => {
    const prevId = previousUserIdRef.current;
    const currentId = currentUser.id;
    let cancelled = false;

    if (prevId !== currentId) {
      // 1. Cart: If logging in from guest with items in guest cart, merge them into user cart!
      if (prevId === 'guest' && currentId !== 'guest') {
        const guestCart = loadUserCart('guest');
        const localUserCart = loadUserCart(currentId);
        const epochAtStart = cartMutationEpochRef.current;
        const syncEpochAtStart = sessionEpochRef.current;

        setIsCartLoading(true);
        fetchRemoteCart(currentId, getActiveSyncSignal())
          .then(({ items: remoteCart, authoritative, version: serverVersion }) => {
            if (cancelled || cartMutationEpochRef.current !== epochAtStart || sessionEpochRef.current !== syncEpochAtStart) return;
            if (authoritative && typeof serverVersion === 'number' && serverVersion > cartMutationEpochRef.current) {
              cartMutationEpochRef.current = serverVersion;
            }
            const baseCart = authoritative ? remoteCart : localUserCart;
            const mergedCart = [...baseCart];
            guestCart.forEach(gItem => {
              const existingIdx = mergedCart.findIndex(i => i.product.id === gItem.product.id);
              if (existingIdx >= 0) {
                mergedCart[existingIdx] = {
                  ...mergedCart[existingIdx],
                  quantity: mergedCart[existingIdx].quantity + gItem.quantity
                };
              } else {
                mergedCart.push(gItem);
              }
            });
            const mergedJson = JSON.stringify(mergedCart);
            setCartItems(mergedCart);
            try {
              localStorage.setItem(getUserStorageKey('socialcart_cart', currentId), mergedJson);
              localStorage.removeItem(getUserStorageKey('socialcart_cart', 'guest'));
            } catch {}
            cartSyncedUserIdRef.current = currentId;
            if (guestCart.length > 0 || !authoritative) {
              const saveVer = cartMutationEpochRef.current + 1;
              cartMutationEpochRef.current = saveVer;
              void saveRemoteCart(currentId, mergedCart, getActiveSyncSignal(), saveVer).then(async (res) => {
                if (cancelled || sessionEpochRef.current !== syncEpochAtStart) return;
                if (res.ok && res.stale && typeof res.version === 'number') {
                  const retryVer = Math.max(cartMutationEpochRef.current, res.version) + 1;
                  cartMutationEpochRef.current = retryVer;
                  const retryRes = await saveRemoteCart(currentId, mergedCart, getActiveSyncSignal(), retryVer);
                  if (retryRes.ok && !retryRes.stale) {
                    lastSyncedCartJsonRef.current = mergedJson;
                    if (typeof retryRes.version === 'number' && retryRes.version > cartMutationEpochRef.current) {
                      cartMutationEpochRef.current = retryRes.version;
                    }
                  }
                } else if (res.ok && !res.stale) {
                  lastSyncedCartJsonRef.current = mergedJson;
                  if (typeof res.version === 'number' && res.version > cartMutationEpochRef.current) {
                    cartMutationEpochRef.current = res.version;
                  }
                }
              });
            } else {
              lastSyncedCartJsonRef.current = mergedJson;
            }
          })
          .finally(() => {
            if (!cancelled) setIsCartLoading(false);
          });
      } else {
        cartSyncedUserIdRef.current = null;
        lastSyncedCartJsonRef.current = '';
        cartMutationEpochRef.current = 0;
        if (cartSaveTimerRef.current) {
          clearTimeout(cartSaveTimerRef.current);
          cartSaveTimerRef.current = null;
        }
        if (cartSaveAbortRef.current) {
          try { cartSaveAbortRef.current.abort(); } catch {}
          cartSaveAbortRef.current = null;
        }
        setCartItems(loadUserCart(currentId));
        if (currentId !== 'guest') {
          const epochAtStart = cartMutationEpochRef.current;
          const syncEpochAtStart = sessionEpochRef.current;
          setIsCartLoading(true);
          fetchRemoteCart(currentId, getActiveSyncSignal())
            .then(({ items: remoteCart, authoritative, version: serverVersion }) => {
              if (cancelled || cartMutationEpochRef.current !== epochAtStart || sessionEpochRef.current !== syncEpochAtStart) return;
              if (authoritative) {
                if (typeof serverVersion === 'number' && serverVersion > cartMutationEpochRef.current) {
                  cartMutationEpochRef.current = serverVersion;
                }
                const remoteJson = JSON.stringify(remoteCart);
                lastSyncedCartJsonRef.current = remoteJson;
                setCartItems(remoteCart);
                try {
                  localStorage.setItem(getUserStorageKey('socialcart_cart', currentId), remoteJson);
                } catch {}
              }
              cartSyncedUserIdRef.current = currentId;
            })
            .finally(() => {
              if (!cancelled) setIsCartLoading(false);
            });
        } else {
          setIsCartLoading(false);
        }
      }

      // 2. Orders / Purchases: Load user-specific orders
      setOrders(loadUserOrders(currentId, currentUser.email));

      // 3. Conversations / Messages: Load user-specific conversations isolated to current user
      setConversations(loadUserConversations(currentId, currentUser.username));

      // 4. Notifications: Load user-specific notifications
      setNotifications(loadUserNotifications(currentId));

      // 5. Update posts likedByMe flag for current user accurately (strictly false if guest)
      const isGuest = !currentUser.id || currentUser.id === 'guest' || !currentUser.email;
      setPosts(prev => prev.map(p => ({
        ...p,
        likedByMe: isGuest ? false : isPostLikedByUser(p, currentUser)
      })));

      previousUserIdRef.current = currentId;
    } else if (currentId !== 'guest' && cartSyncedUserIdRef.current !== currentId) {
      // Initial mount while already logged in: sync cart from server
      const epochAtStart = cartMutationEpochRef.current;
      const syncEpochAtStart = sessionEpochRef.current;
      setIsCartLoading(true);
      fetchRemoteCart(currentId, getActiveSyncSignal())
        .then(({ items: remoteCart, authoritative, version: serverVersion }) => {
          if (cancelled || cartMutationEpochRef.current !== epochAtStart || sessionEpochRef.current !== syncEpochAtStart) return;
          if (authoritative) {
            if (typeof serverVersion === 'number' && serverVersion > cartMutationEpochRef.current) {
              cartMutationEpochRef.current = serverVersion;
            }
            const remoteJson = JSON.stringify(remoteCart);
            lastSyncedCartJsonRef.current = remoteJson;
            setCartItems(remoteCart);
            try {
              localStorage.setItem(getUserStorageKey('socialcart_cart', currentId), remoteJson);
            } catch {}
          }
          cartSyncedUserIdRef.current = currentId;
        })
        .finally(() => {
          if (!cancelled) setIsCartLoading(false);
        });
    }

    return () => {
      cancelled = true;
      setIsCartLoading(false);
    };
  }, [currentUser.id]);

  // Save per-user changes to storage (strictly scoped to current user ID, debounced & versioned remotely)
  useEffect(() => {
    if (previousUserIdRef.current !== currentUser.id) return;
    const key = getUserStorageKey('socialcart_cart', currentUser.id);
    const currentJson = JSON.stringify(cartItems);
    try {
      localStorage.setItem(key, currentJson);
    } catch (err) {
      console.warn('Notice: localStorage cart save:', err);
    }
    if (
      currentUser.id !== 'guest' &&
      (cartSyncedUserIdRef.current === currentUser.id || cartMutationEpochRef.current > 0) &&
      currentJson !== lastSyncedCartJsonRef.current
    ) {
      if (cartSaveTimerRef.current) {
        clearTimeout(cartSaveTimerRef.current);
      }
      const targetUserId = currentUser.id;
      const snapshotItems = cartItems;
      const snapshotJson = currentJson;
      const versionAtSchedule = cartMutationEpochRef.current;
      cartSaveTimerRef.current = setTimeout(() => {
        cartSaveTimerRef.current = null;
        if (cartSaveAbortRef.current) {
          try { cartSaveAbortRef.current.abort(); } catch {}
        }
        const ac = new AbortController();
        cartSaveAbortRef.current = ac;
        const activeSig = getActiveSyncSignal();
        const onActiveAbort = () => {
          try { ac.abort(); } catch {}
        };
        if (activeSig.aborted) {
          onActiveAbort();
          return;
        }
        activeSig.addEventListener('abort', onActiveAbort, { once: true });
        saveRemoteCart(targetUserId, snapshotItems, ac.signal, versionAtSchedule)
          .then(async (res) => {
            if (ac.signal.aborted || activeSig.aborted || previousUserIdRef.current !== targetUserId) return;
            if (res.ok && res.stale && typeof res.version === 'number') {
              const retryVer = Math.max(cartMutationEpochRef.current, res.version) + 1;
              cartMutationEpochRef.current = retryVer;
              const retryRes = await saveRemoteCart(targetUserId, snapshotItems, ac.signal, retryVer);
              if (ac.signal.aborted || activeSig.aborted || previousUserIdRef.current !== targetUserId) return;
              if (retryRes.ok && !retryRes.stale) {
                lastSyncedCartJsonRef.current = snapshotJson;
                if (typeof retryRes.version === 'number' && retryRes.version > cartMutationEpochRef.current) {
                  cartMutationEpochRef.current = retryRes.version;
                }
              }
            } else if (res.ok && !res.stale) {
              lastSyncedCartJsonRef.current = snapshotJson;
              if (typeof res.version === 'number' && res.version > cartMutationEpochRef.current) {
                cartMutationEpochRef.current = res.version;
              }
            }
          })
          .finally(() => {
            activeSig.removeEventListener('abort', onActiveAbort);
            if (cartSaveAbortRef.current === ac) {
              cartSaveAbortRef.current = null;
            }
          });
      }, 300);
    }
    return () => {
      if (cartSaveTimerRef.current) {
        clearTimeout(cartSaveTimerRef.current);
        cartSaveTimerRef.current = null;
      }
    };
  }, [cartItems, currentUser.id]);

  const prevOrdersLengthForStorageRef = useRef<number>(orders.length);
  const prevOrdersUserIdForStorageRef = useRef<string>(currentUser.id);
  useEffect(() => {
    const activeUserId = currentUser.id;
    if (previousUserIdRef.current !== activeUserId) return;
    const key = getUserStorageKey('socialcart_orders', activeUserId);
    const snapshot = orders;
    const persistOrders = () => {
      try {
        localStorage.setItem(key, JSON.stringify(snapshot.slice(0, 60)));
      } catch (err) {
        console.warn('Notice: localStorage orders save:', err);
      }
    };

    const userChanged = prevOrdersUserIdForStorageRef.current !== activeUserId;
    if (userChanged) {
      prevOrdersUserIdForStorageRef.current = activeUserId;
      prevOrdersLengthForStorageRef.current = snapshot.length;
      return;
    }

    if (snapshot.length !== prevOrdersLengthForStorageRef.current) {
      prevOrdersLengthForStorageRef.current = snapshot.length;
      persistOrders();
      return;
    }

    const timer = setTimeout(persistOrders, 250);
    window.addEventListener('beforeunload', persistOrders);
    window.addEventListener('pagehide', persistOrders);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', persistOrders);
      window.removeEventListener('pagehide', persistOrders);
    };
  }, [orders, currentUser.id]);

  const prevPostsLengthForStorageRef = useRef<number>(posts.length);
  useEffect(() => {
    const persistPosts = () => {
      try {
        localStorage.setItem('socialcart_posts', JSON.stringify(posts.slice(0, 40)));
      } catch (err) {
        console.warn('Notice: localStorage posts save:', err);
      }
    };

    if (posts.length !== prevPostsLengthForStorageRef.current) {
      prevPostsLengthForStorageRef.current = posts.length;
      persistPosts();
      return;
    }

    const timer = setTimeout(persistPosts, 250);
    window.addEventListener('beforeunload', persistPosts);
    window.addEventListener('pagehide', persistPosts);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', persistPosts);
      window.removeEventListener('pagehide', persistPosts);
    };
  }, [posts]);

  const prevProductsLengthForStorageRef = useRef<number>(products.length);
  useEffect(() => {
    const snapshot = products;
    const persistProducts = () => {
      try {
        localStorage.setItem('socialcart_products', JSON.stringify(snapshot.slice(0, 40)));
      } catch (err) {
        console.warn('Notice: localStorage products save:', err);
      }
    };

    if (snapshot.length !== prevProductsLengthForStorageRef.current) {
      prevProductsLengthForStorageRef.current = snapshot.length;
      persistProducts();
      return;
    }

    const timer = setTimeout(persistProducts, 250);
    window.addEventListener('beforeunload', persistProducts);
    window.addEventListener('pagehide', persistProducts);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', persistProducts);
      window.removeEventListener('pagehide', persistProducts);
    };
  }, [products]);

  const prevConvsLengthForStorageRef = useRef<number>(conversations.length);
  const prevConvsUserIdForStorageRef = useRef<string>(currentUser.id);
  useEffect(() => {
    // Prevent race condition: if user just changed, do NOT save old user conversations into new user key
    const activeUserId = currentUser.id;
    if (previousUserIdRef.current !== activeUserId) return;

    const key = getUserStorageKey('socialcart_conversations', activeUserId);
    const snapshot = conversations;
    const persistConversations = () => {
      try {
        localStorage.setItem(key, JSON.stringify(snapshot.slice(0, 40)));
      } catch (err) {
        console.warn('Notice: localStorage conversations save:', err);
      }

      // Sync active conversations to shared pool strictly keyed by immutable IDs (skip deleted-account chats)
      try {
        const existingPoolRaw = localStorage.getItem('socialcart_shared_conversations_pool');
        const existingPool: Conversation[] = existingPoolRaw ? JSON.parse(existingPoolRaw) : [];
        const poolMap = new Map<string, Conversation>();
        if (Array.isArray(existingPool)) {
          existingPool.forEach(c => { if (c && c.id) poolMap.set(c.id, c); });
        }
        snapshot.forEach(c => {
          if (!c || !c.id) return;
          if (isConversationDeleted(c)) {
            poolMap.delete(c.id);
            return;
          }
          poolMap.set(c.id, { ...c });
        });
        localStorage.setItem('socialcart_shared_conversations_pool', JSON.stringify(Array.from(poolMap.values())));
      } catch {}
    };

    const userChanged = prevConvsUserIdForStorageRef.current !== activeUserId;
    if (userChanged) {
      prevConvsUserIdForStorageRef.current = activeUserId;
      prevConvsLengthForStorageRef.current = snapshot.length;
      return;
    }

    if (snapshot.length !== prevConvsLengthForStorageRef.current) {
      prevConvsLengthForStorageRef.current = snapshot.length;
      persistConversations();
      return;
    }

    const timer = setTimeout(persistConversations, 250);
    window.addEventListener('beforeunload', persistConversations);
    window.addEventListener('pagehide', persistConversations);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', persistConversations);
      window.removeEventListener('pagehide', persistConversations);
    };
  }, [conversations, currentUser.id, currentUser.username, currentUser.displayName, currentUser.avatar]);

  const prevNotifsLengthForStorageRef = useRef<number>(notifications.length);
  const prevNotifsUserIdForStorageRef = useRef<string>(currentUser.id);
  useEffect(() => {
    const activeUserId = currentUser.id;
    if (previousUserIdRef.current !== activeUserId) return;
    const key = getUserStorageKey('socialcart_notifications', activeUserId);
    const snapshot = notifications;
    const persistNotifications = () => {
      try {
        localStorage.setItem(key, JSON.stringify(snapshot.slice(0, 100)));
      } catch (err) {
        console.warn('Notice: localStorage notifications save:', err);
      }
    };

    const userChanged = prevNotifsUserIdForStorageRef.current !== activeUserId;
    if (userChanged) {
      prevNotifsUserIdForStorageRef.current = activeUserId;
      prevNotifsLengthForStorageRef.current = snapshot.length;
      return;
    }

    if (snapshot.length !== prevNotifsLengthForStorageRef.current) {
      prevNotifsLengthForStorageRef.current = snapshot.length;
      persistNotifications();
      return;
    }

    const timer = setTimeout(persistNotifications, 250);
    window.addEventListener('beforeunload', persistNotifications);
    window.addEventListener('pagehide', persistNotifications);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('beforeunload', persistNotifications);
      window.removeEventListener('pagehide', persistNotifications);
    };
  }, [notifications, currentUser.id]);

  // One-time cleanup effect to purge any legacy mock/fake items from browser storage
  useEffect(() => {
    try {
      // 1. Clean registered users
      const reg = localStorage.getItem('socialcart_registered_users');
      if (reg) {
        const parsed = JSON.parse(reg);
        if (Array.isArray(parsed)) {
          const cleanUsers = parsed
            .filter(u => u && u.username && !FAKE_USERNAMES.has(u.username.toLowerCase()))
            .map(u => sanitizeClientUser(u));
          localStorage.setItem('socialcart_registered_users', JSON.stringify(cleanUsers));
        }
      }
      const activeUserStr = localStorage.getItem('socialcart_user');
      if (activeUserStr) {
        const parsedActive = JSON.parse(activeUserStr);
        if (parsedActive && 'password' in parsedActive) {
          localStorage.setItem('socialcart_user', JSON.stringify(sanitizeClientUser(parsedActive)));
        }
      }

      // 2. Clean posts
      const postsRaw = localStorage.getItem('socialcart_posts');
      if (postsRaw) {
        const parsedPosts = JSON.parse(postsRaw);
        if (Array.isArray(parsedPosts)) {
          const cleanPosts = parsedPosts
            .filter(p => !isFakePost(p))
            .map(p => ({
              ...p,
              comments: (Array.isArray(p.comments) ? p.comments : []).filter(c => !isFakeComment(c))
            }));
          localStorage.setItem('socialcart_posts', JSON.stringify(cleanPosts));
        }
      }

      // 3. Clean products
      const prodRaw = localStorage.getItem('socialcart_products');
      if (prodRaw) {
        const parsedProds = JSON.parse(prodRaw);
        if (Array.isArray(parsedProds)) {
          const cleanProds = parsedProds.filter(p => {
            if (!p || !p.id) return false;
            if (p.id.startsWith('demo_') || p.id.startsWith('sample_')) return false;
            const seller = p.seller?.username?.toLowerCase() || '';
            return !FAKE_USERNAMES.has(seller);
          });
          localStorage.setItem('socialcart_products', JSON.stringify(cleanProds));
        }
      }
    } catch {}
  }, []);

  const postsRef = useRef<Post[]>(posts);
  useEffect(() => {
    postsRef.current = posts;
  }, [posts]);

  const pendingLikeCountsRef = useRef<Map<string, number>>(new Map());
  const pendingCommentCountsRef = useRef<Map<string, number>>(new Map());
  const pendingCreatePostIdsRef = useRef<Set<string>>(new Set());
  const pendingCreateProductIdsRef = useRef<Set<string>>(new Set());
  const likeQueueRef = useRef<Map<string, Promise<void>>>(new Map());
  const commentQueueRef = useRef<Map<string, Promise<void>>>(new Map());

  const getMergePostOptions = useCallback(() => {
    const pendingLikes = new Set<string>();
    pendingLikeCountsRef.current.forEach((count, postId) => {
      if (count > 0) pendingLikes.add(postId);
    });
    const pendingComments = new Set<string>();
    pendingCommentCountsRef.current.forEach((count, postId) => {
      if (count > 0) pendingComments.add(postId);
    });
    return {
      pendingLikePostIds: pendingLikes,
      pendingCommentPostIds: pendingComments,
      pendingCreatePostIds: pendingCreatePostIdsRef.current,
      deletedPostIds: getDeletedPostIds(),
      deletedCommentIds: getDeletedCommentIds()
    };
  }, []);

  // 1. Real-time Subscription and Remote Synchronization for Posts (cursor-paginated)
  useEffect(() => {
    let active = true;
    fetchRemotePostsPage({ limit: PAGE_LIMIT })
      .then(({ page, epoch }) => {
        if (!active || !page || epoch !== getPostMutationEpoch()) return;
        setPostsCursor(page.nextCursor);
        setPostsHasMore(page.hasMore);
        if (Array.isArray(page.meta?.availableTags)) {
          setServerAvailableTags(page.meta.availableTags);
        }
        setPosts(prev => mergePostLists(prev, page.items, currentUserRef.current, {
          ...getMergePostOptions(),
          isAuthoritativeSnapshot: !page.hasMore,
          isPartialPage: page.hasMore
        }));
      })
      .finally(() => {
        if (active) setIsPostsLoading(false);
      });

    const unsubPosts = subscribeToRemotePosts((updatedPosts, isAuthoritative) => {
      if (Array.isArray(updatedPosts) && (isAuthoritative || updatedPosts.length > 0)) {
        if (active) setIsPostsLoading(false);
        setPosts(prev => mergePostLists(prev, updatedPosts, currentUserRef.current, {
          ...getMergePostOptions(),
          isAuthoritativeSnapshot: Boolean(isAuthoritative) && !postsHasMoreRef.current,
          isPartialPage: postsHasMoreRef.current
        }));
      }
    });

    return () => {
      active = false;
      unsubPosts();
    };
  }, [getMergePostOptions]);

  const handleLoadMorePosts = useCallback(async () => {
    if (!postsHasMore || !postsCursor || isLoadingMorePosts) return;
    setIsLoadingMorePosts(true);
    try {
      const { page, epoch } = await fetchRemotePostsPage({ limit: PAGE_LIMIT, cursor: postsCursor });
      if (!page || epoch !== getPostMutationEpoch()) return;
      setPostsCursor(page.nextCursor);
      setPostsHasMore(page.hasMore);
      if (Array.isArray(page.meta?.availableTags)) {
        setServerAvailableTags(page.meta.availableTags);
      }
      setPosts(prev => mergePostLists(prev, page.items, currentUserRef.current, {
        ...getMergePostOptions(),
        isAuthoritativeSnapshot: false,
        isPartialPage: true
      }));
    } finally {
      setIsLoadingMorePosts(false);
    }
  }, [postsHasMore, postsCursor, isLoadingMorePosts, getMergePostOptions]);

  const handleSearchPosts = useCallback(async (params: { q: string; tag: string | null }) => {
    const cleanQ = (params.q || '').trim();
    const cleanTag = params.tag ? params.tag.trim().replace(/^#/, '') : '';
    postsSearchParamsRef.current = { q: cleanQ, tag: cleanTag || null };
    postsSearchAbortRef.current?.abort();

    if (!cleanQ && !cleanTag) {
      postsSearchSeqRef.current += 1;
      postsSearchAbortRef.current = null;
      const empty = createEmptySearch<Post>();
      postsSearchRef.current = empty;
      setPostsSearch(empty);
      return;
    }

    const seq = ++postsSearchSeqRef.current;
    const controller = new AbortController();
    postsSearchAbortRef.current = controller;
    setPostsSearch(prev => ({
      ...prev,
      active: true,
      isLoading: true,
      isLoadingMore: false,
      error: null,
      items: prev.active ? prev.items : []
    }));

    const res = await fetchRemotePostsPage({
      limit: PAGE_LIMIT,
      q: cleanQ || undefined,
      tag: cleanTag || undefined,
      signal: controller.signal
    });
    if (res.aborted || seq !== postsSearchSeqRef.current) return;

    if (!res.ok || !res.page) {
      const errState: ServerSearchState<Post> = {
        items: [],
        cursor: null,
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        error: 'تعذر البحث في المنشورات حالياً. يرجى المحاولة مرة أخرى.',
        active: true
      };
      postsSearchRef.current = errState;
      setPostsSearch(errState);
      return;
    }

    const nextState: ServerSearchState<Post> = {
      items: res.page.items,
      cursor: res.page.nextCursor,
      hasMore: res.page.hasMore,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      active: true
    };
    postsSearchRef.current = nextState;
    setPostsSearch(nextState);
  }, []);

  const handleLoadMorePostsSearch = useCallback(async () => {
    const cur = postsSearchRef.current;
    if (!cur.active || !cur.hasMore || !cur.cursor || cur.isLoadingMore || cur.isLoading) return;
    const seq = postsSearchSeqRef.current;
    const controller = new AbortController();
    postsSearchAbortRef.current = controller;
    setPostsSearch(prev => ({ ...prev, isLoadingMore: true, error: null }));

    const res = await fetchRemotePostsPage({
      limit: PAGE_LIMIT,
      cursor: cur.cursor,
      q: postsSearchParamsRef.current.q || undefined,
      tag: postsSearchParamsRef.current.tag || undefined,
      signal: controller.signal
    });
    if (res.aborted || seq !== postsSearchSeqRef.current) return;

    if (!res.ok || !res.page) {
      setPostsSearch(prev => ({
        ...prev,
        isLoadingMore: false,
        error: 'تعذر تحميل المزيد من نتائج البحث.'
      }));
      return;
    }

    setPostsSearch(prev => {
      const map = new Map<string, Post>();
      prev.items.forEach(p => { if (p && p.id) map.set(p.id, p); });
      res.page!.items.forEach(p => { if (p && p.id && !map.has(p.id)) map.set(p.id, p); });
      const next: ServerSearchState<Post> = {
        ...prev,
        items: Array.from(map.values()),
        cursor: res.page!.nextCursor,
        hasMore: res.page!.hasMore,
        isLoadingMore: false,
        error: null
      };
      postsSearchRef.current = next;
      return next;
    });
  }, []);

  // 2. Real-time Subscription and Remote Synchronization for Products
  const mergeProductLists = useCallback((prev: Product[], remote: Product[], isAuthoritative: boolean): Product[] => {
    const deletedProds = getDeletedProductIds();
    const deletedRevs = getDeletedReviewIds();

    const sanitizeProd = (p: Product): Product => {
      const revs = (Array.isArray(p.reviews) ? p.reviews : []).filter(
        r => r && r.id && !deletedRevs.has(r.id)
      );
      const count = revs.length;
      const avg = count > 0
        ? Number((revs.reduce((s, r) => s + Number(r.rating || 0), 0) / count).toFixed(1))
        : 0;
      return {
        ...p,
        reviews: revs,
        seller: p.seller
          ? {
              ...p.seller,
              rating: avg,
              reviewsCount: count
            }
          : p.seller
      };
    };

    const map = new Map<string, Product>();
    remote.forEach(p => {
      if (p && p.id && !deletedProds.has(p.id)) {
        map.set(p.id, sanitizeProd(p));
      }
    });

    if (isAuthoritative) {
      // Only preserve local products currently mid-creation; removed server products disappear cleanly
      prev.forEach(p => {
        if (p && p.id && !deletedProds.has(p.id) && pendingCreateProductIdsRef.current.has(p.id) && !map.has(p.id)) {
          map.set(p.id, sanitizeProd(p));
        }
      });
    } else {
      prev.forEach(p => {
        if (p && p.id && !deletedProds.has(p.id) && !map.has(p.id)) {
          map.set(p.id, sanitizeProd(p));
        }
      });
    }

    return Array.from(map.values()).sort((a, b) => {
      const tA = new Date(a.createdAt || 0).getTime() || 0;
      const tB = new Date(b.createdAt || 0).getTime() || 0;
      return tB - tA;
    });
  }, []);

  useEffect(() => {
    let active = true;
    fetchRemoteProductsPage({ limit: PAGE_LIMIT, sortBy: 'rating' })
      .then(({ page, epoch }) => {
        if (!active || !page || epoch !== getProductMutationEpoch()) return;
        setProductsCursor(page.nextCursor);
        setProductsHasMore(page.hasMore);
        setProducts(prev => mergeProductLists(prev, page.items, !page.hasMore));
      })
      .finally(() => {
        if (active) setIsProductsLoading(false);
      });

    const unsubProducts = subscribeToRemoteProducts((updatedProducts, isAuthoritative) => {
      if (Array.isArray(updatedProducts) && (isAuthoritative || updatedProducts.length > 0)) {
        if (active) setIsProductsLoading(false);
        // Never wipe older loaded pages when pagination is active
        setProducts(prev => mergeProductLists(prev, updatedProducts, Boolean(isAuthoritative) && !productsHasMoreRef.current));
      }
    });

    return () => {
      active = false;
      unsubProducts();
    };
  }, [mergeProductLists]);

  const handleLoadMoreProducts = useCallback(async () => {
    if (!productsHasMore || !productsCursor || isLoadingMoreProducts) return;
    setIsLoadingMoreProducts(true);
    try {
      const { page, epoch } = await fetchRemoteProductsPage({ limit: PAGE_LIMIT, cursor: productsCursor, sortBy: 'rating' });
      if (!page || epoch !== getProductMutationEpoch()) return;
      setProductsCursor(page.nextCursor);
      setProductsHasMore(page.hasMore);
      setProducts(prev => mergeProductLists(prev, page.items, false));
    } finally {
      setIsLoadingMoreProducts(false);
    }
  }, [productsHasMore, productsCursor, isLoadingMoreProducts, mergeProductLists]);

  const handleSearchProducts = useCallback(async (params: {
    q: string;
    category: string;
    sortBy: 'rating' | 'sales' | 'price-asc' | 'price-desc';
  }) => {
    const cleanQ = (params.q || '').trim();
    const cleanCat = params.category || 'الكل';
    const sortBy = params.sortBy || 'rating';
    productsSearchParamsRef.current = { q: cleanQ, category: cleanCat, sortBy };
    productsSearchAbortRef.current?.abort();

    if (!cleanQ && cleanCat === 'الكل' && sortBy === 'rating') {
      productsSearchSeqRef.current += 1;
      productsSearchAbortRef.current = null;
      const empty = createEmptySearch<Product>();
      productsSearchRef.current = empty;
      setProductsSearch(empty);
      return;
    }

    const seq = ++productsSearchSeqRef.current;
    const controller = new AbortController();
    productsSearchAbortRef.current = controller;
    setProductsSearch(prev => ({
      ...prev,
      active: true,
      isLoading: true,
      isLoadingMore: false,
      error: null,
      items: prev.active ? prev.items : []
    }));

    const res = await fetchRemoteProductsPage({
      limit: PAGE_LIMIT,
      q: cleanQ || undefined,
      category: cleanCat !== 'الكل' ? cleanCat : undefined,
      sortBy,
      signal: controller.signal
    });
    if (res.aborted || seq !== productsSearchSeqRef.current) return;

    if (!res.ok || !res.page) {
      const errState: ServerSearchState<Product> = {
        items: [],
        cursor: null,
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        error: 'تعذر البحث في منتجات المتجر حالياً. يرجى المحاولة مرة أخرى.',
        active: true
      };
      productsSearchRef.current = errState;
      setProductsSearch(errState);
      return;
    }

    const nextState: ServerSearchState<Product> = {
      items: res.page.items,
      cursor: res.page.nextCursor,
      hasMore: res.page.hasMore,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      active: true
    };
    productsSearchRef.current = nextState;
    setProductsSearch(nextState);
  }, []);

  const handleLoadMoreProductsSearch = useCallback(async () => {
    const cur = productsSearchRef.current;
    if (!cur.active || !cur.hasMore || !cur.cursor || cur.isLoadingMore || cur.isLoading) return;
    const seq = productsSearchSeqRef.current;
    const controller = new AbortController();
    productsSearchAbortRef.current = controller;
    setProductsSearch(prev => ({ ...prev, isLoadingMore: true, error: null }));

    const p = productsSearchParamsRef.current;
    const res = await fetchRemoteProductsPage({
      limit: PAGE_LIMIT,
      cursor: cur.cursor,
      q: p.q || undefined,
      category: p.category !== 'الكل' ? p.category : undefined,
      sortBy: p.sortBy,
      signal: controller.signal
    });
    if (res.aborted || seq !== productsSearchSeqRef.current) return;

    if (!res.ok || !res.page) {
      setProductsSearch(prev => ({
        ...prev,
        isLoadingMore: false,
        error: 'تعذر تحميل المزيد من نتائج البحث.'
      }));
      return;
    }

    setProductsSearch(prev => {
      const map = new Map<string, Product>();
      prev.items.forEach(item => { if (item && item.id) map.set(item.id, item); });
      res.page!.items.forEach(item => { if (item && item.id && !map.has(item.id)) map.set(item.id, item); });
      const next: ServerSearchState<Product> = {
        ...prev,
        items: Array.from(map.values()),
        cursor: res.page!.nextCursor,
        hasMore: res.page!.hasMore,
        isLoadingMore: false,
        error: null
      };
      productsSearchRef.current = next;
      return next;
    });
  }, []);

  // 3. Real-time Subscription and Cross-Browser Sync for Conversations & Inquiries
  useEffect(() => {
    abortAllSearchRequests(true);
    setConvsCursor(null);
    setConvsHasMore(false);
    setServerUnreadSocialCount(null);
    setServerUnreadMarketCount(null);

    if (!currentUser.id || currentUser.id === 'guest') {
      setIsConversationsLoading(false);
      return;
    }

    let active = true;
    const syncUsername = currentUserRef.current.username;
    setIsConversationsLoading(true);
    fetchRemoteConversationsPage({ limit: PAGE_LIMIT })
      .then(({ page }) => {
        if (!active || !page) return;
        setConvsCursor(page.nextCursor);
        setConvsHasMore(page.hasMore);
        if (typeof page.meta?.unreadSocialSendersCount === 'number') {
          setServerUnreadSocialCount(page.meta.unreadSocialSendersCount);
        }
        if (typeof page.meta?.unreadMarketSendersCount === 'number') {
          setServerUnreadMarketCount(page.meta.unreadMarketSendersCount);
        }
        const remoteConvs = page.items;
        if (Array.isArray(remoteConvs) && remoteConvs.length > 0) {
        setConversations(prev => {
          const map = new Map<string, Conversation>();
          prev.forEach(c => { if (c && c.id) map.set(c.id, c); });
          remoteConvs.forEach(c => {
            if (!c || !c.id) return;
            const existing = map.get(c.id);
            if (existing) {
              const msgMap = new Map<string, Message>();
              (existing.messages || []).forEach(m => { if (m && m.id) msgMap.set(m.id, m); });
              (c.messages || []).forEach(m => { if (m && m.id) msgMap.set(m.id, m); });
              const mergedMessages = Array.from(msgMap.values()).sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
              );
              const lastMsg = mergedMessages.length > 0 ? mergedMessages[mergedMessages.length - 1] : null;
              map.set(c.id, {
                ...existing,
                ...c,
                lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? 'ملف وسائط مرفق' : '')) : (c.lastMessage || existing.lastMessage),
                lastMessageTime: lastMsg ? lastMsg.createdAt : (c.lastMessageTime || existing.lastMessageTime),
                messages: mergedMessages
              });
            } else {
              const sortedMsgs = (c.messages || []).slice().sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
              );
              const lastMsg = sortedMsgs.length > 0 ? sortedMsgs[sortedMsgs.length - 1] : null;
              map.set(c.id, {
                ...c,
                lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? 'ملف وسائط مرفق' : '')) : c.lastMessage,
                lastMessageTime: lastMsg ? lastMsg.createdAt : c.lastMessageTime,
                messages: sortedMsgs
              });
            }
          });
          const result = Array.from(map.values());
          const userKey = getUserStorageKey('socialcart_conversations', currentUser.id);
          try {
            localStorage.setItem(userKey, JSON.stringify(result));
          } catch {}
          return result;
        });
      }
      })
      .finally(() => {
        if (active) setIsConversationsLoading(false);
      });

    const unsubConvs = subscribeToRemoteConversations(currentUser.id, syncUsername, updatedConvs => {
      if (Array.isArray(updatedConvs)) {
        setConversations(prev => {
          const map = new Map<string, Conversation>();
          prev.forEach(c => { if (c && c.id) map.set(c.id, c); });
          updatedConvs.forEach(c => {
            if (!c || !c.id) return;
            const existing = map.get(c.id);
            if (existing) {
              const msgMap = new Map<string, Message>();
              (existing.messages || []).forEach(m => { if (m && m.id) msgMap.set(m.id, m); });
              (c.messages || []).forEach(m => { if (m && m.id) msgMap.set(m.id, m); });
              const mergedMessages = Array.from(msgMap.values()).sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
              );
              const lastMsg = mergedMessages.length > 0 ? mergedMessages[mergedMessages.length - 1] : null;
              map.set(c.id, {
                ...existing,
                ...c,
                lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? 'ملف وسائط مرفق' : '')) : (c.lastMessage || existing.lastMessage),
                lastMessageTime: lastMsg ? lastMsg.createdAt : (c.lastMessageTime || existing.lastMessageTime),
                messages: mergedMessages
              });
            } else {
              const sortedMsgs = (c.messages || []).slice().sort((a, b) =>
                new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
              );
              const lastMsg = sortedMsgs.length > 0 ? sortedMsgs[sortedMsgs.length - 1] : null;
              map.set(c.id, {
                ...c,
                lastMessage: lastMsg ? (lastMsg.text || (lastMsg.media?.length ? 'ملف وسائط مرفق' : '')) : c.lastMessage,
                lastMessageTime: lastMsg ? lastMsg.createdAt : c.lastMessageTime,
                messages: sortedMsgs
              });
            }
          });
          const result = Array.from(map.values());
          const userKey = getUserStorageKey('socialcart_conversations', currentUser.id);
          try {
            localStorage.setItem(userKey, JSON.stringify(result));
          } catch {}
          return result;
        });
      }
    });

    return () => {
      active = false;
      setIsConversationsLoading(false);
      unsubConvs();
    };
  }, [currentUser.id]);

  const handleLoadMoreConversations = useCallback(async () => {
    if (!convsHasMore || !convsCursor || isLoadingMoreConvs) return;
    setIsLoadingMoreConvs(true);
    try {
      const { page } = await fetchRemoteConversationsPage({ limit: PAGE_LIMIT, cursor: convsCursor });
      if (!page) return;
      setConvsCursor(page.nextCursor);
      setConvsHasMore(page.hasMore);
      if (typeof page.meta?.unreadSocialSendersCount === 'number') {
        setServerUnreadSocialCount(page.meta.unreadSocialSendersCount);
      }
      if (typeof page.meta?.unreadMarketSendersCount === 'number') {
        setServerUnreadMarketCount(page.meta.unreadMarketSendersCount);
      }
      setConversations(prev => {
        const map = new Map<string, Conversation>();
        prev.forEach(c => { if (c && c.id) map.set(c.id, c); });
        page.items.forEach(c => {
          if (c && c.id && !map.has(c.id)) map.set(c.id, c);
        });
        return Array.from(map.values());
      });
    } finally {
      setIsLoadingMoreConvs(false);
    }
  }, [convsHasMore, convsCursor, isLoadingMoreConvs]);

  const handleSearchConversations = useCallback(async (params: { q: string; type: 'social' | 'market' }) => {
    const cleanQ = (params.q || '').trim();
    const convType = params.type || 'social';
    convsSearchParamsRef.current = { q: cleanQ, type: convType };
    convsSearchAbortRef.current?.abort();

    if (!cleanQ || !currentUserRef.current.id || currentUserRef.current.id === 'guest') {
      convsSearchSeqRef.current += 1;
      convsSearchAbortRef.current = null;
      const empty = createEmptySearch<Conversation>();
      convsSearchRef.current = empty;
      setConvsSearch(empty);
      return;
    }

    const seq = ++convsSearchSeqRef.current;
    const ownerIdAtStart = currentUserRef.current.id;
    const controller = new AbortController();
    convsSearchAbortRef.current = controller;
    setConvsSearch(prev => ({
      ...prev,
      active: true,
      isLoading: true,
      isLoadingMore: false,
      error: null,
      items: prev.active ? prev.items : []
    }));

    const res = await fetchRemoteConversationsPage({
      limit: PAGE_LIMIT,
      type: convType,
      q: cleanQ,
      signal: controller.signal
    });
    if (res.aborted || seq !== convsSearchSeqRef.current || currentUserRef.current.id !== ownerIdAtStart) return;

    if (!res.ok || !res.page) {
      const errState: ServerSearchState<Conversation> = {
        items: [],
        cursor: null,
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        error: 'تعذر البحث في المحادثات حالياً. يرجى المحاولة مرة أخرى.',
        active: true
      };
      convsSearchRef.current = errState;
      setConvsSearch(errState);
      return;
    }

    const nextState: ServerSearchState<Conversation> = {
      items: res.page.items,
      cursor: res.page.nextCursor,
      hasMore: res.page.hasMore,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      active: true
    };
    convsSearchRef.current = nextState;
    setConvsSearch(nextState);
  }, []);

  const handleLoadMoreConversationsSearch = useCallback(async () => {
    const cur = convsSearchRef.current;
    if (!cur.active || !cur.hasMore || !cur.cursor || cur.isLoadingMore || cur.isLoading) return;
    if (!currentUserRef.current.id || currentUserRef.current.id === 'guest') return;
    const seq = convsSearchSeqRef.current;
    const ownerIdAtStart = currentUserRef.current.id;
    const controller = new AbortController();
    convsSearchAbortRef.current = controller;
    setConvsSearch(prev => ({ ...prev, isLoadingMore: true, error: null }));

    const p = convsSearchParamsRef.current;
    const res = await fetchRemoteConversationsPage({
      limit: PAGE_LIMIT,
      cursor: cur.cursor,
      type: p.type,
      q: p.q,
      signal: controller.signal
    });
    if (res.aborted || seq !== convsSearchSeqRef.current || currentUserRef.current.id !== ownerIdAtStart) return;

    if (!res.ok || !res.page) {
      setConvsSearch(prev => ({
        ...prev,
        isLoadingMore: false,
        error: 'تعذر تحميل المزيد من المحادثات.'
      }));
      return;
    }

    setConvsSearch(prev => {
      const map = new Map<string, Conversation>();
      prev.items.forEach(c => { if (c && c.id) map.set(c.id, c); });
      res.page!.items.forEach(c => { if (c && c.id && !map.has(c.id)) map.set(c.id, c); });
      const next: ServerSearchState<Conversation> = {
        ...prev,
        items: Array.from(map.values()),
        cursor: res.page!.nextCursor,
        hasMore: res.page!.hasMore,
        isLoadingMore: false,
        error: null
      };
      convsSearchRef.current = next;
      return next;
    });
  }, []);

  // 4. Remote Persistence for User Orders (cursor-paginated, strict session isolation)
  useEffect(() => {
    if (currentUser.id && currentUser.id !== 'guest') {
      let active = true;
      setIsOrdersLoading(true);
      fetchRemoteOrdersPage({ limit: PAGE_LIMIT, role: 'buyer' })
        .then(({ page }) => {
          if (!active || !page) return;
          setOrdersCursor(page.nextCursor);
          setOrdersHasMore(page.hasMore);
          const remoteOrders = page.items;
          if (Array.isArray(remoteOrders) && remoteOrders.length > 0) {
            setOrders(prev => {
              const map = new Map<string, Order>();
              remoteOrders.forEach(o => { if (o && o.id) map.set(o.id, o); });
              prev.forEach(o => { if (o && o.id && !map.has(o.id)) map.set(o.id, o); });
              const combined = Array.from(map.values());
              const key = getUserStorageKey('socialcart_orders', currentUser.id);
              try {
                localStorage.setItem(key, JSON.stringify(combined.slice(0, 60)));
              } catch {}
              return combined;
            });
          }
        })
        .finally(() => {
          if (active) setIsOrdersLoading(false);
        });
      return () => {
        active = false;
        setIsOrdersLoading(false);
      };
    } else {
      setOrdersCursor(null);
      setOrdersHasMore(false);
      setIsOrdersLoading(false);
    }
  }, [currentUser.id]);

  const handleLoadMoreOrders = useCallback(async () => {
    if (!ordersHasMore || !ordersCursor || isLoadingMoreOrders) return;
    setIsLoadingMoreOrders(true);
    try {
      const { page } = await fetchRemoteOrdersPage({ limit: PAGE_LIMIT, cursor: ordersCursor, role: 'buyer' });
      if (!page) return;
      setOrdersCursor(page.nextCursor);
      setOrdersHasMore(page.hasMore);
      setOrders(prev => {
        const map = new Map<string, Order>();
        prev.forEach(o => { if (o && o.id) map.set(o.id, o); });
        page.items.forEach(o => { if (o && o.id && !map.has(o.id)) map.set(o.id, o); });
        return Array.from(map.values());
      });
    } finally {
      setIsLoadingMoreOrders(false);
    }
  }, [ordersHasMore, ordersCursor, isLoadingMoreOrders]);

  const handleSearchOrders = useCallback(async (params: { q: string }) => {
    const cleanQ = (params.q || '').trim();
    ordersSearchParamsRef.current = { q: cleanQ };
    ordersSearchAbortRef.current?.abort();

    if (!cleanQ || !currentUserRef.current.id || currentUserRef.current.id === 'guest') {
      ordersSearchSeqRef.current += 1;
      ordersSearchAbortRef.current = null;
      const empty = createEmptySearch<Order>();
      ordersSearchRef.current = empty;
      setOrdersSearch(empty);
      return;
    }

    const seq = ++ordersSearchSeqRef.current;
    const ownerIdAtStart = currentUserRef.current.id;
    const controller = new AbortController();
    ordersSearchAbortRef.current = controller;
    setOrdersSearch(prev => ({
      ...prev,
      active: true,
      isLoading: true,
      isLoadingMore: false,
      error: null,
      items: prev.active ? prev.items : []
    }));

    const res = await fetchRemoteOrdersPage({
      limit: PAGE_LIMIT,
      role: 'buyer',
      q: cleanQ,
      signal: controller.signal
    });
    if (res.aborted || seq !== ordersSearchSeqRef.current || currentUserRef.current.id !== ownerIdAtStart) return;

    if (!res.ok || !res.page) {
      const errState: ServerSearchState<Order> = {
        items: [],
        cursor: null,
        hasMore: false,
        isLoading: false,
        isLoadingMore: false,
        error: 'تعذر البحث في سجل المشتريات حالياً. يرجى المحاولة مرة أخرى.',
        active: true
      };
      ordersSearchRef.current = errState;
      setOrdersSearch(errState);
      return;
    }

    const nextState: ServerSearchState<Order> = {
      items: res.page.items,
      cursor: res.page.nextCursor,
      hasMore: res.page.hasMore,
      isLoading: false,
      isLoadingMore: false,
      error: null,
      active: true
    };
    ordersSearchRef.current = nextState;
    setOrdersSearch(nextState);
  }, []);

  const handleLoadMoreOrdersSearch = useCallback(async () => {
    const cur = ordersSearchRef.current;
    if (!cur.active || !cur.hasMore || !cur.cursor || cur.isLoadingMore || cur.isLoading) return;
    if (!currentUserRef.current.id || currentUserRef.current.id === 'guest') return;
    const seq = ordersSearchSeqRef.current;
    const ownerIdAtStart = currentUserRef.current.id;
    const controller = new AbortController();
    ordersSearchAbortRef.current = controller;
    setOrdersSearch(prev => ({ ...prev, isLoadingMore: true, error: null }));

    const res = await fetchRemoteOrdersPage({
      limit: PAGE_LIMIT,
      cursor: cur.cursor,
      role: 'buyer',
      q: ordersSearchParamsRef.current.q,
      signal: controller.signal
    });
    if (res.aborted || seq !== ordersSearchSeqRef.current || currentUserRef.current.id !== ownerIdAtStart) return;

    if (!res.ok || !res.page) {
      setOrdersSearch(prev => ({
        ...prev,
        isLoadingMore: false,
        error: 'تعذر تحميل المزيد من نتائج المشتريات.'
      }));
      return;
    }

    setOrdersSearch(prev => {
      const map = new Map<string, Order>();
      prev.items.forEach(o => { if (o && o.id) map.set(o.id, o); });
      res.page!.items.forEach(o => { if (o && o.id && !map.has(o.id)) map.set(o.id, o); });
      const next: ServerSearchState<Order> = {
        ...prev,
        items: Array.from(map.values()),
        cursor: res.page!.nextCursor,
        hasMore: res.page!.hasMore,
        isLoadingMore: false,
        error: null
      };
      ordersSearchRef.current = next;
      return next;
    });
  }, []);

  // Sync Firebase Auth state & merge with local/server profiles to preserve password, card, bio, etc.
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const savedUserStr = localStorage.getItem('socialcart_user');
        let existingUser: Partial<User> = {};
        if (savedUserStr) {
          try {
            const parsed = JSON.parse(savedUserStr);
            // Strict UID match only — prevents deleted account email reuse from inheriting cached profile data
            if (parsed && parsed.id !== 'guest' && parsed.id === fbUser.uid) {
              existingUser = parsed;
            }
          } catch {}
        }

        const registeredStr = localStorage.getItem('socialcart_registered_users');
        let registeredUsers: User[] = [];
        if (registeredStr) {
          try { registeredUsers = JSON.parse(registeredStr); } catch {}
        }
        const matchedReg = registeredUsers.find(u => u.id && u.id === fbUser.uid);

        // Also check if server has saved profile for this specific user (deduplicated)
        let serverUser: Partial<User> = {};
        try {
          const fetchedByUid = await fetchRemoteUser(fbUser.uid);
          if (fetchedByUid) {
            serverUser = fetchedByUid;
          } else if (fbUser.email) {
            const fetchedByEmail = await fetchRemoteUser(fbUser.email);
            if (fetchedByEmail) serverUser = fetchedByEmail;
          }
        } catch {}

        // Priority resolution: Firebase auth email or explicit matched email
        const resolvedEmail = fbUser.email || existingUser.email || serverUser.email || matchedReg?.email || '';

        // Card state must strictly respect explicit deletions (null) and updates
        let resolvedCard: SavedCard | null = null;
        if (existingUser.savedCard !== undefined) {
          resolvedCard = existingUser.savedCard;
        } else if (serverUser.savedCard !== undefined) {
          resolvedCard = serverUser.savedCard;
        } else if (matchedReg?.savedCard !== undefined) {
          resolvedCard = matchedReg.savedCard;
        }

        const fallbackRawUsername = fbUser.displayName || (resolvedEmail ? resolvedEmail.split('@')[0] : '');
        const cleanedFallback = fallbackRawUsername
          .normalize('NFKC')
          .toLowerCase()
          .replace(/\s+/g, '_')
          .replace(/[^a-z0-9_]/g, '')
          .replace(/__+/g, '_')
          .replace(/^_+|_+$/g, '');
        const safeFallbackUsername = cleanedFallback.length >= 3 && /^[a-z0-9]/.test(cleanedFallback) && cleanedFallback !== 'user'
          ? cleanedFallback.slice(0, 25)
          : `member_${fbUser.uid.replace(/[^a-zA-Z0-9]/g, '').toLowerCase().slice(0, 8) || 'acc'}`;
        const resolvedUsername = matchedReg?.username || serverUser.username || existingUser.username || safeFallbackUsername;
        const resolvedDisplayName = fbUser.displayName || matchedReg?.displayName || serverUser.displayName || existingUser.displayName || (resolvedEmail ? resolvedEmail.split('@')[0] : 'مستخدم مسجل');

        const mergedUser: User = {
          id: serverUser.id || existingUser.id || matchedReg?.id || fbUser.uid,
          username: resolvedUsername,
          displayName: resolvedDisplayName,
          email: resolvedEmail,
          avatar: existingUser.avatar || matchedReg?.avatar || serverUser.avatar || fbUser.photoURL || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
          bio: existingUser.bio !== undefined ? existingUser.bio : (matchedReg?.bio !== undefined ? matchedReg.bio : (serverUser.bio !== undefined ? serverUser.bio : '')),
          savedCard: resolvedCard,
          hasPassword: existingUser.hasPassword ?? serverUser.hasPassword ?? Boolean(existingUser.password || matchedReg?.password),
          joinedDate: existingUser.joinedDate || matchedReg?.joinedDate || serverUser.joinedDate || 'سبتمبر 2026',
          isVerifiedSeller: existingUser.isVerifiedSeller ?? matchedReg?.isVerifiedSeller ?? serverUser.isVerifiedSeller ?? false,
          sellerRating: existingUser.sellerRating ?? matchedReg?.sellerRating ?? serverUser.sellerRating ?? 0,
          sellerReviewsCount: existingUser.sellerReviewsCount ?? matchedReg?.sellerReviewsCount ?? serverUser.sellerReviewsCount ?? 0,
          totalSales: existingUser.totalSales ?? matchedReg?.totalSales ?? serverUser.totalSales ?? 0,
          trustScore: existingUser.trustScore ?? matchedReg?.trustScore ?? serverUser.trustScore ?? 100,
          isEmailVerified: existingUser.isEmailVerified ?? fbUser.emailVerified ?? matchedReg?.isEmailVerified ?? false,
          twoFactorEnabled: existingUser.twoFactorEnabled ?? matchedReg?.twoFactorEnabled ?? false
        };

        const safeMerged = sanitizeClientUser(mergedUser);
        setCurrentUser(safeMerged);
        setIsLoggedIn(true);
        try {
          localStorage.setItem('socialcart_logged_in', 'true');
          localStorage.setItem('socialcart_user', JSON.stringify(safeMerged));
        } catch (err) {
          console.warn('Notice: localStorage user save:', err);
        }

        // Match strictly by immutable user ID so re-registered accounts never inherit stale cached fields
        const regIdx = registeredUsers.findIndex(u => Boolean(u && safeMerged.id && u.id === safeMerged.id));
        if (regIdx >= 0) {
          registeredUsers[regIdx] = sanitizeClientUser({ ...registeredUsers[regIdx], ...safeMerged });
        } else {
          registeredUsers.push(safeMerged);
        }
        try {
          localStorage.setItem('socialcart_registered_users', JSON.stringify(registeredUsers));
        } catch (err) {
          console.warn('Notice: localStorage registered_users save:', err);
        }

        // Persist to server only when server record is missing or mutable non-security profile fields changed
        const serverHasSameProfile = Boolean(
          serverUser &&
          serverUser.id &&
          serverUser.id === safeMerged.id &&
          (serverUser.displayName || '') === (safeMerged.displayName || '') &&
          (serverUser.username || '') === (safeMerged.username || '') &&
          (serverUser.email || '') === (safeMerged.email || '') &&
          (serverUser.avatar || '') === (safeMerged.avatar || '') &&
          (serverUser.bio || '') === (safeMerged.bio || '')
        );
        if (!serverHasSameProfile) {
          saveRemoteUser(safeMerged, getActiveSyncSignal());
        }
      }
    });
    return () => unsubscribe();
  }, []);

  // Sync server profile & enforce session revocation on mount, tab focus, and interval
  useEffect(() => {
    const checkServerSessionStatus = () => {
      const savedUserStr = localStorage.getItem('socialcart_user');
      if (!savedUserStr) {
        setIsAuthLoading(false);
        return;
      }
      try {
        const u = JSON.parse(savedUserStr);
        if (u && u.id && u.id !== 'guest') {
          if (sessionCheckInFlightRef.current) return;
          sessionCheckInFlightRef.current = true;
          const epochAtStart = sessionEpochRef.current;
          // Enforce server-side session revocation (e.g. logout-all from another device) via /api/auth/me
          const mePromise = fetch('/api/auth/me', {
            credentials: 'include',
            signal: getActiveSyncSignal()
          })
            .then(async (meRes) => {
              if (sessionEpochRef.current !== epochAtStart) return;
              if (meRes.status === 401) {
                const meData = await meRes.json().catch(() => ({}));
                if (meData?.accountDeleted || meData?.sessionRevoked || meData?.forceLogout) {
                  forceClearLocalSession(u.id, u.email, u.username, false);
                }
              }
            })
            .catch(() => {});
          const userPromise = fetchWith502Retry(`/api/users/${encodeURIComponent(u.id)}`, {
            credentials: 'include',
            signal: getActiveSyncSignal()
          })
            .then(async ({ response: res, isGatewayHtmlError, userMessage }) => {
              if (sessionEpochRef.current !== epochAtStart) return null;
              if (isGatewayHtmlError) {
                setSessionGatewayError(userMessage || 'الخدمة غير متاحة مؤقتاً بسبب خلل لحظي في الخادم. يرجى المحاولة مرة أخرى بعد لحظات.');
                return null;
              }
              setSessionGatewayError(null);
              if (res.status === 401) {
                const errData = await res.json().catch(() => ({}));
                if (errData?.accountDeleted || errData?.sessionRevoked || errData?.forceLogout) {
                  forceClearLocalSession(u.id, u.email, u.username, false);
                }
                return null;
              }
              if (res.status === 404) {
                forceClearLocalSession(u.id, u.email, u.username, false);
                return null;
              }
              return res.ok ? res.json() : null;
            })
            .then(serverUser => {
              if (serverUser && sessionEpochRef.current === epochAtStart) {
                setCurrentUser(prev => {
                  const merged: User = sanitizeClientUser({
                    ...serverUser,
                    ...prev,
                    email: serverUser.email || prev.email || '',
                    isEmailVerified: serverUser.isEmailVerified ?? prev.isEmailVerified ?? false,
                    hasPassword: serverUser.hasPassword ?? prev.hasPassword,
                    displayName: prev.displayName || serverUser.displayName || '',
                    username: prev.username || serverUser.username || '',
                    savedCard: prev.savedCard !== undefined ? prev.savedCard : (serverUser.savedCard ?? null)
                  });
                  try {
                    localStorage.setItem('socialcart_user', JSON.stringify(merged));
                  } catch (err) {
                    console.warn('Notice: localStorage user save:', err);
                  }
                  return merged;
                });
              }
            })
            .catch((err: any) => {
              if (err?.name !== 'AbortError') {
                // ignore transient network check failures
              }
            });
          Promise.allSettled([mePromise, userPromise]).finally(() => {
            sessionCheckInFlightRef.current = false;
            setIsAuthLoading(false);
          });
        } else {
          setIsAuthLoading(false);
        }
      } catch {
        setIsAuthLoading(false);
      }
    };

    checkServerSessionStatus();
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkServerSessionStatus();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    const interval = setInterval(checkServerSessionStatus, 30000);

    return () => {
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      clearInterval(interval);
    };
  }, []);

  // Multi-tab forced logout listener (BroadcastChannel + localStorage storage event)
  useEffect(() => {
    const handleForceLogoutSignal = (payload: any) => {
      if (!payload || payload.type !== 'ACCOUNT_DELETED') return;
      const savedUserStr = localStorage.getItem('socialcart_user');
      let currentId = '';
      if (savedUserStr) {
        try {
          const parsed = JSON.parse(savedUserStr);
          currentId = parsed?.id || '';
        } catch {}
      }
      // Match strictly by immutable userId so a delayed deletion signal never logs out a new account or guest tab
      const matchId = Boolean(payload.userId && currentId && payload.userId === currentId);
      if (matchId) {
        forceClearLocalSession(payload.userId, payload.email, payload.username, false);
      }
    };

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('socialcart_auth_events');
        channel.onmessage = (event) => handleForceLogoutSignal(event.data);
      } catch {}
    }

    const handleStorageEvent = (event: StorageEvent) => {
      if (event.key === 'socialcart_force_logout_event' && event.newValue) {
        try {
          handleForceLogoutSignal(JSON.parse(event.newValue));
        } catch {}
      } else if (event.key === 'socialcart_logged_in' && event.newValue === 'false') {
        setIsLoggedIn(false);
        setCurrentUser(GUEST_USER);
      }
    };
    window.addEventListener('storage', handleStorageEvent);

    return () => {
      if (channel) {
        try { channel.close(); } catch {}
      }
      window.removeEventListener('storage', handleStorageEvent);
    };
  }, []);

  // Modals
  const [isCreatePostOpen, setIsCreatePostOpen] = useState(false);
  const [isCreateProductOpen, setIsCreateProductOpen] = useState(false);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);
  const [checkoutItems, setCheckoutItems] = useState<CartItem[]>([]);
  const [reviewOrderTarget, setReviewOrderTarget] = useState<Order | null>(null);
  const [reportTarget, setReportTarget] = useState<{ type: 'post' | 'product' | 'order'; id: string; title: string } | null>(null);
  const [reviewsTargetProduct, setReviewsTargetProduct] = useState<Product | null>(null);
  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [sessionGatewayError, setSessionGatewayError] = useState<string | null>(null);

  // Background sync cancellation & session isolation (3.7)
  const syncAbortControllerRef = useRef<AbortController | null>(null);
  const sessionEpochRef = useRef<number>(0);
  const sessionCheckInFlightRef = useRef<boolean>(false);

  const getActiveSyncSignal = (): AbortSignal => {
    if (!syncAbortControllerRef.current || syncAbortControllerRef.current.signal.aborted) {
      syncAbortControllerRef.current = new AbortController();
    }
    return syncAbortControllerRef.current.signal;
  };

  const cancelPendingBackgroundSync = () => {
    sessionEpochRef.current += 1;
    if (syncAbortControllerRef.current) {
      try { syncAbortControllerRef.current.abort(); } catch {}
      syncAbortControllerRef.current = null;
    }
  };

  // Auth Handlers
  const handleLoginSuccess = (user: User) => {
    // Reset sync controller cleanly for the new authenticated session
    sessionEpochRef.current += 1;
    syncAbortControllerRef.current = new AbortController();
    setSessionGatewayError(null);

    const registeredStr = localStorage.getItem('socialcart_registered_users');
    let registeredUsers: User[] = [];
    if (registeredStr) {
      try { registeredUsers = JSON.parse(registeredStr); } catch {}
    }
    // Match strictly by immutable user ID — NEVER merge stale profiles by reusable email or username!
    const existing = registeredUsers.find(u => Boolean(u && u.id && user.id && u.id === user.id));

    const mergedUser: User = sanitizeClientUser(existing ? {
      ...existing,
      ...user,
      id: user.id || existing.id,
      email: user.email || existing.email,
      username: user.username || existing.username,
      displayName: user.displayName || existing.displayName,
      hasPassword: user.hasPassword ?? existing.hasPassword ?? Boolean(user.password || existing.password),
      savedCard: user.savedCard !== undefined ? user.savedCard : (existing.savedCard ?? null),
      bio: user.bio !== undefined ? user.bio : existing.bio,
    } : user);

    setCurrentUser(mergedUser);
    setIsLoggedIn(true);
    try {
      localStorage.setItem('socialcart_logged_in', 'true');
      localStorage.setItem('socialcart_user', JSON.stringify(mergedUser));
    } catch {}

    const idx = registeredUsers.findIndex(u => Boolean(u && u.id && mergedUser.id && u.id === mergedUser.id));
    if (idx >= 0) {
      registeredUsers[idx] = sanitizeClientUser({ ...registeredUsers[idx], ...mergedUser });
    } else {
      registeredUsers.push(mergedUser);
    }
    try {
      localStorage.setItem('socialcart_registered_users', JSON.stringify(registeredUsers));
    } catch {}
  };

  const handleLogout = () => {
    setIsLogoutModalOpen(true);
  };

  const performConfirmedLogout = async () => {
    if (isLoggingOutRef.current) return;
    isLoggingOutRef.current = true;
    const activeUserId = currentUser.id;
    setIsLoggingOut(true);
    try {
      // Immediately abort any pending search requests & background sync/save requests so stale responses cannot overwrite state (3.7)
      abortAllSearchRequests(false);
      cancelPendingBackgroundSync();
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
        await signOut(auth);
      } catch (err) {
        console.warn('Firebase signout error:', err);
      }
      previousUserIdRef.current = 'guest';
      cartSyncedUserIdRef.current = null;
      lastSyncedCartJsonRef.current = '';
      cartMutationEpochRef.current = 0;
      handledTransactionIdsRef.current.clear();
      submittedReportKeysRef.current.clear();
      deletingPostIdsRef.current.clear();
      deletingProductIdsRef.current.clear();
      deletingConvIdsRef.current.clear();
      isUpdatingProfileRef.current = false;
      if (cartSaveTimerRef.current) {
        clearTimeout(cartSaveTimerRef.current);
        cartSaveTimerRef.current = null;
      }
      if (cartSaveAbortRef.current) {
        try { cartSaveAbortRef.current.abort(); } catch {}
        cartSaveAbortRef.current = null;
      }
      setIsLoggedIn(false);
      setCurrentUser(GUEST_USER);
      setSessionGatewayError(null);
      // Clear ONLY active user's session & draft keys while keeping other accounts' data intact (3.3)
      try {
        localStorage.setItem('socialcart_logged_in', 'false');
        localStorage.removeItem('socialcart_user');
      } catch {}
      if (activeUserId && activeUserId !== 'guest') {
        try {
          localStorage.removeItem(getUserStorageKey('socialcart_draft', activeUserId));
        } catch {}
      }
      setActiveTab('feed');
      setActiveSection('social');
    } finally {
      setIsLoggingOut(false);
      setIsLogoutModalOpen(false);
      isLoggingOutRef.current = false;
    }
  };

  const forceClearLocalSession = (
    delId?: string,
    delEmailRaw?: string,
    delUsernameRaw?: string,
    broadcast = true
  ) => {
    const delEmail = (delEmailRaw || '').trim().toLowerCase();
    const delUsername = (delUsernameRaw || '').trim().toLowerCase();
    abortAllSearchRequests(false);
    cancelPendingBackgroundSync();

    // Broadcast immediate forced logout to all other open tabs before clearing state
    if (broadcast) {
      const payload = {
        type: 'ACCOUNT_DELETED',
        userId: delId || '',
        email: delEmail,
        username: delUsername,
        at: Date.now()
      };
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('socialcart_auth_events');
          ch.postMessage(payload);
          ch.close();
        }
      } catch {}
      try {
        localStorage.setItem('socialcart_force_logout_event', JSON.stringify(payload));
      } catch {}
    }

    // Remove deleted account from local registered users cache strictly by immutable ID
    try {
      const regStr = localStorage.getItem('socialcart_registered_users');
      if (regStr && delId) {
        const parsed: User[] = JSON.parse(regStr);
        if (Array.isArray(parsed)) {
          const filtered = parsed.filter(u => u && u.id !== delId);
          localStorage.setItem('socialcart_registered_users', JSON.stringify(filtered));
        }
      }
    } catch {}

    // Reset session & ALL per-user localStorage keys cleanly (including draft, pool entries, and cooldown keys)
    previousUserIdRef.current = 'guest';
    cartSyncedUserIdRef.current = null;
    lastSyncedCartJsonRef.current = '';
    cartMutationEpochRef.current = 0;
    handledTransactionIdsRef.current.clear();
    startingConvKeysRef.current.clear();
    submittedReportKeysRef.current.clear();
    deletingPostIdsRef.current.clear();
    deletingProductIdsRef.current.clear();
    deletingConvIdsRef.current.clear();
    isLoggingOutRef.current = false;
    isUpdatingProfileRef.current = false;
    if (cartSaveTimerRef.current) {
      clearTimeout(cartSaveTimerRef.current);
      cartSaveTimerRef.current = null;
    }
    if (cartSaveAbortRef.current) {
      try { cartSaveAbortRef.current.abort(); } catch {}
      cartSaveAbortRef.current = null;
    }
    try {
      localStorage.setItem('socialcart_logged_in', 'false');
      localStorage.removeItem('socialcart_user');
      if (delId) {
        localStorage.removeItem(getUserStorageKey('socialcart_cart', delId));
        localStorage.removeItem(getUserStorageKey('socialcart_orders', delId));
        localStorage.removeItem(getUserStorageKey('socialcart_conversations', delId));
        localStorage.removeItem(getUserStorageKey('socialcart_notifications', delId));
        localStorage.removeItem(getUserStorageKey('socialcart_deleted_convs', delId));
        localStorage.removeItem(getUserStorageKey('socialcart_draft', delId));
      }
      // Purge deleted user's conversations from shared pool
      if (delId) {
        const poolRaw = localStorage.getItem('socialcart_shared_conversations_pool');
        if (poolRaw) {
          const pool = JSON.parse(poolRaw);
          if (Array.isArray(pool)) {
            const cleanedPool = pool.filter((pc: any) =>
              pc && pc.userId !== delId && pc.creatorId !== delId && pc.participantId !== delId
            );
            localStorage.setItem('socialcart_shared_conversations_pool', JSON.stringify(cleanedPool));
          }
        }
      }
      // Also purge deleted user's posts, comments, likes, products, and reviews from local caches
      if (delId) {
        const cleanPostsList = (list: Post[]) =>
          list
            .filter(p => p && (p.userId || p.author?.id) !== delId)
            .map(p => {
              const nextComments = Array.isArray(p.comments)
                ? p.comments.filter(c => c && c.userId !== delId)
                : [];
              const nextLikes = Array.isArray(p.likedUserIds)
                ? p.likedUserIds.filter(uid => uid !== delId)
                : [];
              return { ...p, comments: nextComments, likedUserIds: nextLikes, likesCount: nextLikes.length };
            });

        const cleanProductsList = (list: Product[]) =>
          list
            .filter(p => p && p.sellerId !== delId)
            .map(p => {
              const nextReviews = Array.isArray(p.reviews)
                ? p.reviews.filter(r => r && r.buyerId !== delId)
                : [];
              const avgRating = nextReviews.length > 0
                ? Number((nextReviews.reduce((s, r) => s + Number(r.rating || 0), 0) / nextReviews.length).toFixed(1))
                : 0;
              const reviewsChanged = nextReviews.length !== (p.reviews?.length || 0);
              const nextLikes = Array.isArray(p.likedUserIds)
                ? p.likedUserIds.filter(uid => uid !== delId)
                : p.likedUserIds;
              const likesChanged = Array.isArray(p.likedUserIds) && Array.isArray(nextLikes) && nextLikes.length !== p.likedUserIds.length;
              return {
                ...p,
                rating: reviewsChanged ? avgRating : p.rating,
                reviews: nextReviews,
                likedUserIds: nextLikes,
                likesCount: likesChanged && Array.isArray(nextLikes) ? nextLikes.length : p.likesCount,
                likedByMe: likesChanged ? false : p.likedByMe,
                seller: p.seller && reviewsChanged
                  ? { ...p.seller, reviewsCount: nextReviews.length, rating: avgRating }
                  : p.seller
              };
            });

        postsRef.current = cleanPostsList(postsRef.current);
        setPosts(prev => cleanPostsList(prev));
        productsRef.current = cleanProductsList(productsRef.current);
        setProducts(prev => cleanProductsList(prev));

        try {
          const cachedPostsRaw = localStorage.getItem('socialcart_posts');
          if (cachedPostsRaw) {
            const parsedPosts = JSON.parse(cachedPostsRaw);
            if (Array.isArray(parsedPosts)) {
              localStorage.setItem('socialcart_posts', JSON.stringify(cleanPostsList(parsedPosts)));
            }
          }
          const cachedProdsRaw = localStorage.getItem('socialcart_products');
          if (cachedProdsRaw) {
            const parsedProds = JSON.parse(cachedProdsRaw);
            if (Array.isArray(parsedProds)) {
              localStorage.setItem('socialcart_products', JSON.stringify(cleanProductsList(parsedProds)));
            }
          }
        } catch {}
      }
      // Clear cooldown & anti-spam failure counters
      for (const k of Object.keys(localStorage)) {
        if (k.startsWith('sc_cd_') || k.startsWith('sc_fail_user_')) {
          localStorage.removeItem(k);
        }
      }
    } catch {}

    setCartItems([]);
    setOrders([]);
    setConversations([]);
    setNotifications([]);
    setSelectedSocialConvId(null);
    setSelectedMarketConvId(null);
    setIsLoggedIn(false);
    setCurrentUser(GUEST_USER);
    setActiveTab('feed');
    setActiveSection('social');
  };

  const handleAccountDeleted = async (deletedUser: User) => {
    // 1. Delete Firestore user document (users/{userId}) when Firebase is configured
    try {
      await deleteRemoteUser(deletedUser.id);
    } catch (err) {
      console.warn('Firestore deleteRemoteUser notice:', err);
    }

    // 2. Delete Firebase Auth account & sign out
    try {
      if (auth.currentUser) {
        await deleteUser(auth.currentUser).catch(err => {
          console.warn('Firebase deleteUser notice:', err?.message || err);
        });
      }
      await signOut(auth).catch(() => {});
    } catch (err) {
      console.warn('Firebase cleanup error on account deletion:', err);
    }

    // 3. Revoke local state & broadcast forced logout to all open tabs
    forceClearLocalSession(deletedUser.id, deletedUser.email, deletedUser.username, true);
  };

  // Protected Tab Navigation Handler: prevents accessing messages, cart, purchases, profile when logged out
  const handleSelectTab = (tab: string) => {
    if (!isLoggedIn && (tab === 'messages' || tab === 'cart' || tab === 'purchases' || tab === 'profile')) {
      setIsAuthModalOpen(true);
      return;
    }
    // Bug Fix: When opening the messages screen, always reset any selected conversation
    // so the messages screen ALWAYS presents the complete conversations list first!
    if (tab === 'messages') {
      setSelectedSocialConvId(null);
      setSelectedMarketConvId(null);
    }
    setActiveTab(tab);
  };

  const handleSwitchSection = (section: 'social' | 'market') => {
    setActiveSection(section);
    setSelectedSocialConvId(null);
    setSelectedMarketConvId(null);
  };

  // Apply dark mode class to HTML
  useEffect(() => {
    if (darkMode) {
      document.documentElement.classList.add('dark');
      try { localStorage.setItem('socialcart_theme', 'dark'); } catch {}
    } else {
      document.documentElement.classList.remove('dark');
      try { localStorage.setItem('socialcart_theme', 'light'); } catch {}
    }
  }, [darkMode]);

  // Cart badge state: clears badge when user views the cart tab
  const [cartSeen, setCartSeen] = useState(false);

  useEffect(() => {
    if (activeTab === 'cart') {
      setCartSeen(prev => (prev ? prev : true));
    }
  }, [activeTab]);

  // Helper to accurately extract unread count for current user
  const getConvUnread = useCallback((c: Conversation) => {
    const activeId = (activeTab === 'messages') 
      ? (c.type === 'market' ? selectedMarketConvId : selectedSocialConvId)
      : null;
    return getConversationUnreadCount(c, currentUser.username, activeId, currentUser.id);
  }, [activeTab, selectedMarketConvId, selectedSocialConvId, currentUser.username, currentUser.id]);

  // Derived counts with dynamic clearing when opened
  // Explicit requirement: The bottom tab badge displays the count of distinct PEOPLE (unique senders) who messaged me with unread messages
  const localUnreadSocialSendersCount = useMemo(() => {
    const senders = new Set<string>();
    conversations.forEach(c => {
      if (c.type === 'social') {
        const count = getConvUnread(c);
        if (count > 0) {
          const partner = getConversationPartner(c, currentUser);
          const partnerKey = normalizeUsername(partner.username) || partner.id || c.id;
          if (partnerKey) {
            senders.add(partnerKey);
          }
        }
      }
    });
    return senders.size;
  }, [conversations, currentUser, getConvUnread]);

  const localUnreadMarketSendersCount = useMemo(() => {
    const senders = new Set<string>();
    conversations.forEach(c => {
      if (c.type === 'market') {
        const count = getConvUnread(c);
        if (count > 0) {
          const partner = getConversationPartner(c, currentUser);
          const partnerKey = normalizeUsername(partner.username) || partner.id || c.id;
          if (partnerKey) {
            senders.add(partnerKey);
          }
        }
      }
    });
    return senders.size;
  }, [conversations, currentUser, getConvUnread]);

  const unreadSocialSendersCount = serverUnreadSocialCount !== null && convsHasMore
    ? Math.max(serverUnreadSocialCount, localUnreadSocialSendersCount)
    : localUnreadSocialSendersCount;
  const unreadMarketSendersCount = serverUnreadMarketCount !== null && convsHasMore
    ? Math.max(serverUnreadMarketCount, localUnreadMarketSendersCount)
    : localUnreadMarketSendersCount;

  const unreadNotifsCount = isLoggedIn ? notifications.filter(n => !n.isRead).length : 0;
  const cartTotalCount = cartItems.reduce((sum, i) => sum + i.quantity, 0);
  const cartBadgeCount = isLoggedIn ? (cartSeen ? 0 : cartTotalCount) : 0;

  // Handlers for marking notifications as read
  const handleMarkAllNotificationsRead = useCallback(() => {
    setNotifications(prev => {
      const hasUnread = prev.some(n => !n.isRead);
      if (!hasUnread) return prev;
      return prev.map(n => ({ ...n, isRead: true }));
    });
  }, []);

  const handleMarkNotificationRead = useCallback((notifId: string) => {
    setNotifications(prev => {
      const target = prev.find(n => n.id === notifId);
      if (!target || target.isRead) return prev;
      return prev.map(n => n.id === notifId ? { ...n, isRead: true } : n);
    });
  }, []);

  // Handlers for marking conversations as read (immutable userId-keyed + legacy non-deleted compatibility)
  const needsConversationReadSync = useCallback((c: Conversation, myId: string, userKey: string): boolean => {
    const hasDeleted = isConversationDeleted(c);
    if ((c.unreadCount || 0) > 0) return true;
    if (myId && ((c.unreadCountById && (c.unreadCountById[myId] || 0) > 0))) return true;
    if (userKey && !hasDeleted && ((c.unreadCountBy && (c.unreadCountBy[userKey] || 0) > 0))) return true;
    const msgs = Array.isArray(c.messages) ? c.messages : [];
    for (const m of msgs) {
      if (myId) {
        const ids = Array.isArray(m.readByIds) ? m.readByIds : [];
        if (!ids.includes(myId)) return true;
      }
      if (userKey && !hasDeleted) {
        const readList = Array.isArray(m.readBy) ? m.readBy.map(normalizeUsername) : [];
        if (!readList.includes(userKey)) return true;
      }
    }
    return false;
  }, []);

  const handleMarkConversationRead = useCallback((convId: string) => {
    if (!convId) return;
    const myId = currentUser.id && currentUser.id !== 'guest' ? currentUser.id : '';
    const userKey = normalizeUsername(currentUser.username);
    const existingConv = findConvInAll(convId);
    if (existingConv && !needsConversationReadSync(existingConv, myId, userKey)) {
      return;
    }
    const convUnreadCount = existingConv
      ? getConversationUnreadCount(existingConv, currentUser.username, '', myId)
      : 0;
    if (existingConv && convUnreadCount > 0) {
      const convType = existingConv.type || 'social';
      const partner = getConversationPartner(existingConv, currentUser);
      const partnerKey = normalizeUsername(partner.username) || partner.id || existingConv.id;
      const combinedMap = new Map<string, Conversation>();
      conversationsRef.current.forEach(c => { if (c && c.id) combinedMap.set(c.id, c); });
      convsSearchRef.current.items.forEach(c => { if (c && c.id && !combinedMap.has(c.id)) combinedMap.set(c.id, c); });
      const hasOtherUnreadSamePartner = Array.from(combinedMap.values()).some(c => {
        if (c.id === convId || (c.type || 'social') !== convType) return false;
        const otherPartner = getConversationPartner(c, currentUser);
        const otherKey = normalizeUsername(otherPartner.username) || otherPartner.id || c.id;
        return otherKey === partnerKey && getConversationUnreadCount(c, currentUser.username, '', myId) > 0;
      });
      if (!hasOtherUnreadSamePartner) {
        if (convType === 'market') {
          setServerUnreadMarketCount(prev => (prev === null ? null : Math.max(0, prev - 1)));
        } else {
          setServerUnreadSocialCount(prev => (prev === null ? null : Math.max(0, prev - 1)));
        }
      }
    }
    const nowIso = new Date().toISOString();
    const applyRead = (list: Conversation[]) => list.map(c => {
      if (c.id !== convId) return c;
      const hasDeleted = isConversationDeleted(c);
      const nextUnreadById = { ...(c.unreadCountById || {}) };
      const nextLastReadById = { ...(c.lastReadAtById || {}) };
      const nextUnreadBy = { ...(c.unreadCountBy || {}) };
      const nextLastReadBy = { ...(c.lastReadAtBy || {}) };
      if (myId) {
        nextUnreadById[myId] = 0;
        nextLastReadById[myId] = nowIso;
      }
      if (userKey && !hasDeleted) {
        nextUnreadBy[userKey] = 0;
        nextLastReadBy[userKey] = nowIso;
      }
      const updatedMsgs = Array.isArray(c.messages)
        ? c.messages.map(m => {
            let nextMsg = m;
            if (myId) {
              const ids = Array.isArray(m.readByIds) ? m.readByIds : [];
              if (!ids.includes(myId)) nextMsg = { ...nextMsg, readByIds: [...ids, myId] };
            }
            if (userKey && !hasDeleted) {
              const readList = Array.isArray(nextMsg.readBy) ? nextMsg.readBy.map(normalizeUsername) : [];
              if (!readList.includes(userKey)) nextMsg = { ...nextMsg, readBy: [...readList, userKey] };
            }
            return nextMsg;
          })
        : [];
      return {
        ...c,
        unreadCount: 0,
        unreadCountBy: nextUnreadBy,
        unreadCountById: nextUnreadById,
        lastReadAtBy: nextLastReadBy,
        lastReadAtById: nextLastReadById,
        messages: updatedMsgs
      };
    });
    // Update ref synchronously so rapid duplicate calls skip redundant PUT /read requests
    conversationsRef.current = applyRead(conversationsRef.current);
    updateConvsSearchItems(applyRead);
    markRemoteConversationRead(convId, currentUser.username, myId);

    setConversations(prev => {
      const next = applyRead(prev);
      const key = getUserStorageKey('socialcart_conversations', currentUser.id);
      try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
      return next;
    });
  }, [currentUser, needsConversationReadSync, findConvInAll, updateConvsSearchItems]);

  const handleMarkAllConversationsRead = useCallback((type?: 'social' | 'market') => {
    const targetType = type || activeSection;
    const myId = currentUser.id && currentUser.id !== 'guest' ? currentUser.id : '';
    const userKey = normalizeUsername(currentUser.username);
    const nowIso = new Date().toISOString();

    const combinedMap = new Map<string, Conversation>();
    conversationsRef.current.forEach(c => { if (c && c.id) combinedMap.set(c.id, c); });
    convsSearchRef.current.items.forEach(c => { if (c && c.id && !combinedMap.has(c.id)) combinedMap.set(c.id, c); });
    const combinedConvs = Array.from(combinedMap.values());

    const unreadConvIds = combinedConvs
      .filter(c => c.type === targetType && needsConversationReadSync(c, myId, userKey))
      .map(c => c.id);

    if (unreadConvIds.length === 0) return;

    const readSenders = new Set<string>();
    combinedConvs.forEach(c => {
      if (c.type === targetType && unreadConvIds.includes(c.id) && getConversationUnreadCount(c, currentUser.username, '', myId) > 0) {
        const partner = getConversationPartner(c, currentUser);
        readSenders.add(normalizeUsername(partner.username) || partner.id || c.id);
      }
    });
    if (readSenders.size > 0) {
      if (targetType === 'market') {
        setServerUnreadMarketCount(prev => (prev === null ? null : Math.max(0, prev - readSenders.size)));
      } else {
        setServerUnreadSocialCount(prev => (prev === null ? null : Math.max(0, prev - readSenders.size)));
      }
    }

    const unreadSet = new Set(unreadConvIds);
    const applyReadAll = (list: Conversation[]) => list.map(c => {
      if (!unreadSet.has(c.id)) return c;
      const hasDeleted = isConversationDeleted(c);
      const nextUnreadById = { ...(c.unreadCountById || {}) };
      const nextLastReadById = { ...(c.lastReadAtById || {}) };
      const nextUnreadBy = { ...(c.unreadCountBy || {}) };
      const nextLastReadBy = { ...(c.lastReadAtBy || {}) };
      if (myId) {
        nextUnreadById[myId] = 0;
        nextLastReadById[myId] = nowIso;
      }
      if (userKey && !hasDeleted) {
        nextUnreadBy[userKey] = 0;
        nextLastReadBy[userKey] = nowIso;
      }
      const updatedMsgs = Array.isArray(c.messages)
        ? c.messages.map(m => {
            let nextMsg = m;
            if (myId) {
              const ids = Array.isArray(m.readByIds) ? m.readByIds : [];
              if (!ids.includes(myId)) nextMsg = { ...nextMsg, readByIds: [...ids, myId] };
            }
            if (userKey && !hasDeleted) {
              const readList = Array.isArray(nextMsg.readBy) ? nextMsg.readBy.map(normalizeUsername) : [];
              if (!readList.includes(userKey)) nextMsg = { ...nextMsg, readBy: [...readList, userKey] };
            }
            return nextMsg;
          })
        : [];
      return {
        ...c,
        unreadCount: 0,
        unreadCountBy: nextUnreadBy,
        unreadCountById: nextUnreadById,
        lastReadAtBy: nextLastReadBy,
        lastReadAtById: nextLastReadById,
        messages: updatedMsgs
      };
    });
    // Update ref synchronously so rapid duplicate clicks don't re-send PUT /read
    conversationsRef.current = applyReadAll(conversationsRef.current);
    updateConvsSearchItems(applyReadAll);
    setConversations(prev => {
      const next = applyReadAll(prev);
      const key = getUserStorageKey('socialcart_conversations', currentUser.id);
      try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
      return next;
    });

    unreadConvIds.forEach(convId => {
      markRemoteConversationRead(convId, currentUser.username, myId);
    });
  }, [activeSection, currentUser.id, currentUser.username, needsConversationReadSync, updateConvsSearchItems]);

  // 1. Social Interactions Handlers
  const handleLikePost = async (postId: string) => {
    const user = currentUserRef.current;
    if (!user || !user.id || user.id === 'guest' || !user.email) {
      setIsAuthModalOpen(true);
      return;
    }
    const currentUserId = user.id;
    const currentUsername = (user.username || '').toLowerCase().trim().replace(/^@/, '');

    const currentPost = findPostInAll(postId);
    if (!currentPost) return;

    const isCurrentlyLiked = isPostLikedByUser(currentPost, user);
    const willBeLiked = !isCurrentlyLiked;

    const existingLikedUserIds: string[] = (Array.isArray(currentPost.likedUserIds)
      ? [...currentPost.likedUserIds]
      : (currentPost.likedByMe ? [currentUserId] : [])).filter(id => id && id !== 'guest');

    let newLikedUserIds: string[];
    if (isCurrentlyLiked) {
      newLikedUserIds = existingLikedUserIds.filter(id => {
        if (!id || id === 'guest') return false;
        const s = String(id).trim().replace(/^@/, '').toLowerCase();
        const matchesId = currentUserId && (id === currentUserId || s === currentUserId.toLowerCase());
        const matchesUser = currentUsername && (s === currentUsername);
        return !matchesId && !matchesUser;
      });
    } else {
      newLikedUserIds = Array.from(new Set([...existingLikedUserIds, currentUserId])).filter(id => id && id !== 'guest');
    }
    const newLikesCount = newLikedUserIds.length;

    const optimisticPost: Post = {
      ...currentPost,
      likedUserIds: newLikedUserIds,
      likedByMe: willBeLiked,
      likesCount: newLikesCount
    };

    // Update ref & state synchronously for instant, flicker-free UI (both main & search lists)
    bumpPostMutationEpoch();
    pendingLikeCountsRef.current.set(postId, (pendingLikeCountsRef.current.get(postId) || 0) + 1);
    const applyOptimisticLike = (list: Post[]) => list.map(p => (p.id === postId ? {
      ...p,
      likedUserIds: newLikedUserIds,
      likedByMe: willBeLiked,
      likesCount: newLikesCount
    } : p));
    postsRef.current = applyOptimisticLike(postsRef.current);
    setPosts(applyOptimisticLike);
    updatePostsSearchItems(applyOptimisticLike);

    // Serialize like toggles per postId so rapid clicks always resolve in exact order
    const prevQueue = likeQueueRef.current.get(postId) || Promise.resolve();
    const nextQueue = prevQueue
      .catch(() => {})
      .then(async () => {
        try {
          const serverResult = await toggleRemotePostLike(
            postId,
            currentUserId,
            currentUsername,
            optimisticPost,
            willBeLiked
          );
          const remaining = Math.max(0, (pendingLikeCountsRef.current.get(postId) || 1) - 1);
          if (remaining === 0) {
            pendingLikeCountsRef.current.delete(postId);
          } else {
            pendingLikeCountsRef.current.set(postId, remaining);
          }

          // Only apply server snapshot when this is the final queued like for this post
          if (serverResult && remaining === 0) {
            const syncLikes = (p: Post): Post => {
              if (p.id !== postId) return p;
              const isLiked = isPostLikedByUser(serverResult, currentUserRef.current);
              return {
                ...p,
                likedUserIds: serverResult.likedUserIds,
                likesCount: serverResult.likesCount,
                likedByMe: isLiked
              };
            };
            postsRef.current = postsRef.current.map(syncLikes);
            setPosts(prev => prev.map(syncLikes));
            updatePostsSearchItems(list => list.map(syncLikes));
          }
        } catch (err) {
          const remaining = Math.max(0, (pendingLikeCountsRef.current.get(postId) || 1) - 1);
          if (remaining === 0) {
            pendingLikeCountsRef.current.delete(postId);
          } else {
            pendingLikeCountsRef.current.set(postId, remaining);
          }
          console.warn('Like sync notice:', err);
        }
      });

    likeQueueRef.current.set(postId, nextQueue);
    await nextQueue;
  };

  const handleAddComment = async (postId: string, text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;

    const user = currentUserRef.current;
    if (!user || !user.id || user.id === 'guest' || !user.email) {
      setIsAuthModalOpen(true);
      return;
    }

    const currentPost = findPostInAll(postId);
    if (!currentPost) return;

    const newComment = {
      id: generateEntityId('c'),
      userId: user.id,
      username: user.username,
      userAvatar: user.avatar,
      text: trimmed,
      createdAt: new Date().toISOString()
    };

    const existingComments = Array.isArray(currentPost.comments) ? currentPost.comments : [];
    const updatedPost: Post = {
      ...currentPost,
      comments: [newComment, ...existingComments.filter(c => c.id !== newComment.id)]
    };

    bumpPostMutationEpoch();
    pendingCommentCountsRef.current.set(postId, (pendingCommentCountsRef.current.get(postId) || 0) + 1);
    const applyOptimisticComment = (list: Post[]) => list.map(p => {
      if (p.id !== postId) return p;
      const prevComments = Array.isArray(p.comments) ? p.comments : [];
      return {
        ...p,
        comments: [newComment, ...prevComments.filter(c => c.id !== newComment.id)]
      };
    });
    postsRef.current = applyOptimisticComment(postsRef.current);
    setPosts(applyOptimisticComment);
    updatePostsSearchItems(applyOptimisticComment);

    const prevQueue = commentQueueRef.current.get(postId) || Promise.resolve();
    const nextQueue = prevQueue
      .catch(() => {})
      .then(async () => {
        try {
          const serverRes = await addRemoteComment(postId, newComment, updatedPost);
          const remaining = Math.max(0, (pendingCommentCountsRef.current.get(postId) || 1) - 1);
          if (remaining === 0) {
            pendingCommentCountsRef.current.delete(postId);
          } else {
            pendingCommentCountsRef.current.set(postId, remaining);
          }

          if (serverRes?.comments && remaining === 0) {
            const deletedCids = getDeletedCommentIds();
            const reconcileComments = (p: Post): Post => {
              if (p.id !== postId) return p;
              const map = new Map<string, any>();
              serverRes.comments!.forEach(c => {
                if (c && c.id && !deletedCids.has(c.id)) map.set(c.id, c);
              });
              (p.comments || []).forEach(c => {
                if (c && c.id && !deletedCids.has(c.id) && !map.has(c.id)) map.set(c.id, c);
              });
              const merged = Array.from(map.values()).sort((a, b) => {
                const tA = new Date(a?.createdAt || 0).getTime() || 0;
                const tB = new Date(b?.createdAt || 0).getTime() || 0;
                if (tB !== tA) return tB - tA;
                return String(b?.id || '').localeCompare(String(a?.id || ''));
              });
              return { ...p, comments: merged };
            };
            postsRef.current = postsRef.current.map(reconcileComments);
            setPosts(prev => prev.map(reconcileComments));
            updatePostsSearchItems(list => list.map(reconcileComments));
          }
        } catch (err) {
          const remaining = Math.max(0, (pendingCommentCountsRef.current.get(postId) || 1) - 1);
          if (remaining === 0) {
            pendingCommentCountsRef.current.delete(postId);
          } else {
            pendingCommentCountsRef.current.set(postId, remaining);
          }
          console.warn('Comment sync notice:', err);
        }
      });

    commentQueueRef.current.set(postId, nextQueue);
    await nextQueue;
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    const user = currentUserRef.current;
    // Check authorization: only the actual comment author can delete their comment
    const postObj = findPostInAll(postId);
    const commentObj = postObj?.comments?.find(c => c.id === commentId);
    if (!commentObj) return;

    const isCommentAuthor = Boolean(
      user && user.id && user.id !== 'guest' && commentObj.userId && commentObj.userId === user.id
    );

    if (!isCommentAuthor) {
      console.warn('Unauthorized comment deletion attempt: user is not the comment author');
      return;
    }

    bumpPostMutationEpoch();
    pendingCommentCountsRef.current.set(postId, (pendingCommentCountsRef.current.get(postId) || 0) + 1);
    const removeComment = (list: Post[]) => list.map(p => (
      p.id === postId ? { ...p, comments: (p.comments || []).filter(c => c.id !== commentId) } : p
    ));
    postsRef.current = removeComment(postsRef.current);
    setPosts(removeComment);
    updatePostsSearchItems(removeComment);

    const prevQueue = commentQueueRef.current.get(postId) || Promise.resolve();
    const nextQueue = prevQueue
      .catch(() => {})
      .then(async () => {
        try {
          await deleteRemoteComment(postId, commentId, {
            username: user.username,
            userId: user.id
          });
        } finally {
          const remaining = Math.max(0, (pendingCommentCountsRef.current.get(postId) || 1) - 1);
          if (remaining === 0) {
            pendingCommentCountsRef.current.delete(postId);
          } else {
            pendingCommentCountsRef.current.set(postId, remaining);
          }
        }
      });

    commentQueueRef.current.set(postId, nextQueue);
    await nextQueue;
  };

  const handleCreatePost = async (title: string, description: string, media: MediaItem[], tags: string[]) => {
    // Guard against multi-click duplicate submissions during active save
    if (isCreatingPostRef.current) return;
    isCreatingPostRef.current = true;

    const user = currentUserRef.current;
    const newPost: Post = {
      id: generateEntityId('post'),
      userId: user.id,
      author: {
        id: user.id,
        username: user.username,
        displayName: user.displayName,
        avatar: user.avatar,
        isVerified: true
      },
      title,
      description,
      media,
      likesCount: 0,
      likedByMe: false,
      likedUserIds: [],
      sharesCount: 0,
      comments: [],
      createdAt: new Date().toISOString(),
      tags
    };

    pendingCreatePostIdsRef.current.add(newPost.id);
    try {
      bumpPostMutationEpoch();
      postsRef.current = [newPost, ...postsRef.current];
      setPosts(prev => [newPost, ...prev.filter(p => p.id !== newPost.id)]);
      if (postsSearchRef.current.active) {
        postsSearchSeqRef.current += 1;
        postsSearchAbortRef.current?.abort();
        postsSearchAbortRef.current = null;
        postsSearchParamsRef.current = { q: '', tag: null };
        const empty = createEmptySearch<Post>();
        postsSearchRef.current = empty;
        setPostsSearch(empty);
        setPostsSearchResetKey(k => k + 1);
      }
      setActiveSection('social');
      setActiveTab('feed');

      // Remote persistence to Firebase and Express server
      await saveRemotePost(newPost);
    } finally {
      pendingCreatePostIdsRef.current.delete(newPost.id);
      isCreatingPostRef.current = false;
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!postId || deletingPostIdsRef.current.has(postId)) return;
    deletingPostIdsRef.current.add(postId);
    try {
      bumpPostMutationEpoch();
      postsRef.current = postsRef.current.filter(p => p.id !== postId);
      setPosts(prev => prev.filter(p => p.id !== postId));
      updatePostsSearchItems(list => list.filter(p => p.id !== postId));
      await deleteRemotePost(postId, currentUser?.id && currentUser.id !== 'guest' ? currentUser.id : undefined);
    } finally {
      deletingPostIdsRef.current.delete(postId);
    }
  };

  // 2. Marketplace Handlers
  const handleAddToCart = (product: Product) => {
    // Prevent self-purchase strictly by immutable sellerId
    const isOwnProduct = Boolean(
      currentUser &&
      currentUser.id !== 'guest' &&
      product.sellerId &&
      product.sellerId === currentUser.id
    );

    if (isOwnProduct) {
      alert('⚠️ لا يمكنك إضافة منتجك المعروض للبيع إلى سلة الشراء (أنت صاحب هذا المنتج).');
      return;
    }

    cartMutationEpochRef.current += 1;
    setCartSeen(false); // Unseen items added to cart -> show badge until opened
    setCartItems(prev => {
      const existing = prev.find(item => item.product.id === product.id);
      if (existing) {
        return prev.map(item => 
          item.product.id === product.id ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { product, quantity: 1 }];
    });

    // Add brief alert safely using textContent (no HTML injection)
    const toast = document.createElement('div');
    toast.className = 'fixed bottom-5 left-5 z-50 bg-emerald-600 text-white px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2 animate-fadeIn';
    const toastSpan = document.createElement('span');
    toastSpan.textContent = `✓ تمت إضافة "${product.title.substring(0, 24)}..." إلى سلة المشتريات بنجاح!`;
    toast.appendChild(toastSpan);
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 2500);
  };

  // Direct Buy Now: Opens Multi-step checkout directly for this single product
  const handleDirectBuy = (product: Product) => {
    // Prevent self-purchase strictly by immutable sellerId
    const isOwnProduct = Boolean(
      currentUser &&
      currentUser.id !== 'guest' &&
      product.sellerId &&
      product.sellerId === currentUser.id
    );

    if (isOwnProduct) {
      alert('⚠️ لا يمكنك شراء منتجك الخاص المعروض للبيع (أنت صاحب هذا العرض).');
      return;
    }

    setCheckoutItems([{ product, quantity: 1 }]);
    setIsCheckoutOpen(true);
  };

  // Proceed to checkout from cart
  const handleProceedFromCart = () => {
    if (cartItems.length === 0) return;
    setCheckoutItems(cartItems);
    setIsCheckoutOpen(true);
  };

  // Create Product handler
  const handleCreateProduct = async (data: {
    title: string;
    description: string;
    category: string;
    price: number;
    originalPrice?: number;
    media: MediaItem[];
    fileUrl: string;
    downloadSize: string;
  }) => {
    // Guard against multi-click duplicate submissions
    if (isCreatingProductRef.current) return;
    isCreatingProductRef.current = true;

    const hasExistingSellerReviews = Boolean(currentUser.sellerReviewsCount && currentUser.sellerReviewsCount > 0);
    const initialRating = hasExistingSellerReviews ? (currentUser.sellerRating || 0) : 0;
    const initialReviewsCount = hasExistingSellerReviews ? currentUser.sellerReviewsCount! : 0;

    const newProduct: Product = {
      id: generateEntityId('prod'),
      sellerId: currentUser.id,
      seller: {
        id: currentUser.id,
        username: currentUser.username,
        displayName: currentUser.displayName,
        avatar: currentUser.avatar,
        isVerified: true,
        rating: initialRating,
        reviewsCount: initialReviewsCount,
        trustScore: 100
      },
      title: data.title,
      description: data.description,
      category: data.category,
      price: data.price,
      originalPrice: data.originalPrice,
      media: data.media,
      fileUrl: data.fileUrl,
      downloadSize: data.downloadSize,
      salesCount: 0,
      likesCount: 0,
      likedByMe: false,
      createdAt: new Date().toISOString(),
      escrowProtected: true,
      reviews: []
    };

    pendingCreateProductIdsRef.current.add(newProduct.id);
    bumpProductMutationEpoch();

    // Optimistic UI update
    productsRef.current = [newProduct, ...productsRef.current];
    setProducts(prev => [newProduct, ...prev]);
    if (productsSearchRef.current.active) {
      productsSearchSeqRef.current += 1;
      productsSearchAbortRef.current?.abort();
      productsSearchAbortRef.current = null;
      productsSearchParamsRef.current = { q: '', category: 'الكل', sortBy: 'rating' };
      const empty = createEmptySearch<Product>();
      productsSearchRef.current = empty;
      setProductsSearch(empty);
      setProductsSearchResetKey(k => k + 1);
    }
    setActiveSection('market');
    setActiveTab('marketplace');

    // Remote persistence to Firebase and Express server
    try {
      await saveRemoteProduct(newProduct);
    } finally {
      pendingCreateProductIdsRef.current.delete(newProduct.id);
      isCreatingProductRef.current = false;
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!productId || deletingProductIdsRef.current.has(productId)) return;
    deletingProductIdsRef.current.add(productId);
    try {
      bumpProductMutationEpoch();
      productsRef.current = productsRef.current.filter(p => p.id !== productId);
      setProducts(prev => prev.filter(p => p.id !== productId));
      updateProductsSearchItems(list => list.filter(p => p.id !== productId));
      await deleteRemoteProduct(productId, currentUser?.id && currentUser.id !== 'guest' ? currentUser.id : undefined);
    } finally {
      deletingProductIdsRef.current.delete(productId);
    }
  };

  // Cart quantity update
  const handleUpdateCartQuantity = (productId: string, newQuantity: number) => {
    if (newQuantity <= 0) {
      handleRemoveFromCart(productId);
      return;
    }
    cartMutationEpochRef.current += 1;
    setCartItems(prev => prev.map(item => 
      item.product.id === productId ? { ...item, quantity: newQuantity } : item
    ));
  };

  const handleRemoveFromCart = (productId: string) => {
    cartMutationEpochRef.current += 1;
    setCartItems(prev => prev.filter(item => item.product.id !== productId));
  };

  // 3. Checkout Completion Handler (Multi-step result)
  const handleCheckoutComplete = (ordersData: {
    items: CartItem[];
    totalPaid: number;
    paymentMethod: string;
    transactionId?: string;
  }) => {
    const txId = (ordersData.transactionId || '').trim();
    if (checkoutCompleteInFlightRef.current) return;
    if (txId) {
      if (handledTransactionIdsRef.current.has(txId)) return;
      if (ordersRef.current.some(o => o.paymentTransactionId === txId)) return;
      handledTransactionIdsRef.current.add(txId);
    }
    checkoutCompleteInFlightRef.current = true;

    // Deduplicate cart items by product.id (summing quantities) to prevent duplicate orders even without transactionId
    const dedupItemsMap = new Map<string, CartItem>();
    for (const item of ordersData.items) {
      if (!item?.product?.id) continue;
      const prev = dedupItemsMap.get(item.product.id);
      if (prev) {
        dedupItemsMap.set(item.product.id, { ...prev, quantity: prev.quantity + item.quantity });
      } else {
        dedupItemsMap.set(item.product.id, { ...item });
      }
    }
    const uniqueItems = Array.from(dedupItemsMap.values());

    const newOrders: Order[] = uniqueItems.map(item => ({
      ...(txId ? { paymentTransactionId: txId } : {}),
      id: generateEntityId('ord'),
      productId: item.product.id,
      productTitle: item.product.title,
      productImage: item.product.media?.[0]?.url || 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&auto=format&fit=crop&q=80',
      category: item.product.category,
      sellerId: item.product.sellerId,
      sellerUsername: item.product.seller.username,
      sellerDisplayName: item.product.seller.displayName,
      buyerId: currentUser.id,
      buyerUsername: currentUser.username,
      buyerDisplayName: currentUser.displayName,
      buyerEmail: currentUser.email,
      unitPrice: item.product.price,
      quantity: item.quantity,
      totalPaid: item.product.price * item.quantity, // CRITICAL: Fixes user bug #3
      purchasedAt: new Date().toISOString(),
      downloadUrl: item.product.fileUrl,
      isEscrowReleased: false,
      escrowReleaseDate: 'متبقي 14 يوماً بحماية الضمان Escrow',
      status: 'completed',
      hasRatedSeller: false
    }));

    // Prepend to orders
    ordersRef.current = [...newOrders, ...ordersRef.current];
    setOrders(prev => [...newOrders, ...prev]);

    // Persist all new orders in a single batch request to Express & Firebase
    saveRemoteOrdersBatch(newOrders).finally(() => {
      checkoutCompleteInFlightRef.current = false;
    });

    // ACCURATE SALES COUNT & REVENUE UPDATE FOR PURCHASED PRODUCTS
    const boughtQtyMap = new Map<string, number>();
    ordersData.items.forEach(it => {
      boughtQtyMap.set(it.product.id, (boughtQtyMap.get(it.product.id) || 0) + it.quantity);
    });

    const applySalesUpdate = (list: Product[]) => list.map(p => {
      const addQty = boughtQtyMap.get(p.id);
      if (addQty) {
        return {
          ...p,
          salesCount: (p.salesCount || 0) + addQty,
          seller: {
            ...p.seller,
            totalSales: (p.seller?.totalSales || 0) + addQty
          }
        };
      }
      return p;
    });
    bumpProductMutationEpoch();
    const nextProducts = applySalesUpdate(productsRef.current.length > 0 ? productsRef.current : products);
    productsRef.current = nextProducts;
    setProducts(nextProducts);
    updateProductsSearchItems(applySalesUpdate);

    // ACCURATE REVENUE & SELLER SALES UPDATE IF CURRENT USER IS THE SELLER
    let userSalesAdded = 0;
    const soldTitles: string[] = [];
    ordersData.items.forEach(it => {
      const isSeller = Boolean(
        currentUser && currentUser.id !== 'guest' &&
        it.product.sellerId && it.product.sellerId === currentUser.id
      );
      if (isSeller) {
        userSalesAdded += it.quantity;
        soldTitles.push(it.product.title);
      }
    });

    if (userSalesAdded > 0) {
      setCurrentUser(prev => {
        const updated = {
          ...prev,
          totalSales: (prev.totalSales || 0) + userSalesAdded
        };
        try { localStorage.setItem('socialcart_user', JSON.stringify(updated)); } catch {}
        return updated;
      });

      const sellerNotif: NotificationItem = {
        id: generateEntityId('notif_sale'),
        title: '💰 مبيعات جديدة أضيفت لمحفظتك!',
        message: `تم شراء (${userSalesAdded}) نسخة من منتجاتك (${soldTitles.join(', ')}). زاد إجمالي مبيعاتك وأرباحك بحماية الضمان Escrow.`,
        type: 'market',
        isRead: false,
        createdAt: new Date().toISOString(),
        linkTab: 'profile'
      };
      setNotifications(prev => [sellerNotif, ...prev]);
    }

    // Remove bought items from cart
    cartMutationEpochRef.current += 1;
    const boughtIds = new Set(ordersData.items.map(i => i.product.id));
    setCartItems(prev => prev.filter(i => !boughtIds.has(i.product.id)));

    // Add security notification for the buyer
    const newNotif: NotificationItem = {
      id: generateEntityId('notif'),
      title: '🎉 اكتملت عملية الشراء بنجاح بحماية الضمان',
      message: `تم تأكيد دفع $${ordersData.totalPaid} عبر ${ordersData.paymentMethod}. ملفاتك متاحة الآن في صفحة مشترياتي.`,
      type: 'market',
      isRead: false,
      createdAt: new Date().toISOString(),
      linkTab: 'purchases'
    };
    setNotifications(prev => [newNotif, ...prev]);

    setActiveTab('purchases');
  };

  // 4. Download file handler (validate URL scheme strictly before opening)
  const handleDownloadFile = (order: Order) => {
    const safeUrl = getSafeHttpUrl(order.downloadUrl);
    if (!safeUrl) {
      alert('⚠️ رابط التحميل غير صالح أو غير آمن.');
      return;
    }
    window.open(safeUrl, '_blank', 'noopener,noreferrer');
    alert(`📥 بدأ تنزيل ملف "${order.productTitle}" بنجاح!\nالرابط مشفر ومحمي برقم الطلب #${order.id}`);
  };

  // 5. Rate seller handler
  const handleRateSellerSubmit = async (orderId: string, rating: number, comment: string) => {
    const targetOrder = findOrderInAll(orderId);
    if (!targetOrder || targetOrder.hasRatedSeller || ratingOrderIdsRef.current.has(orderId)) return;
    ratingOrderIdsRef.current.add(orderId);

    try {
      const updatedOrder: Order = { ...targetOrder, hasRatedSeller: true };
      const applyOrderUpdate = (list: Order[]) => list.map(o => (o.id === orderId ? updatedOrder : o));
      ordersRef.current = applyOrderUpdate(ordersRef.current);
      setOrders(applyOrderUpdate);
      updateOrdersSearchItems(applyOrderUpdate);

      const newReview: SellerReview = {
        id: generateEntityId('rev'),
        buyerId: currentUser.id,
        buyerUsername: currentUser.username,
        buyerAvatar: currentUser.avatar,
        rating,
        comment,
        date: new Date().toISOString(),
        productTitle: targetOrder.productTitle
      };

      bumpProductMutationEpoch();

      // Attach review strictly to the purchased product so each rev_<uuid> is unique across all products
      const updatedProductsToSync: Product[] = [];
      const applyReviewToProduct = (p: Product): Product => {
        if (p.id !== targetOrder.productId) return p;
        const existingRevs = p.reviews || [];
        if (existingRevs.some(r => r.id === newReview.id)) return p;
        const updatedReviews = [newReview, ...existingRevs];
        const avg = Number((updatedReviews.reduce((s, r) => s + Number(r.rating || 0), 0) / updatedReviews.length).toFixed(1));
        const updatedProd = {
          ...p,
          rating: avg,
          reviews: updatedReviews,
          seller: {
            ...p.seller,
            rating: avg,
            reviewsCount: updatedReviews.length
          }
        };
        if (!updatedProductsToSync.some(up => up.id === updatedProd.id)) {
          updatedProductsToSync.push(updatedProd);
        }
        return updatedProd;
      };
      const nextProducts = (productsRef.current.length > 0 ? productsRef.current : products).map(applyReviewToProduct);
      productsRef.current = nextProducts;
      setProducts(nextProducts);
      updateProductsSearchItems(list => list.map(applyReviewToProduct));

      // If target seller is the current logged in user (strict immutable sellerId check), update their sellerRating & reviewsCount
      if (currentUser && targetOrder.sellerId && !targetOrder.sellerDeleted && targetOrder.sellerId === currentUser.id) {
        setCurrentUser(prev => {
          const nextReviewsCount = (prev.sellerReviewsCount || 0) + 1;
          const prevSum = (prev.sellerRating || 5) * (prev.sellerReviewsCount || 0);
          const newAvg = Number(((prevSum + rating) / nextReviewsCount).toFixed(1));
          const updated = {
            ...prev,
            sellerRating: newAvg,
            sellerReviewsCount: nextReviewsCount
          };
          try { localStorage.setItem('socialcart_user', JSON.stringify(updated)); } catch {}
          return updated;
        });
      }

      const serverRevRes = await addRemoteProductReview({
        productId: targetOrder.productId,
        orderId,
        rating,
        comment,
        reviewId: newReview.id
      });
      if (serverRevRes.ok) {
        if (serverRevRes.product) {
          const applyServerProd = (list: Product[]) => list.map(p => (p.id === serverRevRes.product!.id ? serverRevRes.product! : p));
          productsRef.current = applyServerProd(productsRef.current);
          setProducts(applyServerProd);
          updateProductsSearchItems(applyServerProd);
        }
        if (serverRevRes.order) {
          const applyServerOrder = (list: Order[]) => list.map(o => (o.id === orderId ? serverRevRes.order! : o));
          ordersRef.current = applyServerOrder(ordersRef.current);
          setOrders(applyServerOrder);
          updateOrdersSearchItems(applyServerOrder);
        }
      } else if (serverRevRes.status && serverRevRes.status >= 400 && serverRevRes.status < 500) {
        // Explicit server rejection (e.g. 409 already rated / 403 forbidden / 404 missing) -> roll back optimistic order flag
        const revertOrder = (list: Order[]) => list.map(o => (o.id === orderId ? targetOrder : o));
        ordersRef.current = revertOrder(ordersRef.current);
        setOrders(revertOrder);
        updateOrdersSearchItems(revertOrder);
        const revertReview = (p: Product): Product => {
          if (p.id !== targetOrder.productId) return p;
          const revertedReviews = (p.reviews || []).filter(r => r.id !== newReview.id);
          const avg = revertedReviews.length > 0
            ? Number((revertedReviews.reduce((s, r) => s + Number(r.rating || 0), 0) / revertedReviews.length).toFixed(1))
            : 0;
          return {
            ...p,
            rating: avg,
            reviewsCount: revertedReviews.length,
            reviews: revertedReviews,
            seller: p.seller ? { ...p.seller, rating: avg, reviewsCount: revertedReviews.length } : p.seller
          };
        };
        const revertedProducts = productsRef.current.map(revertReview);
        productsRef.current = revertedProducts;
        setProducts(revertedProducts);
        updateProductsSearchItems(list => list.map(revertReview));
      } else {
        // Network/legacy fallback when atomic endpoint is unreachable
        await saveRemoteOrder(updatedOrder);
        for (const prod of updatedProductsToSync) {
          await saveRemoteProduct(prod);
        }
      }
    } finally {
      ratingOrderIdsRef.current.delete(orderId);
    }
  };

  const handleDeleteReview = async (productId: string, reviewId: string) => {
    const deleteKey = `${productId}:${reviewId}`;
    if (deletingReviewIdsRef.current.has(deleteKey)) return;
    deletingReviewIdsRef.current.add(deleteKey);

    try {
      bumpProductMutationEpoch();
      const applyDeleteReview = (p: Product): Product => {
        if (p.id !== productId) return p;
        const nextReviews = (p.reviews || []).filter(r => r.id !== reviewId);
        const avg = nextReviews.length > 0
          ? Number((nextReviews.reduce((s, r) => s + Number(r.rating || 0), 0) / nextReviews.length).toFixed(1))
          : 0;
        return {
          ...p,
          rating: avg,
          reviews: nextReviews,
          seller: {
            ...p.seller,
            rating: avg,
            reviewsCount: nextReviews.length
          }
        };
      };
      const nextProducts = (productsRef.current.length > 0 ? productsRef.current : products).map(applyDeleteReview);
      productsRef.current = nextProducts;
      setProducts(nextProducts);
      updateProductsSearchItems(list => list.map(applyDeleteReview));

      await deleteRemoteReview(productId, reviewId, currentUser?.id && currentUser.id !== 'guest' ? currentUser.id : undefined);
    } finally {
      deletingReviewIdsRef.current.delete(deleteKey);
    }
  };

  // 6. Report and Refund Submission
  const handleReportSubmit = async (data: {
    targetType: string;
    targetId: string;
    reason: string;
    details: string;
    requestRefund: boolean;
  }) => {
    if (data.targetType === 'order' && data.requestRefund) {
      const targetOrder = findOrderInAll(data.targetId);
      if (targetOrder && (targetOrder.status === 'refunded' || refundingOrderIdsRef.current.has(data.targetId))) {
        return;
      }
      refundingOrderIdsRef.current.add(data.targetId);
      try {
        if (targetOrder) {
          const refundedOrder: Order = { ...targetOrder, status: 'refunded' };
          const applyRefund = (list: Order[]) => list.map(o => (o.id === data.targetId ? refundedOrder : o));
          ordersRef.current = applyRefund(ordersRef.current);
          setOrders(applyRefund);
          updateOrdersSearchItems(applyRefund);
          await saveRemoteOrder(refundedOrder);
        } else {
          const applyRefundFlag = (list: Order[]) => list.map(o => o.id === data.targetId ? { ...o, status: 'refunded' as const } : o);
          setOrders(applyRefundFlag);
          updateOrdersSearchItems(applyRefundFlag);
        }
      } finally {
        refundingOrderIdsRef.current.delete(data.targetId);
      }
    } else {
      const reportKey = `${data.targetType}:${data.targetId}:${data.reason.trim()}`;
      if (submittedReportKeysRef.current.has(reportKey)) {
        return;
      }
      submittedReportKeysRef.current.add(reportKey);
    }

    const notif: NotificationItem = {
      id: generateEntityId('notif'),
      title: '🛡️ تم استلام بلاغك وطلب استرجاع الأموال',
      message: `تم فتح تذكرة نزاع أمنية بخصوص "${data.reason}". تم تجميد أموال البائع في محفظة الضمان لحمايتك.`,
      type: 'security',
      isRead: false,
      createdAt: new Date().toISOString(),
      linkTab: 'purchases'
    };
    setNotifications(prev => [notif, ...prev]);
  };

  // 7. Messages Handlers
  const handleSendMessage = (conversationId: string, text: string, media?: MediaItem[]) => {
    const targetConv = findConvInAll(conversationId);
    if (!targetConv) {
      return;
    }
    // Block sending into any conversation where the other party's account has been deleted
    if (isConversationDeleted(targetConv)) {
      return;
    }

    const trimmedText = (text || '').trim();
    const mediaList = Array.isArray(media) ? media : [];
    if (trimmedText || mediaList.length > 0) {
      const mediaSig = mediaList.map(m => `${m.id || ''}:${m.type}:${(m.url || '').slice(0, 64)}:${(m.url || '').length}`).join('|');
      const dedupKey = `${conversationId}:${trimmedText}:${mediaSig}`;
      const nowMs = Date.now();
      if (lastSentMsgRef.current && lastSentMsgRef.current.key === dedupKey && nowMs - lastSentMsgRef.current.at < 1500) {
        return;
      }
      lastSentMsgRef.current = { key: dedupKey, at: nowMs };
    }

    const nowIso = new Date().toISOString();
    const myU = normalizeUsername(currentUser.username);
    const myId = currentUser.id && currentUser.id !== 'guest' ? currentUser.id : '';
    const newMsg: Message = {
      id: generateEntityId('msg'),
      senderId: currentUser.id,
      senderUsername: currentUser.username,
      senderAvatar: currentUser.avatar,
      text,
      media,
      createdAt: nowIso,
      isMe: true,
      readBy: myU ? [myU] : [],
      readByIds: myId ? [myId] : []
    };

    const partner = getConversationPartner(targetConv, currentUser);
    const otherUser = normalizeUsername(partner?.username);
    const otherId = partner?.id ? String(partner.id).trim() : '';

    const nextUnreadBy = { ...(targetConv.unreadCountBy || {}) };
    const nextUnreadById = { ...(targetConv.unreadCountById || {}) };
    const nextLastReadBy = { ...(targetConv.lastReadAtBy || {}) };
    const nextLastReadById = { ...(targetConv.lastReadAtById || {}) };
    if (myU) {
      nextUnreadBy[myU] = 0;
      nextLastReadBy[myU] = nowIso;
    }
    if (myId) {
      nextUnreadById[myId] = 0;
      nextLastReadById[myId] = nowIso;
    }
    if (otherUser) {
      nextUnreadBy[otherUser] = (nextUnreadBy[otherUser] || 0) + 1;
    }
    if (otherId) {
      nextUnreadById[otherId] = (nextUnreadById[otherId] || 0) + 1;
    }

    const existingMessages = Array.isArray(targetConv.messages) ? targetConv.messages : [];
    const updatedMessages = [...existingMessages, newMsg].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );

    const updatedConv: Conversation = {
      ...targetConv,
      lastMessage: text || (media?.length ? 'ملف وسائط مرفق' : ''),
      lastMessageTime: nowIso,
      unreadCount: 0,
      unreadCountBy: nextUnreadBy,
      unreadCountById: nextUnreadById,
      lastReadAtBy: nextLastReadBy,
      lastReadAtById: nextLastReadById,
      messages: updatedMessages
    };

    // Update ref synchronously so rapid sequential messages never drop message #1 or unread counts
    conversationsRef.current = conversationsRef.current.map(c => c.id === conversationId ? updatedConv : c);
    updateConvsSearchItems(list => list.map(c => c.id === conversationId ? updatedConv : c));
    sendRemoteMessage(conversationId, newMsg, nextUnreadBy, updatedConv, nextUnreadById);

    setConversations(prev => {
      const next = prev.map(c => c.id === conversationId ? updatedConv : c);
      const userKey = getUserStorageKey('socialcart_conversations', currentUser.id);
      try { localStorage.setItem(userKey, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const handleDeleteConversation = (conversationId: string) => {
    if (!conversationId || deletingConvIdsRef.current.has(conversationId)) return;
    deletingConvIdsRef.current.add(conversationId);

    // 1. Mark as permanently deleted for this user
    addDeletedConvId(currentUser.id, conversationId);

    // Update ref synchronously
    conversationsRef.current = conversationsRef.current.filter(c => c.id !== conversationId);
    updateConvsSearchItems(list => list.filter(c => c.id !== conversationId));

    // Hide per-user on the server so the other party keeps their conversation history intact
    deleteRemoteConversation(conversationId, currentUser.id).finally(() => {
      deletingConvIdsRef.current.delete(conversationId);
    });

    // 2. Remove from active state and persist to user storage
    setConversations(prev => {
      const filtered = prev.filter(c => c.id !== conversationId);
      const userKey = getUserStorageKey('socialcart_conversations', currentUser.id);
      try { localStorage.setItem(userKey, JSON.stringify(filtered)); } catch {}
      return filtered;
    });

    // 3. Remove from shared pool to prevent re-injection on reload
    try {
      const existingPoolRaw = localStorage.getItem('socialcart_shared_conversations_pool');
      if (existingPoolRaw) {
        const existingPool: Conversation[] = JSON.parse(existingPoolRaw);
        if (Array.isArray(existingPool)) {
          const filteredPool = existingPool.filter(c => c && c.id !== conversationId);
          localStorage.setItem('socialcart_shared_conversations_pool', JSON.stringify(filteredPool));
        }
      }
    } catch {}

    // 4. Reset selected conversation pointers
    if (selectedMarketConvId === conversationId) {
      setSelectedMarketConvId(null);
    }
    if (selectedSocialConvId === conversationId) {
      setSelectedSocialConvId(null);
    }

    // 5. Also remove notifications related to this deleted conversation
    setNotifications(prev => prev.filter(n => n.targetConvId !== conversationId));
  };

  const handleToggleConversationUnread = (conversationId: string) => {
    const target = findConvInAll(conversationId);
    if (!target) return;
    const userKey = (currentUser.username || '').toLowerCase().trim().replace(/^@/, '');
    const currentStoredUnread = getConversationUnreadCount(target, currentUser.username, null, currentUser.id);
    const newUnread = currentStoredUnread > 0 ? 0 : 1;

    if (newUnread > 0) {
      if (selectedMarketConvId === conversationId) {
        setSelectedMarketConvId(null);
      }
      if (selectedSocialConvId === conversationId) {
        setSelectedSocialConvId(null);
      }
    }

    const applyToggle = (list: Conversation[]) => list.map(c => {
      if (c.id !== conversationId) return c;
      const nextUnreadBy = { ...(c.unreadCountBy || {}) };
      if (userKey && !isConversationDeleted(c)) {
        nextUnreadBy[userKey] = newUnread;
      }
      const nextUnreadById = { ...(c.unreadCountById || {}) };
      if (currentUser.id && currentUser.id !== 'guest') {
        nextUnreadById[currentUser.id] = newUnread;
      }
      return {
        ...c,
        unreadCount: newUnread,
        unreadCountBy: nextUnreadBy,
        unreadCountById: nextUnreadById
      };
    });

    conversationsRef.current = applyToggle(conversationsRef.current);
    updateConvsSearchItems(applyToggle);
    markRemoteConversationUnread(conversationId, currentUser.username, newUnread, currentUser.id);

    setConversations(prev => {
      const next = applyToggle(prev);
      const key = getUserStorageKey('socialcart_conversations', currentUser.id);
      try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const handleStartNewConversation = (
    participantUsername: string,
    participantDisplayName: string,
    participantAvatar: string,
    type: 'social' | 'market',
    initialMessage?: string,
    productTitle?: string,
    targetUserId?: string
  ) => {
    setActiveSection(type);

    const cleanUsername = participantUsername.replace(/^@/, '').trim();
    const myU = (currentUser.username || '').toLowerCase().trim().replace(/^@/, '');
    const myId = (currentUser.id || '').trim();
    const targetU = cleanUsername.toLowerCase().trim();

    const startLockKey = `${type}:${(targetUserId || targetU || '').trim().toLowerCase()}:${(productTitle || '').trim()}`;

    const startWithResolvedId = async () => {
      if (startingConvKeysRef.current.has(startLockKey)) return;
      startingConvKeysRef.current.add(startLockKey);
      let resolvedLockKey = '';

      try {
        let resolvedTargetId = (targetUserId || '').trim();
        if (!resolvedTargetId) {
          const fetchedId = await resolveRemoteUserId(cleanUsername);
          if (fetchedId) resolvedTargetId = fetchedId;
        }
        if (!resolvedTargetId || resolvedTargetId === myId) {
          const toast = document.createElement('div');
          toast.className = 'fixed bottom-5 left-5 z-50 bg-rose-600 text-white px-4 py-2.5 rounded-2xl shadow-xl text-xs font-bold flex items-center gap-2 animate-fadeIn';
          const span = document.createElement('span');
          span.textContent = 'تعذر بدء المحادثة: المستخدم المستهدف غير متاح.';
          toast.appendChild(span);
          document.body.appendChild(toast);
          setTimeout(() => toast.remove(), 3000);
          return;
        }

        resolvedLockKey = `${type}:${resolvedTargetId.toLowerCase()}:${(productTitle || '').trim()}`;
        if (resolvedLockKey !== startLockKey) {
          if (startingConvKeysRef.current.has(resolvedLockKey)) return;
          startingConvKeysRef.current.add(resolvedLockKey);
        }

        // Strict matching ONLY by active (non-deleted) immutable userId pair — NEVER reuse deleted conversations!
        const allKnownConvs = [
          ...conversationsRef.current,
          ...convsSearchRef.current.items.filter(sc => !conversationsRef.current.some(mc => mc.id === sc.id))
        ];
        const existing = resolvedTargetId
          ? allKnownConvs.find(c => {
              if (c.type !== type) return false;
              if (isConversationDeleted(c)) return false;
              const c1 = (c.creatorId || c.userId || '').trim();
              const c2 = (c.participantId || '').trim();
              const isPair = (c1 === myId && c2 === resolvedTargetId) || (c1 === resolvedTargetId && c2 === myId);
              if (!isPair) return false;
              if (type === 'market' && productTitle) {
                return c.relatedProductTitle === productTitle;
              }
              return true;
            })
          : undefined;

        if (existing) {
          if (initialMessage && initialMessage.trim()) {
            handleSendMessage(existing.id, initialMessage.trim());
          }
          if (productTitle && existing.relatedProductTitle !== productTitle) {
            const applyTitle = (list: Conversation[]) =>
              list.map(c => c.id === existing.id ? { ...c, relatedProductTitle: productTitle, type } : c);
            conversationsRef.current = applyTitle(conversationsRef.current);
            setConversations(prev => applyTitle(prev));
            updateConvsSearchItems(applyTitle);
          }
          if (type === 'market') {
            setSelectedMarketConvId(existing.id);
          } else {
            setSelectedSocialConvId(existing.id);
          }
          handleMarkConversationRead(existing.id);
          setActiveTab('messages');
          return;
        }

        const nowIso = new Date().toISOString();
        const newConvId = generateEntityId('conv');
        const trimmedMessage = initialMessage?.trim();
        const newConv: Conversation = {
          id: newConvId,
          userId: myId,
          creatorId: myId,
          creatorUsername: currentUser.username,
          creatorDisplayName: currentUser.displayName,
          creatorAvatar: currentUser.avatar,
          creatorDeleted: false,
          participantId: resolvedTargetId || '',
          participantUsername: cleanUsername,
          participantDisplayName,
          participantAvatar,
          participantDeleted: false,
          deletedParticipantIds: [],
          participants: Array.from(new Set([myU, targetU])),
          isVerified: true,
          type,
          relatedProductTitle: type === 'market' ? productTitle : undefined,
          lastMessage: trimmedMessage || (type === 'market' && productTitle ? `استفسار: ${productTitle}` : (type === 'market' ? 'استفسار جديد في المتجر' : 'محادثة اجتماعية جديدة')),
          lastMessageTime: nowIso,
          unreadCount: 0,
          unreadCountBy: {
            [myU]: 0,
            ...(trimmedMessage ? { [targetU]: 1 } : {})
          },
          unreadCountById: {
            ...(myId ? { [myId]: 0 } : {}),
            ...(trimmedMessage && resolvedTargetId ? { [resolvedTargetId]: 1 } : {})
          },
          lastReadAtBy: {
            [myU]: nowIso
          },
          lastReadAtById: myId ? { [myId]: nowIso } : {},
          messages: trimmedMessage
            ? [
                {
                  id: generateEntityId('msg_init'),
                  senderId: myId,
                  senderUsername: currentUser.username,
                  senderAvatar: currentUser.avatar,
                  text: trimmedMessage,
                  createdAt: nowIso,
                  isMe: true,
                  readBy: myU ? [myU] : [],
                  readByIds: myId ? [myId] : []
                }
              ]
            : []
        };

        conversationsRef.current = [newConv, ...conversationsRef.current];
        setConversations(prev => [newConv, ...prev]);
        if (type === 'market') {
          setSelectedMarketConvId(newConvId);
        } else {
          setSelectedSocialConvId(newConvId);
        }
        setActiveTab('messages');
        await saveRemoteConversation(newConv);
      } finally {
        startingConvKeysRef.current.delete(startLockKey);
        if (resolvedLockKey && resolvedLockKey !== startLockKey) {
          startingConvKeysRef.current.delete(resolvedLockKey);
        }
      }
    };

    void startWithResolvedId();
  };

  const handleOpenDirectChat = (
    username: string,
    displayName: string,
    avatar: string,
    productTitle?: string,
    targetUserId?: string
  ) => {
    if (!isLoggedIn) {
      setIsAuthModalOpen(true);
      return;
    }

    const targetType: 'social' | 'market' = productTitle ? 'market' : 'social';
    setActiveSection(targetType);

    const cleanUsername = username.replace(/^@/, '').trim();
    handleStartNewConversation(
      cleanUsername,
      displayName,
      avatar,
      targetType,
      '',
      targetType === 'market' ? productTitle : undefined,
      targetUserId
    );
  };

  // 8. Profile Update Handler (Saves non-credential profile fields locally & to server)
  const handleAuthUserUpdated = (updatedUser: User, extra?: { newPassword?: string; newEmail?: string }) => {
    const safeUser = sanitizeClientUser(updatedUser);
    setCurrentUser(prev => {
      const merged = sanitizeClientUser({ ...prev, ...safeUser });
      try {
        localStorage.setItem('socialcart_user', JSON.stringify(merged));
      } catch (err) {
        console.warn('Notice: localStorage user save:', err);
      }
      return merged;
    });

    const registeredStr = localStorage.getItem('socialcart_registered_users');
    let registeredUsers: User[] = [];
    if (registeredStr) {
      try { registeredUsers = JSON.parse(registeredStr); } catch {}
    }
    const idx = registeredUsers.findIndex(u =>
      (safeUser.id && u.id === safeUser.id) ||
      (currentUser.id && u.id === currentUser.id)
    );
    if (idx >= 0) {
      registeredUsers[idx] = sanitizeClientUser({ ...registeredUsers[idx], ...safeUser });
    } else {
      registeredUsers.push(safeUser);
    }
    try {
      localStorage.setItem('socialcart_registered_users', JSON.stringify(registeredUsers));
    } catch (err) {
      console.warn('Notice: localStorage registered_users save:', err);
    }

    // Sync Firebase Auth credentials best-effort without touching POST /api/users
    if (auth.currentUser) {
      if (extra?.newPassword) {
        updatePassword(auth.currentUser, extra.newPassword).catch(err =>
          console.log('Notice: Firebase password update:', err.message)
        );
      }
      if (extra?.newEmail && extra.newEmail !== auth.currentUser.email) {
        updateEmail(auth.currentUser, extra.newEmail).catch(err =>
          console.log('Notice: Firebase email update:', err.message)
        );
      }
    }
  };

  const handleUpdateProfile = (updated: Partial<User>) => {
    const activeUser = currentUserRef.current;
    const { password: _ignorePw, email: _ignoreEmail, isEmailVerified: _ignoreVerified, ...safeProfileUpdates } = updated;
    const displayNameChanged = 'displayName' in safeProfileUpdates && (safeProfileUpdates.displayName ?? '') !== (activeUser.displayName ?? '');
    const usernameChanged = 'username' in safeProfileUpdates && (safeProfileUpdates.username ?? '') !== (activeUser.username ?? '');
    const avatarChanged = 'avatar' in safeProfileUpdates && (safeProfileUpdates.avatar ?? '') !== (activeUser.avatar ?? '');
    const bioChanged = 'bio' in safeProfileUpdates && (safeProfileUpdates.bio ?? '') !== (activeUser.bio ?? '');
    const savedCardChanged = 'savedCard' in safeProfileUpdates && JSON.stringify(safeProfileUpdates.savedCard ?? null) !== JSON.stringify(activeUser.savedCard ?? null);
    const hasServerProfileFields = displayNameChanged || usernameChanged || avatarChanged || bioChanged;

    if (!hasServerProfileFields && !savedCardChanged && Object.keys(safeProfileUpdates).every(k => (safeProfileUpdates as any)[k] === (activeUser as any)[k])) {
      return;
    }

    const nextUser: User = sanitizeClientUser({ ...activeUser, ...safeProfileUpdates });
    if ('savedCard' in safeProfileUpdates) {
      nextUser.savedCard = safeProfileUpdates.savedCard ?? null;
    }
    currentUserRef.current = nextUser;

    setCurrentUser(prev => {
      const merged = sanitizeClientUser({ ...prev, ...safeProfileUpdates });
      if ('savedCard' in safeProfileUpdates) {
        merged.savedCard = safeProfileUpdates.savedCard ?? null;
      }
      return merged;
    });

    // 1. Immediately persist sanitized user to active user localStorage
    try {
      localStorage.setItem('socialcart_user', JSON.stringify(nextUser));
    } catch (err) {
      console.warn('Notice: localStorage user save:', err);
    }

    // 2. Persist to registered users list for multi-account caching (no plaintext passwords)
    const registeredStr = localStorage.getItem('socialcart_registered_users');
    let registeredUsers: User[] = [];
    if (registeredStr) {
      try { registeredUsers = JSON.parse(registeredStr); } catch {}
    }
    const idx = registeredUsers.findIndex(u =>
      Boolean(u && ((nextUser.id && u.id === nextUser.id) || (activeUser.id && u.id === activeUser.id)))
    );
    if (idx >= 0) {
      registeredUsers[idx] = sanitizeClientUser({ 
        ...registeredUsers[idx], 
        ...nextUser,
        savedCard: nextUser.savedCard ?? null
      });
    } else {
      registeredUsers.push(nextUser);
    }
    try {
      localStorage.setItem('socialcart_registered_users', JSON.stringify(registeredUsers));
    } catch (err) {
      console.warn('Notice: localStorage registered_users save:', err);
    }

    // 3. Persist safe profile fields to server REST API and Firebase Firestore only when changed
    // Rely on saveRemoteUser's payload-keyed in-flight deduplication so distinct rapid edits are never dropped
    const syncSignal = getActiveSyncSignal();
    const saveUserPromise = hasServerProfileFields
      ? saveRemoteUser({
          id: nextUser.id,
          displayName: nextUser.displayName,
          username: nextUser.username,
          avatar: nextUser.avatar,
          bio: nextUser.bio,
          joinedDate: nextUser.joinedDate,
          isVerifiedSeller: nextUser.isVerifiedSeller,
          sellerRating: nextUser.sellerRating,
          sellerReviewsCount: nextUser.sellerReviewsCount,
          totalSales: nextUser.totalSales,
          trustScore: nextUser.trustScore
        } as User, syncSignal)
      : Promise.resolve(null);

    // 4. If logged into Firebase Auth, synchronize profile fields safely
    if (auth.currentUser && (displayNameChanged || avatarChanged)) {
      updateProfile(auth.currentUser, {
        displayName: safeProfileUpdates.displayName || auth.currentUser.displayName,
        photoURL: safeProfileUpdates.avatar || auth.currentUser.photoURL
      }).catch(err => console.log('Notice: Firebase profile update:', err.message));
    }

    // 5. If avatar, displayName or username actually changed, synchronize authored posts & products atomically
    if (displayNameChanged || usernameChanged || avatarChanged) {
      const oldUsername = activeUser.username;
      const newUsername = nextUser.username || oldUsername;
      const newDisplayName = nextUser.displayName || activeUser.displayName;
      const newAvatar = nextUser.avatar || activeUser.avatar;
      const cleanOld = (oldUsername || '').toLowerCase();
      const cleanNew = (newUsername || '').toLowerCase();

      const applyAuthorUpdate = (list: Post[]) =>
        list.map(post => {
          const pAuthorUser = (post.author?.username || '').toLowerCase();
          if (
            post.userId === activeUser.id ||
            post.author?.id === activeUser.id ||
            (cleanOld && pAuthorUser === cleanOld) ||
            (cleanNew && pAuthorUser === cleanNew)
          ) {
            return {
              ...post,
              author: {
                ...post.author,
                displayName: newDisplayName,
                username: newUsername,
                avatar: newAvatar
              }
            };
          }
          return post;
        });

      bumpPostMutationEpoch();
      postsRef.current = applyAuthorUpdate(postsRef.current);
      setPosts(prevPosts => applyAuthorUpdate(prevPosts));
      updatePostsSearchItems(applyAuthorUpdate);
      void saveUserPromise.then(savedUser => {
        if (!savedUser || syncSignal?.aborted) return;
        return syncRemoteAuthorProfile({
          userId: activeUser.id,
          oldUsername,
          newUsername,
          displayName: savedUser.displayName || newDisplayName,
          avatar: savedUser.avatar || newAvatar
        });
      });

      const currentProductsList = productsRef.current;
      const combinedProductsMap = new Map<string, Product>();
      currentProductsList.forEach(p => { if (p && p.id) combinedProductsMap.set(p.id, p); });
      productsSearchRef.current.items.forEach(p => { if (p && p.id && !combinedProductsMap.has(p.id)) combinedProductsMap.set(p.id, p); });
      const updatedProds = Array.from(combinedProductsMap.values())
        .filter(prod =>
          prod.sellerId &&
          prod.sellerId === activeUser.id &&
          (prod.seller?.displayName !== newDisplayName ||
            prod.seller?.username !== newUsername ||
            prod.seller?.avatar !== newAvatar)
        )
        .map(prod => ({
          ...prod,
          seller: {
            ...prod.seller,
            displayName: newDisplayName,
            username: newUsername,
            avatar: newAvatar
          }
        }));

      if (updatedProds.length > 0) {
        const updatedMap = new Map(updatedProds.map(p => [p.id, p]));
        const applySellerUpdate = (list: Product[]) => list.map(p => updatedMap.get(p.id) || p);
        productsRef.current = applySellerUpdate(currentProductsList);
        setProducts(prevProducts => applySellerUpdate(prevProducts));
        updateProductsSearchItems(applySellerUpdate);
        updatedProds.forEach(p => {
          void saveRemoteProduct(p);
        });
      }
    }
  };

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-hidden bg-slate-100/70 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors duration-200">
      {sessionGatewayError && (
        <div
          data-testid="gateway-error-banner"
          className="fixed top-16 left-4 right-4 z-[65] max-w-xl mx-auto bg-amber-50 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-100 rounded-2xl px-4 py-3 shadow-lg flex items-center justify-between gap-3 text-xs font-bold"
        >
          <span>{sessionGatewayError}</span>
          <button
            type="button"
            onClick={() => setSessionGatewayError(null)}
            className="px-2 py-1 rounded-lg bg-amber-200/70 dark:bg-amber-800/70 text-[11px] shrink-0 cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      )}
      
      {/* Top Header with Unified Switcher and Desktop Navigation */}
      <Header
        activeSection={activeSection}
        onSwitchSection={handleSwitchSection}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        currentUser={currentUser}
        isLoggedIn={isLoggedIn}
        isAuthLoading={isAuthLoading}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
        onOpenAccountMenu={() => setIsAccountMenuOpen(true)}
        onLogout={handleLogout}
        unreadNotifsCount={unreadNotifsCount}
        darkMode={darkMode}
        onToggleDarkMode={() => setDarkMode(!darkMode)}
        notifications={notifications}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onMarkNotificationRead={handleMarkNotificationRead}
        onSelectNotification={(notif) => {
          if (notif.linkTab) {
            handleSelectTab(notif.linkTab);
          }
        }}
        cartBadgeCount={cartBadgeCount}
        unreadMessagesCount={activeSection === 'market' ? unreadMarketSendersCount : unreadSocialSendersCount}
        onOpenCreatePost={() => {
          if (!isLoggedIn) {
            setIsAuthModalOpen(true);
            return;
          }
          setIsCreatePostOpen(true);
        }}
        onOpenSellModal={() => {
          if (!isLoggedIn) {
            setIsAuthModalOpen(true);
            return;
          }
          setIsCreateProductOpen(true);
        }}
      />

      {/* Main View Container: pb-28 on mobile (for bottom bar) and pb-12 on desktop */}
      <main className="w-full max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 sm:pt-6 pb-28 md:pb-12 overflow-x-hidden">
        
        {/* TAB: Social Feed */}
        {activeTab === 'feed' && (
          <SocialFeed
            posts={postsSearch.active ? postsSearch.items : posts}
            currentUser={currentUser}
            isLoading={isPostsLoading}
            onLikePost={(id) => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              handleLikePost(id);
            }}
            onAddComment={(id, text) => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              handleAddComment(id, text);
            }}
            onDeleteComment={handleDeleteComment}
            onOpenCreatePost={() => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              setIsCreatePostOpen(true);
            }}
            onOpenReportModal={(targetType, targetId, targetName) => {
              setReportTarget({ type: targetType, id: targetId, title: targetName });
            }}
            onOpenDirectChat={handleOpenDirectChat}
            hasMore={postsSearch.active ? postsSearch.hasMore : postsHasMore}
            isLoadingMore={postsSearch.active ? postsSearch.isLoadingMore : isLoadingMorePosts}
            onLoadMore={postsSearch.active ? handleLoadMorePostsSearch : handleLoadMorePosts}
            serverTags={serverAvailableTags}
            isSearchActive={postsSearch.active}
            isSearching={postsSearch.isLoading}
            searchError={postsSearch.error}
            searchResetKey={postsSearchResetKey}
            onSearchChange={handleSearchPosts}
            sidebarMyPostsCount={posts.filter(p => p.author?.id === currentUser.id || p.userId === currentUser.id).length}
          />
        )}

        {/* TAB: Marketplace Catalog */}
        {activeTab === 'marketplace' && (
          <Marketplace
            products={productsSearch.active ? productsSearch.items : products}
            currentUser={currentUser}
            isLoading={isProductsLoading}
            onAddToCart={(prod) => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              handleAddToCart(prod);
            }}
            onDirectBuy={(prod) => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              handleDirectBuy(prod);
            }}
            onOpenSellModal={() => {
              if (!isLoggedIn) {
                setIsAuthModalOpen(true);
                return;
              }
              setIsCreateProductOpen(true);
            }}
            onOpenReportModal={(targetType, targetId, targetName) => {
              setReportTarget({ type: targetType, id: targetId, title: targetName });
            }}
            onOpenDirectChat={handleOpenDirectChat}
            onViewProductReviews={(product) => setReviewsTargetProduct(product)}
            hasMore={productsSearch.active ? productsSearch.hasMore : productsHasMore}
            isLoadingMore={productsSearch.active ? productsSearch.isLoadingMore : isLoadingMoreProducts}
            onLoadMore={productsSearch.active ? handleLoadMoreProductsSearch : handleLoadMoreProducts}
            isSearchActive={productsSearch.active}
            isSearching={productsSearch.isLoading}
            searchError={productsSearch.error}
            searchResetKey={productsSearchResetKey}
            onSearchChange={handleSearchProducts}
          />
        )}

        {/* TAB: Messages Hub (Separated per section: Social vs Market) */}
        {activeTab === 'messages' && (
          isLoggedIn ? (
            <MessagesHub
              conversations={convsSearch.active ? convsSearch.items : conversations}
              currentUser={currentUser}
              mode={activeSection}
              isLoading={isConversationsLoading}
              onSendMessage={handleSendMessage}
              onStartNewConversation={handleStartNewConversation}
              initialActiveConvId={(activeSection === 'market' ? selectedMarketConvId : selectedSocialConvId) || undefined}
              onSelectConversation={(convId) => {
                if (activeSection === 'market') {
                  setSelectedMarketConvId(convId);
                } else {
                  setSelectedSocialConvId(convId);
                }
                handleMarkConversationRead(convId);
              }}
              onBackToList={() => {
                if (activeSection === 'market') {
                  setSelectedMarketConvId(null);
                } else {
                  setSelectedSocialConvId(null);
                }
              }}
              onMarkConversationRead={handleMarkConversationRead}
              onMarkAllConversationsRead={handleMarkAllConversationsRead}
              onToggleUnread={handleToggleConversationUnread}
              onDeleteConversation={handleDeleteConversation}
              onNavigateToMarket={() => {
                setActiveSection('market');
                setActiveTab('marketplace');
              }}
              onNavigateToFeed={() => {
                setActiveSection('social');
                setActiveTab('feed');
              }}
              hasMore={convsSearch.active ? convsSearch.hasMore : convsHasMore}
              isLoadingMore={convsSearch.active ? convsSearch.isLoadingMore : isLoadingMoreConvs}
              onLoadMore={convsSearch.active ? handleLoadMoreConversationsSearch : handleLoadMoreConversations}
              isSearchActive={convsSearch.active}
              isSearching={convsSearch.isLoading}
              searchError={convsSearch.error}
              onSearchChange={handleSearchConversations}
              unreadSendersCountOverride={convsSearch.active
                ? (activeSection === 'market' ? unreadMarketSendersCount : unreadSocialSendersCount)
                : undefined}
            />
          ) : (
            <div className="max-w-md mx-auto my-14 p-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center animate-fadeIn">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Lock className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                تسجيل الدخول مطلوب
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
                لا يمكنك الدخول إلى الرسائل والمحادثات بدون تسجيل الدخول أولاً لحماية خصوصية محادثاتك.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition"
                >
                  تسجيل الدخول / إنشاء حساب
                </button>
                <button
                  onClick={() => setActiveTab('feed')}
                  className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition"
                >
                  العودة للرئيسية
                </button>
              </div>
            </div>
          )
        )}

        {/* TAB: Direct Cart View */}
        {activeTab === 'cart' && (
          isLoggedIn ? (
            <CartView
              cartItems={cartItems}
              isLoading={isCartLoading}
              onUpdateQuantity={handleUpdateCartQuantity}
              onRemoveItem={handleRemoveFromCart}
              onProceedToCheckout={handleProceedFromCart}
              onContinueShopping={() => {
                setActiveSection('market');
                setActiveTab('marketplace');
              }}
            />
          ) : (
            <div className="max-w-md mx-auto my-14 p-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center animate-fadeIn">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Lock className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                تسجيل الدخول مطلوب
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
                سلة المشتريات خاصة بحسابك. يرجى تسجيل الدخول للوصول إلى مشترياتك وإتمام الطلب.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition"
                >
                  تسجيل الدخول / إنشاء حساب
                </button>
                <button
                  onClick={() => {
                    setActiveSection('market');
                    setActiveTab('marketplace');
                  }}
                  className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition"
                >
                  العودة للمتجر
                </button>
              </div>
            </div>
          )
        )}

        {/* TAB: Purchases View */}
        {activeTab === 'purchases' && (
          isLoggedIn ? (
            <PurchasesView
              orders={(ordersSearch.active ? ordersSearch.items : orders).filter(o => o && o.buyerId === currentUser.id && !o.buyerDeleted)}
              isLoading={isOrdersLoading}
              onDownloadFile={handleDownloadFile}
              onRateSeller={(order) => setReviewOrderTarget(order)}
              onRequestRefund={(order) => {
                setReportTarget({ type: 'order', id: order.id, title: order.productTitle });
              }}
              onExploreMarket={() => {
                setActiveSection('market');
                setActiveTab('marketplace');
              }}
              onOpenDirectChat={handleOpenDirectChat}
              hasMore={ordersSearch.active ? ordersSearch.hasMore : ordersHasMore}
              isLoadingMore={ordersSearch.active ? ordersSearch.isLoadingMore : isLoadingMoreOrders}
              onLoadMore={ordersSearch.active ? handleLoadMoreOrdersSearch : handleLoadMoreOrders}
              isSearchActive={ordersSearch.active}
              isSearching={ordersSearch.isLoading}
              searchError={ordersSearch.error}
              onSearchChange={handleSearchOrders}
            />
          ) : (
            <div className="max-w-md mx-auto my-14 p-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center animate-fadeIn">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Lock className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                تسجيل الدخول مطلوب
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
                سجل مشترياتك وملفاتك الرقمية مشفرة ومحمية ولا يمكن استعراضها إلا بعد تسجيل الدخول.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition"
                >
                  تسجيل الدخول / إنشاء حساب
                </button>
                <button
                  onClick={() => {
                    setActiveSection('market');
                    setActiveTab('marketplace');
                  }}
                  className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition"
                >
                  العودة للمتجر
                </button>
              </div>
            </div>
          )
        )}

        {/* TAB: Professional Profile View */}
        {activeTab === 'profile' && (
          isLoggedIn ? (
            <ProfileView
              currentUser={currentUser}
              onUpdateProfile={handleUpdateProfile}
              onAuthUserUpdated={handleAuthUserUpdated}
              onLogout={handleLogout}
              onImmediateLogout={performConfirmedLogout}
              onAccountDeleted={handleAccountDeleted}
              posts={posts}
              products={products}
              orders={orders}
              isPostsLoading={isPostsLoading}
              isProductsLoading={isProductsLoading}
              onDeletePost={handleDeletePost}
              onDeleteProduct={handleDeleteProduct}
              onOpenCreatePost={() => setIsCreatePostOpen(true)}
              onOpenCreateProduct={() => setIsCreateProductOpen(true)}
              initialTab={activeSection === 'market' ? 'my-products' : 'my-posts'}
              onNavigateToFeed={() => {
                setActiveSection('social');
                setActiveTab('feed');
              }}
              onNavigateToMarket={() => {
                setActiveSection('market');
                setActiveTab('marketplace');
              }}
            />
          ) : (
            <div className="max-w-md mx-auto my-14 p-8 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-xl text-center animate-fadeIn">
              <div className="w-16 h-16 mx-auto mb-4 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-900 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Lock className="w-8 h-8" />
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white mb-2">
                تسجيل الدخول مطلوب
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed mb-6">
                يرجى تسجيل الدخول لعرض وتعديل ملفك الشخصي وإعدادات حسابك.
              </p>
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={() => setIsAuthModalOpen(true)}
                  className="w-full py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl text-xs shadow-md transition"
                >
                  تسجيل الدخول / إنشاء حساب
                </button>
                <button
                  onClick={() => setActiveTab('feed')}
                  className="w-full py-2.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 font-bold rounded-xl text-xs transition"
                >
                  العودة للرئيسية
                </button>
              </div>
            </div>
          )
        )}

      </main>

      {/* DOCKED BOTTOM NAVIGATION BAR (Separated Social vs Market, dynamic counters) */}
      <BottomNavBar
        activeSection={activeSection}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onSwitchSection={handleSwitchSection}
        cartBadgeCount={cartBadgeCount}
        unreadMessagesCount={unreadSocialSendersCount}
        unreadMarketMessagesCount={unreadMarketSendersCount}
        onOpenCreateModal={() => {
          if (!isLoggedIn) {
            setIsAuthModalOpen(true);
            return;
          }
          if (activeSection === 'social') setIsCreatePostOpen(true);
          else setIsCreateProductOpen(true);
        }}
        isLoggedIn={isLoggedIn}
        isAuthLoading={isAuthLoading}
        currentUser={currentUser}
        onOpenAccountMenu={() => setIsAccountMenuOpen(true)}
        onOpenAuthModal={() => setIsAuthModalOpen(true)}
      />

      {/* ALL MODALS */}
      {/* 1. Create Social Post Modal */}
      <CreatePostModal
        isOpen={isCreatePostOpen}
        onClose={() => setIsCreatePostOpen(false)}
        onSubmit={handleCreatePost}
      />

      {/* 2. Create Market Product Modal */}
      <CreateProductModal
        isOpen={isCreateProductOpen}
        onClose={() => setIsCreateProductOpen(false)}
        onSubmit={handleCreateProduct}
      />

      {/* 3. Multi-Step Checkout Modal */}
      <CheckoutModal
        isOpen={isCheckoutOpen}
        onClose={() => setIsCheckoutOpen(false)}
        items={checkoutItems}
        currentUser={currentUser}
        onCheckoutComplete={handleCheckoutComplete}
        onUpdateProfile={handleUpdateProfile}
      />

      {/* 4. Seller Rating & Review Modal */}
      <ReviewModal
        isOpen={!!reviewOrderTarget}
        onClose={() => setReviewOrderTarget(null)}
        order={reviewOrderTarget ? (orders.find(o => o.id === reviewOrderTarget.id) || ordersSearch.items.find(o => o.id === reviewOrderTarget.id) || reviewOrderTarget) : null}
        onSubmitReview={handleRateSellerSubmit}
      />

      {/* 5. Report Scammer / Escrow Refund Modal */}
      <ReportModal
        isOpen={!!reportTarget}
        onClose={() => setReportTarget(null)}
        targetType={reportTarget?.type || 'product'}
        targetId={reportTarget?.id || ''}
        targetTitle={reportTarget?.title || ''}
        onSubmitReport={handleReportSubmit}
      />

      {/* 6. Product Reviews Modal */}
      <ProductReviewsModal
        isOpen={!!reviewsTargetProduct}
        onClose={() => setReviewsTargetProduct(null)}
        product={reviewsTargetProduct ? (products.find(p => p.id === reviewsTargetProduct.id) || productsSearch.items.find(p => p.id === reviewsTargetProduct.id) || reviewsTargetProduct) : null}
        currentUser={currentUser}
        onDeleteReview={handleDeleteReview}
        onOpenDirectChat={handleOpenDirectChat}
        isLoading={isProductsLoading}
      />

      {/* 7. Authentication Modal (Firebase Login / Register / Google Auth) */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onLoginSuccess={handleLoginSuccess}
        registeredUsernames={allRegisteredUsernames}
        registeredEmails={allRegisteredEmails}
      />

      {/* 8. Account Menu Drawer (Profile, Orders, Logout) */}
      <AccountMenuModal
        isOpen={isAccountMenuOpen}
        onClose={() => setIsAccountMenuOpen(false)}
        currentUser={currentUser}
        onSelectTab={handleSelectTab}
        onLogout={handleLogout}
      />

      {/* 9. Logout Confirmation Modal (3.5) */}
      <LogoutConfirmModal
        isOpen={isLogoutModalOpen}
        userName={currentUser.displayName || currentUser.username || 'الحساب الحالي'}
        isLoading={isLoggingOut}
        onClose={() => {
          if (!isLoggingOut) setIsLogoutModalOpen(false);
        }}
        onConfirm={performConfirmedLogout}
      />

    </div>
  );
}

