import React from 'react';

interface SkeletonProps {
  className?: string;
  as?: 'div' | 'span';
}

const hasBgUtility = (cls: string): boolean => /(?:^|\s)(?:[a-z-]+:)*!?bg-/.test(cls);

export const Skeleton: React.FC<SkeletonProps> = ({ className = '', as: Tag = 'div' }) => (
  <Tag
    aria-hidden="true"
    className={`animate-pulse rounded-lg ${hasBgUtility(className) ? '' : 'bg-slate-200 dark:bg-slate-800'} ${className}`}
  />
);

export const PostCardSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-sm"
  >
    <div className="flex items-center gap-3">
      <Skeleton className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl shrink-0" />
      <div className="flex-1 space-y-2">
        <Skeleton className="h-3.5 w-32 rounded-full" />
        <Skeleton className="h-2.5 w-20 rounded-full" />
      </div>
      <Skeleton className="w-7 h-7 rounded-full shrink-0" />
    </div>
    <div className="space-y-2">
      <Skeleton className="h-3.5 w-full rounded-full" />
      <Skeleton className="h-3.5 w-5/6 rounded-full" />
      <Skeleton className="h-3.5 w-2/3 rounded-full" />
    </div>
    <Skeleton className="w-full h-56 sm:h-64 rounded-2xl" />
    <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-slate-800">
      <Skeleton className="h-8 w-20 rounded-xl" />
      <Skeleton className="h-8 w-20 rounded-xl" />
      <Skeleton className="h-8 w-20 rounded-xl" />
    </div>
  </div>
);

export const ProductCardSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 overflow-hidden shadow-sm flex flex-col"
  >
    <Skeleton className="w-full h-44 sm:h-48 rounded-none" />
    <div className="p-4 space-y-3 flex-1 flex flex-col justify-between">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-3/4 rounded-full" />
          <Skeleton className="h-5 w-14 rounded-lg shrink-0" />
        </div>
        <Skeleton className="h-3 w-full rounded-full" />
        <Skeleton className="h-3 w-4/5 rounded-full" />
      </div>
      <div className="space-y-3 pt-2">
        <div className="flex items-center gap-2">
          <Skeleton className="w-6 h-6 rounded-full shrink-0" />
          <Skeleton className="h-3 w-24 rounded-full" />
        </div>
        <div className="flex items-center gap-2">
          <Skeleton className="h-9 flex-1 rounded-xl" />
          <Skeleton className="h-9 w-9 rounded-xl shrink-0" />
        </div>
      </div>
    </div>
  </div>
);

export const ConversationRowSkeleton: React.FC = () => (
  <div aria-hidden="true" className="flex items-center gap-3 p-3.5 rounded-xl">
    <Skeleton className="w-11 h-11 rounded-xl shrink-0" />
    <div className="flex-1 min-w-0 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-3.5 w-28 rounded-full" />
        <Skeleton className="h-2.5 w-12 rounded-full" />
      </div>
      <Skeleton className="h-3 w-4/5 rounded-full" />
    </div>
  </div>
);

export const ChatMessageSkeleton: React.FC = () => (
  <div aria-hidden="true" className="space-y-4 py-4 px-2">
    <div className="flex justify-start">
      <Skeleton className="h-12 w-2/3 sm:w-1/2 rounded-2xl rounded-tr-sm" />
    </div>
    <div className="flex justify-end">
      <Skeleton className="h-10 w-1/2 sm:w-2/5 rounded-2xl rounded-tl-sm" />
    </div>
    <div className="flex justify-start">
      <Skeleton className="h-16 w-3/4 sm:w-3/5 rounded-2xl rounded-tr-sm" />
    </div>
    <div className="flex justify-end">
      <Skeleton className="h-12 w-2/5 sm:w-1/3 rounded-2xl rounded-tl-sm" />
    </div>
  </div>
);

