import React, { useState, useMemo, useEffect } from 'react';
import { getSafeMediaUrl, getSafeVideoPreviewUrl } from '../utils/urlUtils';
import { generateEntityId } from '../utils/idUtils';
import { 
  Search, 
  Star, 
  ShoppingCart, 
  Zap, 
  ShieldCheck, 
  ShieldAlert, 
  BadgeCheck, 
  MessageSquare, 
  Sparkles, 
  SlidersHorizontal,
  Play,
  Maximize2,
  Store,
  Package,
  X
} from 'lucide-react';
import { Product, User, MediaItem } from '../types';
import { MediaLightboxModal } from './MediaLightboxModal';
import { formatRelativeTime } from '../utils/dateUtils';
import { ProductCardSkeleton } from './Skeleton';
import { ImageWithSkeleton, VideoWithSkeleton } from './MediaWithSkeleton';

interface MarketplaceProps {
  products: Product[];
  currentUser: User;
  onAddToCart: (product: Product) => void;
  onDirectBuy: (product: Product) => void;
  onOpenSellModal: () => void;
  onOpenReportModal: (targetType: 'post' | 'product', targetId: string, targetName: string) => void;
  onOpenDirectChat: (username: string, displayName: string, avatar: string, productTitle?: string, targetUserId?: string) => void;
  onViewProductReviews: (product: Product) => void;
  isLoading?: boolean;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  isSearchActive?: boolean;
  isSearching?: boolean;
  searchError?: string | null;
  searchResetKey?: number;
  onSearchChange?: (params: {
    q: string;
    category: string;
    sortBy: 'rating' | 'sales' | 'price-asc' | 'price-desc';
  }) => void;
}

