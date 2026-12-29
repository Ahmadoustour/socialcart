import React, { useState, useEffect, useMemo, useRef } from 'react';
import { getSafeMediaUrl } from '../utils/urlUtils';
import { 
  Heart, 
  MessageCircle, 
  Share2, 
  ShieldAlert, 
  Image as ImageIcon, 
  Video, 
  Send, 
  BadgeCheck,
  Check,
  Sparkles,
  Play,
  Maximize2,
  Trash2,
  Search,
  X,
  Hash,
  Filter,
  TrendingUp,
  ShieldCheck
} from 'lucide-react';
import { Post, User, MediaItem } from '../types';
import { MediaLightboxModal } from './MediaLightboxModal';
import { formatRelativeTime } from '../utils/dateUtils';
import { isPostLikedByUser } from '../utils/likeUtils';
import { PostCardSkeleton } from './Skeleton';
import { ImageWithSkeleton, VideoWithSkeleton } from './MediaWithSkeleton';

interface SocialFeedProps {
  posts: Post[];
  currentUser: User;
  onLikePost: (postId: string) => void;
  onAddComment: (postId: string, text: string) => void;
  onDeleteComment?: (postId: string, commentId: string) => void | Promise<void>;
  onOpenCreatePost: () => void;
  onOpenReportModal: (targetType: 'post' | 'product', targetId: string, targetName: string) => void;
  onOpenDirectChat: (username: string, displayName: string, avatar: string, productTitle?: string, targetUserId?: string) => void;
  isLoading?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  serverTags?: string[];
  isSearchActive?: boolean;
  isSearching?: boolean;
  searchError?: string | null;
  searchResetKey?: number;
  onSearchChange?: (params: { q: string; tag: string | null }) => void;
  sidebarMyPostsCount?: number;
}

interface PostCardProps {
  post: Post;
  currentUser: User;
  selectedTag: string | null;
  isCopied: boolean;
  activeMediaIdx: number;
  onSetActiveMediaIndex: (postId: string, idx: number) => void;
  onSelectTag: (tag: string | null) => void;
  onLikePost: (postId: string) => void;
  onAddComment: (postId: string, text: string) => void;
  onDeleteComment?: (postId: string, commentId: string) => void | Promise<void>;
  onOpenReportModal: (targetType: 'post' | 'product', targetId: string, targetName: string) => void;
  onOpenDirectChat: (username: string, displayName: string, avatar: string, productTitle?: string, targetUserId?: string) => void;
  onOpenLightbox: (
    mediaList: MediaItem[],
    initialIndex: number,
    title?: string,
    author?: { displayName: string; avatar: string; username?: string }
  ) => void;
  onShare: (post: Post) => void;
}