export const OrderCardSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-5 space-y-4 shadow-sm"
  >
    <div className="flex items-start gap-4">
      <Skeleton className="w-14 h-14 rounded-xl shrink-0" />
      <div className="flex-1 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <Skeleton className="h-4 w-48 rounded-full" />
          <Skeleton className="h-5 w-16 rounded-full shrink-0" />
        </div>
        <Skeleton className="h-3 w-32 rounded-full" />
        <Skeleton className="h-3 w-24 rounded-full" />
      </div>
    </div>
    <div className="flex items-center justify-between pt-3 border-t border-slate-100 dark:border-slate-800">
      <Skeleton className="h-4 w-20 rounded-full" />
      <Skeleton className="h-8 w-28 rounded-xl" />
    </div>
  </div>
);

export const CartItemSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 flex items-center gap-4 shadow-sm"
  >
    <Skeleton className="w-20 h-20 rounded-xl shrink-0" />
    <div className="flex-1 space-y-2.5">
      <Skeleton className="h-4 w-2/3 rounded-full" />
      <Skeleton className="h-3 w-1/3 rounded-full" />
      <div className="flex items-center justify-between pt-1">
        <Skeleton className="h-8 w-24 rounded-xl" />
        <Skeleton className="h-4 w-16 rounded-full" />
      </div>
    </div>
  </div>
);

export const CartSummarySkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-5 space-y-4 shadow-sm"
  >
    <Skeleton className="h-5 w-32 rounded-full" />
    <div className="space-y-2.5">
      <div className="flex justify-between">
        <Skeleton className="h-3.5 w-24 rounded-full" />
        <Skeleton className="h-3.5 w-16 rounded-full" />
      </div>
      <div className="flex justify-between">
        <Skeleton className="h-3.5 w-20 rounded-full" />
        <Skeleton className="h-3.5 w-14 rounded-full" />
      </div>
    </div>
    <div className="pt-3 border-t border-slate-100 dark:border-slate-800 flex justify-between">
      <Skeleton className="h-4 w-24 rounded-full" />
      <Skeleton className="h-5 w-20 rounded-full" />
    </div>
    <Skeleton className="h-11 w-full rounded-xl" />
  </div>
);

export const SessionCardSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-3"
  >
    <div className="flex items-center gap-3 flex-1 min-w-0">
      <Skeleton className="w-8 h-8 rounded-lg shrink-0" />
      <div className="flex-1 space-y-1.5">
        <Skeleton className="h-3 w-40 rounded-full" />
        <Skeleton className="h-2.5 w-28 rounded-full" />
      </div>
    </div>
    <Skeleton className="h-5 w-14 rounded-full shrink-0" />
  </div>
);

export const ProfileStatsSkeleton: React.FC = () => (
  <div aria-hidden="true" className="space-y-4">
    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
      {Array.from({ length: 3 }).map((_, i) => (
        <div
          key={i}
          className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex flex-col items-center space-y-2"
        >
          <Skeleton className="h-3 w-28 rounded-full" />
          <Skeleton className="h-7 w-20 rounded-full" />
          <Skeleton className="h-2.5 w-24 rounded-full" />
        </div>
      ))}
    </div>
    <div className="space-y-2.5">
      <Skeleton className="h-16 w-full rounded-2xl" />
      <Skeleton className="h-16 w-full rounded-2xl" />
    </div>
  </div>
);

export const ReviewRowSkeleton: React.FC = () => (
  <div
    aria-hidden="true"
    className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/70 dark:border-slate-700/70 space-y-2.5"
  >
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2.5">
        <Skeleton className="w-7 h-7 rounded-lg shrink-0" />
        <div className="space-y-1.5">
          <Skeleton className="h-3 w-24 rounded-full" />
          <Skeleton className="h-2.5 w-16 rounded-full" />
        </div>
      </div>
      <Skeleton className="h-3 w-14 rounded-full" />
    </div>
    <Skeleton className="h-3 w-full rounded-full" />
    <Skeleton className="h-3 w-3/4 rounded-full" />
  </div>
);