export const Marketplace: React.FC<MarketplaceProps> = ({
  products,
  currentUser,
  onAddToCart,
  onDirectBuy,
  onOpenSellModal,
  onOpenReportModal,
  onOpenDirectChat,
  onViewProductReviews,
  isLoading = false,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  isSearchActive = false,
  isSearching = false,
  searchError = null,
  searchResetKey = 0,
  onSearchChange
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const debounceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const [selectedCategory, setSelectedCategory] = useState('الكل');
  const [sortBy, setSortBy] = useState<'rating' | 'price-asc' | 'price-desc' | 'sales'>('rating');
  const defaultSearchKey = JSON.stringify({ q: '', category: 'الكل', sortBy: 'rating' });
  const lastEmittedKeyRef = React.useRef(defaultSearchKey);
  const prevResetKeyRef = React.useRef(searchResetKey);
  const onSearchChangeRef = React.useRef(onSearchChange);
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
      setSelectedCategory('الكل');
      setSortBy('rating');
    }
  }, [searchResetKey, defaultSearchKey]);

  useEffect(() => {
    if (!onSearchChangeRef.current) return;
    const cleanQ = searchQuery.trim() === '' ? '' : debouncedSearchQuery.trim();
    const nextKey = JSON.stringify({ q: cleanQ, category: selectedCategory, sortBy });
    if (nextKey === lastEmittedKeyRef.current) return;
    lastEmittedKeyRef.current = nextKey;
    onSearchChangeRef.current({ q: cleanQ, category: selectedCategory, sortBy });
  }, [debouncedSearchQuery, selectedCategory, sortBy, searchQuery]);

  const handleClearFilters = () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    setSearchQuery('');
    setDebouncedSearchQuery('');
    setSelectedCategory('الكل');
    setSortBy('rating');
    if (onSearchChangeRef.current && lastEmittedKeyRef.current !== defaultSearchKey) {
      lastEmittedKeyRef.current = defaultSearchKey;
      onSearchChangeRef.current({ q: '', category: 'الكل', sortBy: 'rating' });
    }
  };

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

  const CATEGORIES = ['الكل', 'تصاميم وجرافيك', 'برمجة وتطوير', 'كتب وأدلة رقمية', 'قوالب وأدوات'];

  // Auto-refresh relative times periodically
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => {
      setTimeTick(t => t + 1);
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const isVideoUrl = (url?: string) => {
    if (!url) return false;
    return /\.(mp4|webm|ogg|mov)(\?.*)?$/i.test(url) || url.includes('assets.mixkit.co') || url.includes('/video/');
  };

  const filteredProducts = useMemo(() => {
    if (isSearchActive && onSearchChange) return products;
    return products.filter(p => {
      if (!p) return false;
      const matchCat = selectedCategory === 'الكل' || p.category === selectedCategory;
      const title = p.title || '';
      const desc = p.description || '';
      const sellerName = p.seller?.displayName || '';
      const q = debouncedSearchQuery.toLowerCase();
      const matchSearch = title.toLowerCase().includes(q) ||
                          desc.toLowerCase().includes(q) ||
                          sellerName.toLowerCase().includes(q);
      return matchCat && matchSearch;
    }).sort((a, b) => {
      let diff = 0;
      if (sortBy === 'rating') diff = (b.seller?.rating ?? b.rating ?? 0) - (a.seller?.rating ?? a.rating ?? 0);
      else if (sortBy === 'sales') diff = (b.salesCount || 0) - (a.salesCount || 0);
      else if (sortBy === 'price-asc') diff = (a.price || 0) - (b.price || 0);
      else if (sortBy === 'price-desc') diff = (b.price || 0) - (a.price || 0);
      if (diff !== 0) return diff;
      const idCmp = String(a.id || '').localeCompare(String(b.id || ''));
      return sortBy === 'price-asc' ? idCmp : -idCmp;
    });
  }, [products, debouncedSearchQuery, selectedCategory, sortBy, isSearchActive, onSearchChange]);

  return (
    <div className="w-full max-w-7xl mx-auto space-y-4 sm:space-y-6 pb-14 animate-fadeIn overflow-x-hidden">
      
      {/* Marketplace Banner / Escrow Guarantee Hero */}
      <div className="bg-gradient-to-r from-emerald-700 via-teal-700 to-indigo-800 rounded-2xl sm:rounded-3xl p-4 sm:p-8 text-white shadow-lg relative overflow-hidden">
        <div className="relative z-10 max-w-2xl space-y-2.5 sm:space-y-3">
          <div className="inline-flex items-center gap-1.5 sm:gap-2 bg-emerald-400/20 backdrop-blur-md px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold text-emerald-200 border border-emerald-300/30">
            <ShieldCheck className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-300 shrink-0" />
            <span>حماية الضمان المالي Escrow 100% لجميع المعاملات</span>
          </div>

          <h2 className="text-xl sm:text-3xl font-black tracking-tight leading-snug sm:leading-tight">
            سوق المنتجات الرقمية الموثوقة والآمنة
          </h2>
          <p className="text-xs sm:text-sm text-emerald-100/90 leading-relaxed">
            اشترِ القوالب البرمجية، التصاميم والكتب الرقمية مع ضمان استرجاع الأموال خلال 14 يوماً. يتم حجز أموالك في محفظة الضمان حتى تتأكد من سلامة الملف.
          </p>

          <div className="pt-1 sm:pt-2 flex flex-wrap items-center gap-3 text-xs font-bold">
            <button
              onClick={onOpenSellModal}
              data-testid="market-sell-btn"
              className="bg-amber-400 hover:bg-amber-500 text-slate-900 px-4 sm:px-5 py-2 sm:py-2.5 rounded-xl shadow-md transition flex items-center gap-2 text-xs font-bold"
            >
              <Sparkles className="w-4 h-4" />
              <span>ابدأ بيع منتجاتك الرقمية الآن</span>
            </button>
          </div>
        </div>

        {/* Decorative background circle */}
        <div className="absolute -left-12 -bottom-12 w-64 h-64 rounded-full bg-white/5 pointer-events-none blur-2xl" />
      </div>

      {/* Filter and Search Controls */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-3 sm:p-4 shadow-sm space-y-2.5 sm:space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 sm:gap-3">
          
          {/* Search Input */}
          <div className="relative flex-1 w-full">
            <Search className="w-4 h-4 absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              data-testid="market-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ابحث عن قوالب، أكواد برمجية، تصاميم، أو اسم البائع..."
              className="w-full pr-10 pl-10 py-2 sm:py-2.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs outline-none focus:ring-2 focus:ring-emerald-500 dark:text-white transition"
            />
            {searchQuery && (
              <button
                type="button"
                data-testid="market-search-clear"
                onClick={() => {
                  if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
                  setSearchQuery('');
                  setDebouncedSearchQuery('');
                  const nextKey = JSON.stringify({ q: '', category: selectedCategory, sortBy });
                  if (onSearchChangeRef.current && lastEmittedKeyRef.current !== nextKey) {
                    lastEmittedKeyRef.current = nextKey;
                    onSearchChangeRef.current({ q: '', category: selectedCategory, sortBy });
                  }
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-full transition"
                title="مسح البحث"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Sort Dropdown */}
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <SlidersHorizontal className="w-4 h-4 text-slate-400 shrink-0" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              className="w-full sm:w-auto px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-300 outline-none"
            >
              <option value="rating">الأعلى تقييماً للبائع ⭐</option>
              <option value="sales">الأكثر مبيعاً 📈</option>
              <option value="price-asc">السعر: من الأقل للأعلى</option>
              <option value="price-desc">السعر: من الأعلى للأقل</option>
            </select>
          </div>
        </div>

        {/* Categories Pills */}
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-1 text-xs -mx-1 px-1 scrollbar-none pt-1 border-t border-slate-100 dark:border-slate-800">
          <span className="text-[11px] text-slate-400 font-bold shrink-0 ml-1">التصنيفات:</span>
          {CATEGORIES.map(cat => (
            <button
              key={cat}
              data-testid={`market-category-${cat}`}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition ${
                selectedCategory === cat
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Products Grid */}
      {(isSearching || (isLoading && products.length === 0)) ? (
        <div data-testid="market-search-loading" aria-busy="true" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {Array.from({ length: 6 }).map((_, idx) => (
            <ProductCardSkeleton key={idx} />
          ))}
        </div>
      ) : searchError && isSearchActive && filteredProducts.length === 0 ? (
        <div data-testid="market-search-error" className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-3xl p-8 text-center space-y-3 shadow-sm">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-100 dark:bg-rose-900/50 text-rose-600 dark:text-rose-400 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-rose-800 dark:text-rose-200">{searchError}</h3>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onSearchChange?.({ q: searchQuery.trim(), category: selectedCategory, sortBy })}
              className="bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
            >
              إعادة المحاولة
            </button>
            <button
              type="button"
              onClick={handleClearFilters}
              className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold px-4 py-2 rounded-xl transition cursor-pointer"
            >
              عرض كل المنتجات
            </button>
          </div>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-8 sm:p-12 text-center space-y-4 shadow-sm">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
            <ShoppingCart className="w-8 h-8" />
          </div>
          <div className="space-y-1.5 max-w-md mx-auto">
            <h3 className="text-lg font-bold text-slate-900 dark:text-white">
              {searchQuery || selectedCategory !== 'الكل' ? 'لا توجد منتجات مطابقة لخيارات البحث' : 'لا توجد منتجات رقمية معروضة حتى الآن'}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              {searchQuery || selectedCategory !== 'الكل'
                ? 'جرب البحث بكلمات أخرى أو اختر تصنيفاً مختلفاً.'
                : 'كن أول بائع يطرح منتجاته الرقمية (قوالب، برمجيات، تصاميم، كتب) مع حماية الضمان المالي 100%!'}
            </p>
          </div>
          {searchQuery || selectedCategory !== 'الكل' ? (
            <button
              type="button"
              onClick={handleClearFilters}
              className="inline-flex items-center gap-2 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold px-5 py-2.5 rounded-xl text-xs transition cursor-pointer"
            >
              <X className="w-4 h-4" />
              <span>إعادة ضبط البحث والتصنيف</span>
            </button>
          ) : (
            <button
              onClick={onOpenSellModal}
              className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-6 py-2.5 rounded-xl text-xs shadow-md shadow-emerald-600/20 transition cursor-pointer"
            >
              <Sparkles className="w-4 h-4" />
              <span>+ إضافة أول منتج للبيع</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {filteredProducts.map(product => {
          const mainMedia = product.media?.[0];
          const hasVideo = product.media?.some(m => m.type === 'video');

          return (
            <div 
              key={product.id}
              data-product-id={product.id}
              data-testid={`product-card-${product.id}`}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm hover:shadow-md transition flex flex-col justify-between group"
            >
              <div>
                {/* Product Media Cover */}
                <div 
                  onClick={() => {
                    const mediaItems: MediaItem[] = product.media && product.media.length > 0 
                      ? product.media 
                      : [{ id: generateEntityId('prod_med'), type: 'image', url: mainMedia?.url || 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&auto=format&fit=crop&q=80', caption: product.title }];
                    setLightboxState({
                      isOpen: true,
                      mediaList: mediaItems,
                      initialIndex: 0,
                      title: product.title || '',
                      author: {
                        displayName: product.seller?.displayName || 'بائع موثوق',
                        avatar: product.seller?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
                        username: product.seller?.username || 'seller'
                      }
                    });
                  }}
                  className="relative aspect-[16/10] bg-slate-100 dark:bg-slate-800 overflow-hidden cursor-pointer group/cover"
                  title="انقر لعرض الصور ومعاينة المنتج بالحجم الكامل"
                >
                  {mainMedia?.type === 'video' || isVideoUrl(mainMedia?.url || '') ? (
                    <div className="w-full h-full relative bg-slate-950">
                      <VideoWithSkeleton
                        src={getSafeVideoPreviewUrl(mainMedia?.url)}
                        preload="metadata"
                        muted
                        playsInline
                        className="w-full h-full"
                      />
                      <div className="absolute inset-0 bg-black/25 flex items-center justify-center group-hover/cover:bg-black/35 transition pointer-events-none">
                        <div className="w-10 h-10 rounded-full bg-slate-900/80 backdrop-blur-md text-white flex items-center justify-center shadow-lg border border-white/20 group-hover/cover:scale-110 transition">
                          <Play className="w-4 h-4 fill-white translate-x-0.5" />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <ImageWithSkeleton
                      src={getSafeMediaUrl(mainMedia?.url, 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&auto=format&fit=crop&q=80')}
                      alt={product.title}
                      className="w-full h-full"
                      mediaClassName="object-cover group-hover/cover:scale-105 transition duration-300"
                    />
                  )}

                  {/* Hover Overlay Hint */}
                  <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/cover:opacity-100 transition-opacity duration-200 flex items-center justify-center pointer-events-none">
                    <div className="bg-slate-900/90 backdrop-blur-md text-white text-[11px] font-bold px-3 py-1.5 rounded-full flex items-center gap-1.5 shadow-lg border border-white/20">
                      <Maximize2 className="w-3.5 h-3.5 text-emerald-400" />
                      <span>معاينة بالحجم الكامل</span>
                    </div>
                  </div>

                  {/* Escrow Guarantee Pill */}
                  <div className="absolute top-2.5 right-2.5 bg-emerald-950/80 backdrop-blur-md text-emerald-300 text-[10px] font-bold px-2.5 py-1 rounded-lg border border-emerald-500/30 flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>حماية الضمان 100%</span>
                  </div>

                  {/* Has Video Preview indicator */}
                  {hasVideo && (
                    <div className="absolute top-2.5 left-2.5 bg-slate-900/80 backdrop-blur-md text-white text-[10px] font-bold px-2 py-1 rounded-lg flex items-center gap-1">
                      <Play className="w-3 h-3 fill-white" />
                      <span>معاينة فيديو</span>
                    </div>
                  )}

                  {/* Category & Date Pills */}
                  <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1.5">
                    <span className="bg-slate-900/85 backdrop-blur-xs text-white text-[10px] font-semibold px-2.5 py-0.5 rounded-md">
                      {product.category}
                    </span>
                    {product.createdAt && (
                      <span className="bg-slate-900/85 backdrop-blur-xs text-slate-300 text-[10px] font-medium px-2 py-0.5 rounded-md">
                        {formatRelativeTime(product.createdAt, product.id)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Body Content */}
                <div className="p-4 space-y-3">
                  
                  {/* Seller Profile Mini Row + Ratings */}
                  <div className="flex items-center justify-between">
                    <div 
                      onClick={() => onOpenDirectChat(
                        product.seller?.username || 'seller',
                        product.seller?.displayName || 'بائع موثوق',
                        product.seller?.avatar || 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80',
                        product.title,
                        product.sellerId
                      )}
                      className="flex items-center gap-2 cursor-pointer group/seller"
                      title="مراسلة البائع والاستفسار"
                    >
                      <ImageWithSkeleton
                        src={getSafeMediaUrl(product.seller?.avatar, 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150&auto=format&fit=crop&q=80')}
                        alt={product.seller?.displayName || 'بائع'}
                        className="w-7 h-7 rounded-lg ring-1 ring-slate-200 dark:ring-slate-700 shrink-0"
                      />
                      <div>
                        <div className="flex items-center gap-1">
                          <span className="text-xs font-bold text-slate-800 dark:text-slate-200 group-hover/seller:text-emerald-600 transition">
                            {product.seller?.displayName || 'بائع موثوق'}
                          </span>
                          {product.seller?.isVerified && (
                            <BadgeCheck className="w-3.5 h-3.5 text-emerald-500" />
                          )}
                        </div>
                        <span className="text-[10px] text-slate-400 block -mt-0.5">@{product.seller?.username || 'seller'}</span>
                      </div>
                    </div>

                    {/* Seller Rating Badge (Clickable to view reviews) */}
                    <button
                      onClick={() => onViewProductReviews(product)}
                      data-testid={`product-reviews-btn-${product.id}`}
                      className={`flex items-center gap-1 px-2 py-1 rounded-lg text-xs transition ${
                        (product.reviews && product.reviews.length > 0) || ((product.seller?.reviewsCount || 0) > 0 && (product.seller?.rating || 0) > 0)
                          ? 'bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/80 text-amber-700 dark:text-amber-300 hover:bg-amber-100'
                          : 'bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-200/80'
                      }`}
                      title="عرض تقييمات العملاء لهذا المنتج"
                    >
                      {((product.reviewsCount ?? product.reviews?.length ?? 0) > 0) || ((product.seller?.reviewsCount || 0) > 0 && (product.seller?.rating || 0) > 0) ? (
                        <>
                          <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                          <span className="font-bold">
                            {typeof product.rating === 'number' && product.rating > 0
                              ? product.rating.toFixed(1)
                              : (product.reviews && product.reviews.length > 0
                                ? (product.reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / product.reviews.length).toFixed(1)
                                : (product.seller?.rating || 5.0))}
                          </span>
                          <span className="text-[10px] opacity-70">
                            ({product.reviewsCount ?? (product.reviews ? product.reviews.length : (product.seller?.reviewsCount || 0))})
                          </span>
                        </>
                      ) : (
                        <span className="text-[10px] font-medium">
                          جديد (لا تقييمات)
                        </span>
                      )}
                    </button>
                  </div>

                  {/* Title & Description */}
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                      {product.title}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 mt-1 leading-relaxed">
                      {product.description}
                    </p>
                  </div>

                  {/* Digital Specs (Size & Sales) */}
                  <div className="flex items-center justify-between text-[11px] text-slate-400 pt-1 border-t border-slate-100 dark:border-slate-800">
                    <span>📦 حجم الملف: {product.downloadSize || '50 MB'}</span>
                    <span data-testid={`product-sales-${product.id}`}>🔥 تم بيع {product.salesCount} مرة</span>
                  </div>

                </div>
              </div>

              {/* Footer: Price + The 2 Distinct Action Buttons */}
              <div className="p-4 pt-0 space-y-3">
                
                {/* Price Display */}
                <div className="flex items-baseline justify-between border-t border-slate-100 dark:border-slate-800 pt-3">
                  <div>
                    <span className="text-[11px] text-slate-400 block">السعر النهائي:</span>
                    <div className="flex items-baseline gap-1.5">
                      <span data-testid={`product-price-${product.id}`} className="text-xl font-black text-emerald-600 dark:text-emerald-400">
                        ${product.price}
                      </span>
                      {product.originalPrice && (
                        <span className="text-xs text-slate-400 line-through">
                          ${product.originalPrice}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Report Scammer / Refund guarantee button */}
                  <button
                    onClick={() => onOpenReportModal('product', product.id, product.title)}
                    data-testid={`report-product-${product.id}`}
                    className="text-[10px] text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center gap-1 font-semibold transition"
                    title="إبلاغ عن شبهة احتيال أو طلب استرجاع"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>إبلاغ / استرجاع</span>
                  </button>
                </div>

                {/* THE 2 DISTINCT BUTTONS - WITH SELF PURCHASE RESTRICTION */}
                {(() => {
                  const isOwnProduct = Boolean(
                    currentUser &&
                    currentUser.id !== 'guest' &&
                    product.sellerId &&
                    product.sellerId === currentUser.id
                  );

                  if (isOwnProduct) {
                    return (
                      <div data-testid={`own-product-badge-${product.id}`} className="space-y-2">
                        <div className="w-full py-2.5 px-3 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold flex items-center justify-center gap-1.5 select-none shadow-xs">
                          <Store className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                          <span>هذا منتجك المعروض (أنت البائع)</span>
                        </div>
                        <div className="w-full py-2 px-3 rounded-xl border border-dashed border-indigo-200 dark:border-indigo-800/60 bg-indigo-50/30 dark:bg-indigo-950/20 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center justify-center gap-1.5 select-none">
                          <Package className="w-3.5 h-3.5" />
                          <span>معروض للزبائن للبيع الفوري</span>
                        </div>
                      </div>
                    );
                  }

                  return (
                    <>
                      <div className="grid grid-cols-2 gap-2">
                        {/* Button 1: Add to Cart */}
                        <button
                          onClick={() => onAddToCart(product)}
                          data-testid={`add-to-cart-${product.id}`}
                          className="w-full bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                        >
                          <ShoppingCart className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          <span>+ للسلة</span>
                        </button>

                        {/* Button 2: Direct Buy Now */}
                        <button
                          onClick={() => onDirectBuy(product)}
                          data-testid={`direct-buy-${product.id}`}
                          className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow-sm shadow-emerald-600/20 transition cursor-pointer"
                        >
                          <Zap className="w-4 h-4 fill-white" />
                          <span>شراء فوري</span>
                        </button>
                      </div>

                      {/* Contact Seller Inquiry */}
                      <button
                        onClick={() => onOpenDirectChat(product.seller.username, product.seller.displayName, product.seller.avatar, product.title, product.sellerId)}
                        data-testid={`contact-seller-${product.id}`}
                        className="w-full py-2 px-3 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/60 hover:bg-slate-100 dark:bg-slate-800/50 dark:hover:bg-slate-800 text-[11px] font-bold text-slate-700 dark:text-slate-300 flex items-center justify-center gap-1.5 transition cursor-pointer"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>الاستفسار والمراسلة الفورية للبائع</span>
                      </button>
                    </>
                  );
                })()}

              </div>

            </div>
          );
        })}
      </div>
      )}
      {searchError && isSearchActive && filteredProducts.length > 0 && (
        <div data-testid="market-search-inline-error" className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs mt-4">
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
        <div className="flex justify-center pt-4">
          <button
            type="button"
            data-testid="load-more-products"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="px-6 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 shadow-xs transition disabled:opacity-60"
          >
            {isLoadingMore ? 'جاري تحميل المزيد...' : 'عرض المزيد من المنتجات'}
          </button>
        </div>
      )}

      {/* Fullscreen Media Lightbox Viewer Modal for Marketplace */}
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