const PostCard: React.FC<PostCardProps> = React.memo(({
  post,
  currentUser,
  selectedTag,
  isCopied,
  activeMediaIdx,
  onSetActiveMediaIndex,
  onSelectTag,
  onLikePost,
  onAddComment,
  onDeleteComment,
  onOpenReportModal,
  onOpenDirectChat,
  onOpenLightbox,
  onShare
}) => {
  const [commentText, setCommentText] = useState('');
  const [deletingCommentIds, setDeletingCommentIds] = useState<Set<string>>(new Set());
  const lastCommentSubmitRef = useRef<{ text: string; at: number } | null>(null);
  const currentMedia = post.media?.[activeMediaIdx];

  React.useEffect(() => {
    setDeletingCommentIds(new Set());
  }, [post.id, post.comments?.length]);
  const isGuest = !currentUser || !currentUser.id || currentUser.id === 'guest' || !currentUser.email;
  const isLiked = !isGuest && isPostLikedByUser(post, currentUser);
  const displayLikesCount = Array.isArray(post.likedUserIds)
    ? post.likedUserIds.filter(uid => uid && uid !== 'guest').length
    : (typeof post.likesCount === 'number' ? post.likesCount : 0);

  const handleSubmit = () => {
    const trimmed = commentText.trim();
    if (!trimmed) return;
    const now = Date.now();
    if (lastCommentSubmitRef.current && lastCommentSubmitRef.current.text === trimmed && now - lastCommentSubmitRef.current.at < 1000) {
      return;
    }
    lastCommentSubmitRef.current = { text: trimmed, at: now };
    onAddComment(post.id, trimmed);
    if (!isGuest) {
      setCommentText('');
    }
  };

  return (
    <article
      data-post-id={post.id}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden transition hover:shadow-md"
    >
      {/* Header: Author Info */}
      <div className="p-3 sm:p-4 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <ImageWithSkeleton
            src={getSafeMediaUrl(post.author?.avatar, 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80')}
            alt={post.author?.displayName || 'مستخدم'}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl ring-1 ring-slate-200 dark:ring-slate-700 shrink-0"
          />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="font-bold text-xs sm:text-sm text-slate-900 dark:text-white truncate">
                {post.author?.displayName || 'مستخدم'}
              </span>
              {post.author?.isVerified && (
                <span title="ناشر موثوق" className="inline-flex">
                  <BadgeCheck className="w-4 h-4 text-emerald-500" />
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
              <span
                onClick={() => onOpenDirectChat(
                  post.author?.username || 'user',
                  post.author?.displayName || 'مستخدم',
                  post.author?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
                  undefined,
                  post.author?.id || post.userId
                )}
                className="hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer font-medium"
              >
                @{post.author?.username || 'user'}
              </span>
              <span>•</span>
              <span>{formatRelativeTime(post.createdAt, post.id)}</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={() => onOpenDirectChat(
              post.author?.username || 'user',
              post.author?.displayName || 'مستخدم',
              post.author?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
              undefined,
              post.author?.id || post.userId
            )}
            className="text-xs text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 font-bold px-2.5 py-1 rounded-lg transition"
          >
            مراسلة
          </button>

          <button
            onClick={() => onOpenReportModal('post', post.id, post.title)}
            className="text-slate-400 hover:text-rose-600 p-1.5 rounded-lg transition"
            title="إبلاغ عن محتوى أو شبهة احتيال"
          >
            <ShieldAlert className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Post Content */}
      <div className="px-4 pb-3 space-y-2">
        <h3 className="text-base font-bold text-slate-900 dark:text-white">
          {post.title}
        </h3>
        <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-line">
          {post.description}
        </p>

        {/* Tags */}
        {post.tags && post.tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5 pt-1">
            {post.tags.map((tag, tIdx) => {
              const cleanTag = tag.trim().replace(/^#/, '');
              const isSelected = selectedTag?.toLowerCase() === cleanTag.toLowerCase();
              return (
                <button
                  key={tIdx}
                  type="button"
                  onClick={() => onSelectTag(isSelected ? null : cleanTag)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded-md transition cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 dark:bg-slate-800 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60'
                  }`}
                  title={`تصفية المنشورات حسب الوسم #${cleanTag}`}
                >
                  #{cleanTag}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Media Carousel / Viewer (Images and Videos) */}
      {post.media && post.media.length > 0 && (
        <div className="relative bg-slate-950 dark:bg-black overflow-hidden select-none">
          {currentMedia?.type !== 'video' && currentMedia?.url && (
            <div
              className="absolute inset-0 bg-cover bg-center filter blur-2xl opacity-25 scale-110 pointer-events-none"
              style={{ backgroundImage: `url(${getSafeMediaUrl(currentMedia.url)})` }}
            />
          )}

          {currentMedia?.type === 'video' ? (
            <div className="relative w-full flex items-center justify-center min-h-[260px] max-h-[520px] bg-black/90">
              <VideoWithSkeleton
                src={getSafeMediaUrl(currentMedia.url)}
                controls
                playsInline
                preload="metadata"
                className="w-full max-h-[520px]"
                loadingClassName="min-h-[260px]"
                mediaClassName="h-auto max-h-[520px] object-contain mx-auto"
                skeletonClassName="bg-slate-800/80"
                poster="https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=800&auto=format&fit=crop&q=80"
              />
              <button
                onClick={() => onOpenLightbox(post.media, activeMediaIdx, post.title, post.author)}
                className="absolute top-3 left-3 bg-black/70 hover:bg-black/90 text-white p-2 rounded-xl backdrop-blur-md border border-white/20 transition hover:scale-105 z-10 cursor-pointer shadow-lg"
                title="عرض الفيديو بشاشة كاملة ومفردة"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div
              onClick={() => onOpenLightbox(post.media, activeMediaIdx, post.title, post.author)}
              className="relative w-full flex items-center justify-center min-h-[260px] max-h-[520px] cursor-pointer group/media overflow-hidden"
              title="انقر لرؤية الصورة لوحدها بالحجم الكامل"
            >
              <ImageWithSkeleton
                src={getSafeMediaUrl(currentMedia?.url)}
                alt={post.title || 'صورة المنشور'}
                className="relative z-10 w-full max-h-[520px]"
                loadingClassName="min-h-[260px]"
                mediaClassName="h-auto max-h-[520px] object-contain mx-auto transition-transform duration-300 group-hover/media:scale-[1.015]"
                skeletonClassName="bg-slate-800/80"
              />

              <div className="absolute inset-0 z-20 bg-black/30 opacity-0 group-hover/media:opacity-100 transition-opacity duration-200 flex items-center justify-center pointer-events-none">
                <div className="bg-slate-900/90 backdrop-blur-md text-white text-xs font-bold px-4 py-2 rounded-full flex items-center gap-2 shadow-2xl border border-white/20">
                  <Maximize2 className="w-4 h-4 text-indigo-400" />
                  <span>انقر لرؤية الصورة بالحجم الكامل</span>
                </div>
              </div>

              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenLightbox(post.media, activeMediaIdx, post.title, post.author);
                }}
                className="absolute top-3 left-3 z-30 bg-black/60 hover:bg-black/90 text-white p-2 rounded-xl backdrop-blur-md border border-white/20 transition hover:scale-105 cursor-pointer shadow-lg"
                title="تكبير وعرض بالحجم الكامل"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          )}

          {post.media.length > 1 && (
            <div className="absolute bottom-2 left-3 text-[11px] bg-slate-900/80 backdrop-blur-sm text-white px-2.5 py-1 rounded-full font-bold pointer-events-none z-20 shadow-md">
              <span>{activeMediaIdx + 1} / {post.media.length}</span>
            </div>
          )}

          {post.media.length > 1 && (
            <div className="p-2 bg-slate-950/90 flex items-center justify-center gap-2 overflow-x-auto border-t border-white/10 z-20">
              {post.media.map((med, mIdx) => (
                <button
                  key={med.id || mIdx}
                  onClick={() => onSetActiveMediaIndex(post.id, mIdx)}
                  className={`relative w-12 h-12 rounded-lg overflow-hidden border-2 transition shrink-0 cursor-pointer ${
                    activeMediaIdx === mIdx ? 'border-indigo-500 scale-105 ring-2 ring-indigo-500/50' : 'border-transparent opacity-60 hover:opacity-100'
                  }`}
                >
                  {med.type === 'video' ? (
                    <div className="w-full h-full bg-slate-800 flex items-center justify-center text-white">
                      <Play className="w-4 h-4 fill-white" />
                    </div>
                  ) : (
                    <ImageWithSkeleton src={getSafeMediaUrl(med.url)} alt="" className="w-full h-full" />
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Action Stats Bar */}
      <div className="px-4 py-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
        <span className="font-semibold flex items-center gap-1.5">
          <span className={`inline-block transition-transform duration-150 ${isLiked ? 'scale-110' : ''}`}>❤️</span>
          <span data-testid={`likes-count-${post.id}`}>{displayLikesCount} إعجاب</span>
        </span>
        <div className="flex items-center gap-3">
          <span data-testid={`comments-count-${post.id}`}>💬 {(post.comments || []).length} تعليق</span>
          <span>🔗 {post.sharesCount || 0} مشاركة</span>
        </div>
      </div>

      {/* Buttons Bar */}
      <div className="px-2 sm:px-4 py-2 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-1 sm:gap-2">
        <button
          type="button"
          onClick={() => onLikePost(post.id)}
          data-testid={`like-btn-${post.id}`}
          className={`py-2 rounded-xl text-[11px] sm:text-xs font-bold flex items-center justify-center gap-1 sm:gap-1.5 transition cursor-pointer select-none active:scale-95 ${
            isLiked
              ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400'
              : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Heart className={`w-3.5 h-3.5 sm:w-4 sm:h-4 transition-transform duration-150 ${isLiked ? 'fill-rose-500 text-rose-500 scale-110' : ''}`} />
          <span>{isLiked ? 'معجب' : 'أعجبني'}</span>
        </button>

        <button
          onClick={() => {
            const el = document.getElementById(`comment-input-${post.id}`);
            el?.focus();
          }}
          className="py-2 rounded-xl text-[11px] sm:text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1 sm:gap-1.5 transition"
        >
          <MessageCircle className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          <span>تعليق</span>
        </button>

        <button
          onClick={() => onShare(post)}
          className="py-2 rounded-xl text-[11px] sm:text-xs font-bold hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center gap-1 sm:gap-1.5 transition"
        >
          {isCopied ? (
            <>
              <Check className="w-4 h-4 text-emerald-500" />
              <span className="text-emerald-600 dark:text-emerald-400">تم النسخ!</span>
            </>
          ) : (
            <>
              <Share2 className="w-4 h-4" />
              <span>مشاركة</span>
            </>
          )}
        </button>
      </div>

      {/* Comments Section */}
      <div className="bg-slate-50 dark:bg-slate-800/40 p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
        <div className="flex items-center gap-2">
          <ImageWithSkeleton
            src={getSafeMediaUrl(currentUser.avatar)}
            alt={currentUser.displayName}
            className="w-8 h-8 rounded-lg ring-1 ring-slate-200 dark:ring-slate-700 shrink-0"
          />
          <input
            id={`comment-input-${post.id}`}
            type="text"
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSubmit();
            }}
            placeholder="اكتب تعليقاً محترماً باسمك..."
            className="flex-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500 dark:text-white"
          />
          <button
            type="button"
            onClick={handleSubmit}
            className="bg-indigo-600 hover:bg-indigo-700 text-white p-2 rounded-xl transition"
            title="إرسال التعليق"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="space-y-2">
          {post.comments && post.comments.length > 0 ? (
            post.comments.map(comment => {
              const canDelete = Boolean(
                currentUser &&
                currentUser.id !== 'guest' &&
                comment.userId &&
                comment.userId === currentUser.id
              );

              return (
                <div
                  key={comment.id}
                  className="bg-white dark:bg-slate-900 p-2.5 rounded-xl border border-slate-200/80 dark:border-slate-800 flex items-start gap-2.5 group"
                >
                  <ImageWithSkeleton
                    src={getSafeMediaUrl(comment.userAvatar)}
                    alt={comment.username}
                    onClick={() => onOpenDirectChat(comment.username, comment.username, comment.userAvatar, undefined, comment.userId)}
                    className="w-7 h-7 rounded-lg ring-1 ring-slate-200 dark:ring-slate-700 mt-0.5 cursor-pointer hover:opacity-80 transition shrink-0"
                    title={`مراسلة @${comment.username}`}
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between">
                      <span
                        onClick={() => onOpenDirectChat(comment.username, comment.username, comment.userAvatar, undefined, comment.userId)}
                        className="font-bold text-[11px] text-slate-800 dark:text-slate-200 cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 transition"
                      >
                        @{comment.username}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="text-[10px] text-slate-400">{formatRelativeTime(comment.createdAt, comment.id)}</span>
                        {canDelete && onDeleteComment && (
                          <button
                            type="button"
                            disabled={deletingCommentIds.has(comment.id)}
                            onClick={() => {
                              if (deletingCommentIds.has(comment.id)) return;
                              setDeletingCommentIds(prev => {
                                const next = new Set(prev);
                                next.add(comment.id);
                                return next;
                              });
                              Promise.resolve(onDeleteComment(post.id, comment.id)).finally(() => {
                                setDeletingCommentIds(prev => {
                                  if (!prev.has(comment.id)) return prev;
                                  const next = new Set(prev);
                                  next.delete(comment.id);
                                  return next;
                                });
                              });
                            }}
                            className="text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 p-1 rounded-md transition disabled:opacity-40 disabled:pointer-events-none"
                            title="حذف هذا التعليق"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 whitespace-pre-wrap break-words">
                      {comment.text}
                    </p>
                  </div>
                </div>
              );
            })
          ) : (
            <p className="text-center text-[11px] text-slate-400 py-1">
              كن أول من يترك تعليقاً على هذا المنشور!
            </p>
          )}
        </div>
      </div>
    </article>
  );
});

export const SocialFeed: React.FC<SocialFeedProps> = ({
  posts,
  currentUser,
  onLikePost,
  onAddComment,
  onDeleteComment,
  onOpenCreatePost,
  onOpenReportModal,
  onOpenDirectChat,
  isLoading = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  serverTags,
  isSearchActive = false,
  isSearching = false,
  searchError = null,
  searchResetKey = 0,
  onSearchChange,
  sidebarMyPostsCount
}) => {
  const [copiedPostId, setCopiedPostId] = useState<string | null>(null);
  const [activeMediaIndex, setActiveMediaIndex] = useState<Record<string, number>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const defaultSearchKey = JSON.stringify({ q: '', tag: null });
  const lastEmittedKeyRef = useRef(defaultSearchKey);
  const prevResetKeyRef = useRef(searchResetKey);
  const onSearchChangeRef = useRef(onSearchChange);
  useEffect(() => { onSearchChangeRef.current = onSearchChange; }, [onSearchChange]);

  useEffect(() => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    if (searchQuery.trim() === '') {
      setDebouncedSearchQuery('');
      return;
    }
    debounceTimerRef.current = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 250);
    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [searchQuery]);

  useEffect(() => {
    if (searchResetKey !== prevResetKeyRef.current) {
      prevResetKeyRef.current = searchResetKey;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      lastEmittedKeyRef.current = defaultSearchKey;
      setSearchQuery('');
      setDebouncedSearchQuery('');
      setSelectedTag(null);
    }
  }, [searchResetKey, defaultSearchKey]);

  useEffect(() => {
    if (!onSearchChangeRef.current) return;
    const cleanQ = searchQuery.trim() === '' ? '' : debouncedSearchQuery.trim();
    const nextKey = JSON.stringify({ q: cleanQ, tag: selectedTag });
    if (nextKey === lastEmittedKeyRef.current) return;
    lastEmittedKeyRef.current = nextKey;
    onSearchChangeRef.current({ q: cleanQ, tag: selectedTag });
  }, [debouncedSearchQuery, selectedTag, searchQuery]);

  const handleClearSearch = () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setSearchQuery('');
    setDebouncedSearchQuery('');
    setSelectedTag(null);
    if (onSearchChangeRef.current && lastEmittedKeyRef.current !== defaultSearchKey) {
      lastEmittedKeyRef.current = defaultSearchKey;
      onSearchChangeRef.current({ q: '', tag: null });
    }
  };

  const callbacksRef = React.useRef({
    onLikePost,
    onAddComment,
    onDeleteComment,
    onOpenReportModal,
    onOpenDirectChat
  });
  callbacksRef.current = {
    onLikePost,
    onAddComment,
    onDeleteComment,
    onOpenReportModal,
    onOpenDirectChat
  };

  const stableLikePost = React.useCallback((postId: string) => callbacksRef.current.onLikePost(postId), []);
  const stableAddComment = React.useCallback((postId: string, text: string) => callbacksRef.current.onAddComment(postId, text), []);
  const stableDeleteComment = React.useCallback((postId: string, commentId: string) => {
    return callbacksRef.current.onDeleteComment?.(postId, commentId);
  }, []);
  const stableOpenReportModal = React.useCallback(
    (targetType: 'post' | 'product', targetId: string, targetName: string) =>
      callbacksRef.current.onOpenReportModal(targetType, targetId, targetName),
    []
  );
  const stableOpenDirectChat = React.useCallback(
    (username: string, displayName: string, avatar: string, productTitle?: string, targetUserId?: string) =>
      callbacksRef.current.onOpenDirectChat(username, displayName, avatar, productTitle, targetUserId),
    []
  );
  
  // Auto-refresh relative times ('منذ ساعة', 'منذ 6 ساعات', etc.) every 30 seconds
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTimeTick(t => t + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Extract all unique tags across all posts
  const availableTags = useMemo(() => {
    const tagCountMap: Record<string, number> = {};
    posts.forEach(p => {
      if (Array.isArray(p.tags)) {
        p.tags.forEach(t => {
          const clean = t.trim().replace(/^#/, '');
          if (clean) {
            tagCountMap[clean] = (tagCountMap[clean] || 0) + 1;
          }
        });
      }
    });
    if (Array.isArray(serverTags) && serverTags.length > 0) {
      const merged = new Set<string>(serverTags);
      Object.keys(tagCountMap).forEach(t => merged.add(t));
      return Array.from(merged);
    }
    return Object.entries(tagCountMap)
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
  }, [posts, serverTags]);

  // Filter posts based on search query (title, description, author name/username, tags) and selected tag
  // When server search is active, render server results directly to avoid hiding valid server hits
  const filteredPosts = useMemo(() => {
    if (isSearchActive && onSearchChange) return posts;
    return posts.filter(post => {
      // 1. Tag filter
      if (selectedTag) {
        const hasTag = post.tags?.some(t => t.trim().replace(/^#/, '').toLowerCase() === selectedTag.toLowerCase());
        if (!hasTag) return false;
      }

      // 2. Search query filter
      if (!debouncedSearchQuery.trim()) return true;

      const q = debouncedSearchQuery.toLowerCase().trim();
      const matchTitle = post.title?.toLowerCase().includes(q);
      const matchDesc = post.description?.toLowerCase().includes(q);
      const matchAuthor = post.author?.displayName?.toLowerCase().includes(q) ||
                          post.author?.username?.toLowerCase().includes(q);
      const matchTags = post.tags?.some(t => t.toLowerCase().includes(q.replace(/^#/, '')));

      return Boolean(matchTitle || matchDesc || matchAuthor || matchTags);
    });
  }, [posts, debouncedSearchQuery, selectedTag, isSearchActive, onSearchChange]);

  // Lightbox Modal state for full screen image/video viewing
  const [lightboxState, setLightboxState] = useState<{
    isOpen: boolean;
    mediaList: MediaItem[];
    initialIndex: number;
    title?: string;
    author?: { displayName: string; avatar: string; username?: string };
  }>({
    isOpen: false,
    mediaList: [],
    initialIndex: 0
  });

  const handleOpenLightbox = React.useCallback((
    mediaList: MediaItem[], 
    initialIndex: number, 
    title?: string, 
    author?: { displayName: string; avatar: string; username?: string }
  ) => {
    setLightboxState({
      isOpen: true,
      mediaList,
      initialIndex,
      title,
      author
    });
  }, []);

  const handleSetActiveMediaIndex = React.useCallback((postId: string, idx: number) => {
    setActiveMediaIndex(prev => ({ ...prev, [postId]: idx }));
  }, []);

  const handleShare = React.useCallback((post: Post) => {
    const shareUrl = `${window.location.origin}/?post=${post.id}`;
    navigator.clipboard.writeText(shareUrl);
    setCopiedPostId(post.id);
    setTimeout(() => setCopiedPostId(null), 2500);
  }, []);

  return (
    <div className="w-full max-w-7xl mx-auto pb-12 animate-fadeIn overflow-x-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        
        {/* Main Feed Column (Full width on mobile/tablet, 8-cols on desktop) */}
        <div className="w-full lg:col-span-8 space-y-4 sm:space-y-6">
          {/* Quick Share Box */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm">
        <div className="flex items-center gap-2.5 sm:gap-3">
          <ImageWithSkeleton
            src={getSafeMediaUrl(currentUser.avatar)}
            alt={currentUser.displayName}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl ring-1 ring-slate-200 dark:ring-slate-700 shrink-0"
          />
          <button
            onClick={onOpenCreatePost}
            className="flex-1 text-right bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 dark:text-slate-500 px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl text-xs font-medium border border-slate-200/70 dark:border-slate-700/70 transition truncate min-w-0"
          >
            ماذا يدور في ذهنك اليوم يا {currentUser.displayName.split(' ')[0]}؟ شارك منشوراً، صوراً أو فيديو...
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={onOpenCreatePost}
              className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 font-bold transition text-[11px] sm:text-xs"
            >
              <ImageIcon className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>صور وفيديو</span>
            </button>
            <button
              onClick={onOpenCreatePost}
              className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 font-bold transition text-[11px] sm:text-xs"
            >
              <Video className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span>فيديو توضيحي</span>
            </button>
          </div>
          <button
            onClick={onOpenCreatePost}
            className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3.5 sm:px-4 py-1.5 rounded-xl text-xs shadow-sm transition shrink-0"
          >
            نشر الآن
          </button>
        </div>
      </div>

      {/* Search & Tag Filter Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm space-y-2.5 sm:space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            data-testid="social-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="ابحث في المنشورات، الكلمات المفتاحية، الوسوم #، أو أسماء الناشرين..."
            className="w-full bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 rounded-xl pr-10 pl-10 py-2 sm:py-2.5 text-xs text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 transition"
          />
          {searchQuery && (
            <button
              type="button"
              data-testid="social-search-clear"
              onClick={() => {
                if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
                setSearchQuery('');
                setDebouncedSearchQuery('');
                const nextKey = JSON.stringify({ q: '', tag: selectedTag });
                if (onSearchChangeRef.current && lastEmittedKeyRef.current !== nextKey) {
                  lastEmittedKeyRef.current = nextKey;
                  onSearchChangeRef.current({ q: '', tag: selectedTag });
                }
              }}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-full transition"
              title="مسح البحث"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Quick Hashtags / Tags Bar */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs -mx-1 px-1 scrollbar-none">
          <div className="flex items-center gap-1 text-slate-400 dark:text-slate-500 shrink-0 text-[11px] font-medium pl-1">
            <Filter className="w-3 h-3" />
            <span>الوسوم:</span>
          </div>

          <button
            onClick={() => setSelectedTag(null)}
            className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
              selectedTag === null
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            الكل
          </button>

          {availableTags.map(tag => {
            const isSelected = selectedTag?.toLowerCase() === tag.toLowerCase();
            return (
              <button
                key={tag}
                onClick={() => setSelectedTag(isSelected ? null : tag)}
                className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  isSelected
                    ? 'bg-indigo-600 text-white shadow-xs font-bold'
                    : 'bg-slate-100 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                <Hash className="w-3 h-3 opacity-70" />
                <span>{tag}</span>
              </button>
            );
          })}

          {(searchQuery || selectedTag) && (
            <button
              type="button"
              data-testid="social-search-reset"
              onClick={handleClearSearch}
              className="shrink-0 text-[11px] text-rose-500 hover:underline mr-auto font-medium px-2 py-1"
            >
              إعادة ضبط الفلترة
            </button>
          )}
        </div>
      </div>

      {/* Posts List */}
      <div className="space-y-6">
        {(isSearching || (isLoading && posts.length === 0)) ? (
          <div data-testid="social-search-loading" aria-busy="true" className="space-y-6">
            <PostCardSkeleton />
            <PostCardSkeleton />
            <PostCardSkeleton />
          </div>
        ) : searchError && isSearchActive && filteredPosts.length === 0 ? (
          <div data-testid="social-search-error" className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-2xl p-8 text-center space-y-3 shadow-sm">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h3 className="text-sm font-bold text-rose-800 dark:text-rose-200">{searchError}</h3>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => onSearchChange?.({ q: searchQuery.trim(), tag: selectedTag })}
                className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
              >
                إعادة المحاولة
              </button>
              <button
                type="button"
                onClick={handleClearSearch}
                className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
              >
                العودة لكل المنشورات
              </button>
            </div>
          </div>
        ) : filteredPosts.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center space-y-4 shadow-sm">
            <div className="w-16 h-16 mx-auto rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              {searchQuery || selectedTag ? <Search className="w-8 h-8" /> : <Sparkles className="w-8 h-8" />}
            </div>
            <div className="space-y-1.5 max-w-md mx-auto">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {searchQuery || selectedTag ? 'لا توجد نتائج مطابقة لبحثك' : 'لا توجد منشورات حتى الآن'}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {searchQuery || selectedTag
                  ? `لم نتمكن من العثور على أي منشور يطابق "${searchQuery || selectedTag}". جرب البحث بكلمات أخرى أو اختر وسماً مختلفاً.`
                  : 'مجتمع سوشيال كارت جاهز لنشر أول محتوى حقيقي. كن أول من يشارك أفكاره، أعماله أو نصائحه!'}
              </p>
            </div>
            {searchQuery || selectedTag ? (
              <button
                onClick={handleClearSearch}
                className="inline-flex items-center gap-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold px-4 py-2 rounded-xl text-xs transition cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>إلغاء البحث وعرض كل المنشورات</span>
              </button>
            ) : (
              <button
                onClick={onOpenCreatePost}
                className="inline-flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-5 py-2.5 rounded-xl text-xs shadow-md shadow-indigo-600/20 transition cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                <span>نشر أول منشور الآن</span>
              </button>
            )}
          </div>
        ) : (
          filteredPosts.map(post => (
            <PostCard
              key={post.id}
              post={post}
              currentUser={currentUser}
              selectedTag={selectedTag}
              isCopied={copiedPostId === post.id}
              activeMediaIdx={activeMediaIndex[post.id] || 0}
              onSetActiveMediaIndex={handleSetActiveMediaIndex}
              onSelectTag={setSelectedTag}
              onLikePost={stableLikePost}
              onAddComment={stableAddComment}
              onDeleteComment={onDeleteComment ? stableDeleteComment : undefined}
              onOpenReportModal={stableOpenReportModal}
              onOpenDirectChat={stableOpenDirectChat}
              onOpenLightbox={handleOpenLightbox}
              onShare={handleShare}
            />
          ))
        )}
        {searchError && isSearchActive && filteredPosts.length > 0 && (
          <div data-testid="social-search-inline-error" className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
            <span className="font-bold text-rose-700 dark:text-rose-300">{searchError}</span>
            {onLoadMore && hasMore && (
              <button
                type="button"
                onClick={onLoadMore}
                className="shrink-0 bg-rose-600 hover:bg-rose-700 text-white font-bold px-3 py-1 rounded-lg transition cursor-pointer"
              >
                إعادة المحاولة
              </button>
            )}
          </div>
        )}
        {hasMore && onLoadMore && (
          <div className="flex justify-center pt-2">
            <button
              type="button"
              data-testid="load-more-posts"
              onClick={onLoadMore}
              disabled={isLoadingMore}
              className="px-6 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-xs transition disabled:opacity-60"
            >
              {isLoadingMore ? 'جاري تحميل المزيد...' : 'عرض المزيد من المنشورات'}
            </button>
          </div>
        )}
          </div>
        </div>

        {/* Desktop Sidebar (Only visible on lg: and above screens) */}
        <aside className="hidden lg:flex lg:col-span-4 flex-col gap-5 sticky top-20">
          {/* User Mini Profile Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <div className="flex items-center gap-3.5 mb-4">
              <ImageWithSkeleton
                src={getSafeMediaUrl(currentUser.avatar)}
                alt={currentUser.displayName}
                className="w-14 h-14 rounded-2xl ring-2 ring-indigo-500/20 shadow-xs shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <h3 className="font-extrabold text-sm text-slate-900 dark:text-white truncate">
                    {currentUser.displayName}
                  </h3>
                  {currentUser.isVerifiedSeller && (
                    <BadgeCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                  )}
                </div>
                <p className="text-xs text-slate-400 truncate">@{currentUser.username}</p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 py-3 border-y border-slate-100 dark:border-slate-800 text-center mb-4">
              <div>
                <span className="block text-xs font-black text-slate-900 dark:text-white">
                  {currentUser.trustScore ?? 98}%
                </span>
                <span className="text-[10px] text-slate-400">معدل الثقة</span>
              </div>
              <div>
                <span className="block text-xs font-black text-slate-900 dark:text-white">
                  {typeof sidebarMyPostsCount === 'number'
                    ? sidebarMyPostsCount
                    : posts.filter(p => p.author?.id === currentUser.id || p.userId === currentUser.id).length}
                </span>
                <span className="text-[10px] text-slate-400">المنشورات</span>
              </div>
              <div>
                <span className="block text-xs font-black text-slate-900 dark:text-white">
                  {currentUser.isVerifiedSeller ? 'بائع موثق' : 'عضو نشط'}
                </span>
                <span className="text-[10px] text-slate-400">الحالة</span>
              </div>
            </div>

            <button
              onClick={onOpenCreatePost}
              className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs shadow-indigo-600/20 transition flex items-center justify-center gap-2 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>مشاركة منشور في المجتمع</span>
            </button>
          </div>

          {/* Trending Topics & Hashtags Widget */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-xs">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <h4 className="font-extrabold text-xs text-slate-900 dark:text-white">الوسوم الرائجة</h4>
              </div>
              {selectedTag && (
                <button
                  onClick={() => setSelectedTag(null)}
                  className="text-[11px] text-indigo-600 hover:underline font-bold cursor-pointer"
                >
                  إلغاء التحديد
                </button>
              )}
            </div>
            <div className="space-y-1.5">
              {availableTags.slice(0, 6).map(tag => {
                const isSelected = selectedTag?.toLowerCase() === tag.toLowerCase();
                return (
                  <button
                    key={tag}
                    onClick={() => setSelectedTag(isSelected ? null : tag)}
                    className={`w-full flex items-center justify-between p-2 rounded-xl text-xs transition text-right cursor-pointer ${
                      isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 font-bold'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <span className="flex items-center gap-1.5">
                      <Hash className="w-3.5 h-3.5 text-indigo-500" />
                      <span>{tag}</span>
                    </span>
                    <span className="text-[10px] text-slate-400">تصفية</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Escrow Guarantee Highlight Widget */}
          <div className="bg-gradient-to-br from-slate-900 to-indigo-950 text-white rounded-2xl p-5 shadow-sm border border-slate-800">
            <div className="flex items-center gap-2 mb-2 text-emerald-400">
              <ShieldCheck className="w-5 h-5" />
              <span className="font-extrabold text-xs">ضمان المعاملات المالية Escrow</span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed mb-3">
              كل معاملة شراء لمنتج رقمي محمية تلقائياً. أموالك محفوظة في محفظة الضمان لمدة 14 يوماً مع إمكانية استرجاع الأموال فوراً إذا لم يطابق الملف الوصف.
            </p>
            <div className="flex items-center justify-between text-[11px] text-slate-400 pt-2 border-t border-slate-800">
              <span>أمان بنكي 100%</span>
              <span className="text-emerald-400 font-bold">معتمد</span>
            </div>
          </div>
        </aside>

      </div>

      {/* Fullscreen Media Lightbox Viewer Modal */}
      <MediaLightboxModal
        isOpen={lightboxState.isOpen}
        onClose={() => setLightboxState(prev => ({ ...prev, isOpen: false }))}
        mediaList={lightboxState.mediaList}
        initialIndex={lightboxState.initialIndex}
        title={lightboxState.title}
        author={lightboxState.author}
      />

    </div>
  );
};
