import React, { useEffect, useRef, useState } from 'react';
import { ImageOff, Film } from 'lucide-react';

interface ImageWithSkeletonProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  skeletonClassName?: string;
  mediaClassName?: string;
  loadingClassName?: string;
  allowOverflowWhenLoaded?: boolean;
}

const hasBgUtility = (cls: string): boolean => /(?:^|\s)(?:[a-z-]+:)*!?bg-/.test(cls);
const hasWidthUtility = (cls: string): boolean => /(?:^|\s)(?:[a-z-]+:)*!?w-/.test(cls);
const hasHeightUtility = (cls: string): boolean => /(?:^|\s)(?:[a-z-]+:)*!?h-/.test(cls);

/**
 * Drop-in <img> replacement that renders a pulsing placeholder behind the
 * image until it finishes loading, prevents 1-frame stale flashes when `src`
 * changes, avoids Tailwind bg-* conflicts, and renders a clean fallback on error.
 */
export const ImageWithSkeleton: React.FC<ImageWithSkeletonProps> = ({
  src,
  alt = '',
  className = '',
  skeletonClassName = '',
  mediaClassName = 'object-cover',
  loadingClassName = '',
  allowOverflowWhenLoaded = false,
  onLoad,
  onError,
  ...rest
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [state, setState] = useState<{ src: string | undefined; loaded: boolean; error: boolean }>(() => ({
    src,
    loaded: !src,
    error: false
  }));

  const isCurrent = state.src === src;
  const loaded = !src ? true : isCurrent ? state.loaded : false;
  const error = !src ? false : isCurrent ? state.error : false;

  useEffect(() => {
    if (!src) {
      setState({ src, loaded: true, error: false });
      return;
    }
    const el = imgRef.current;
    if (el && el.complete) {
      setState({ src, loaded: true, error: el.naturalWidth === 0 });
    } else {
      setState((prev) => (prev.src === src && !prev.loaded && !prev.error ? prev : { src, loaded: false, error: false }));
    }
  }, [src]);

  const overflowCls = allowOverflowWhenLoaded && loaded && !error ? 'overflow-visible' : 'overflow-hidden';
  const skBgCls = hasBgUtility(skeletonClassName) ? '' : 'bg-slate-200 dark:bg-slate-800';
  const mediaSizeCls = `${hasWidthUtility(mediaClassName) ? '' : 'w-full'} ${hasHeightUtility(mediaClassName) ? '' : 'h-full'}`;
  const showFallback = !src || error;

  return (
    <span className={`relative block ${overflowCls} ${className} ${!loaded ? loadingClassName : ''}`}>
      {!loaded && (
        <span
          aria-hidden="true"
          className={`absolute inset-0 animate-pulse ${skBgCls} ${skeletonClassName}`}
        />
      )}
      {showFallback && (
        <span
          aria-hidden="true"
          data-media-error="true"
          className={`absolute inset-0 flex items-center justify-center text-slate-400 dark:text-slate-500 ${skBgCls} ${skeletonClassName}`}
        >
          <ImageOff className="w-4 h-4 max-w-[50%] max-h-[50%] opacity-70" />
        </span>
      )}
      <img
        ref={imgRef}
        src={src}
        alt={alt}
        decoding="async"
        className={`${mediaSizeCls} transition-opacity duration-200 ${mediaClassName} ${
          loaded && !showFallback ? 'opacity-100' : 'opacity-0 pointer-events-none select-none'
        }`}
        onLoad={(e) => {
          setState({ src, loaded: true, error: false });
          onLoad?.(e);
        }}
        onError={(e) => {
          setState({ src, loaded: true, error: true });
          onError?.(e);
        }}
        {...rest}
      />
    </span>
  );
};

interface VideoWithSkeletonProps extends React.VideoHTMLAttributes<HTMLVideoElement> {
  skeletonClassName?: string;
  mediaClassName?: string;
  loadingClassName?: string;
}

/**
 * Drop-in <video> replacement that shows a pulsing placeholder until metadata/frame
 * data is ready, avoids stale flashes on `src` changes, and shows a clean fallback on error.
 */
export const VideoWithSkeleton: React.FC<VideoWithSkeletonProps> = ({
  src,
  className = '',
  skeletonClassName = '',
  mediaClassName = 'object-cover',
  loadingClassName = '',
  onLoadedMetadata,
  onLoadedData,
  onCanPlay,
  onError,
  ...rest
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [state, setState] = useState<{ src: string | undefined; ready: boolean; error: boolean }>(() => ({
    src,
    ready: !src,
    error: false
  }));

  const isCurrent = state.src === src;
  const ready = !src ? true : isCurrent ? state.ready : false;
  const error = !src ? false : isCurrent ? state.error : false;

  useEffect(() => {
    if (!src) {
      setState({ src, ready: true, error: false });
      return;
    }
    const el = videoRef.current;
    if (el && el.readyState >= 1) {
      setState({ src, ready: true, error: false });
    } else {
      setState((prev) => (prev.src === src && !prev.ready && !prev.error ? prev : { src, ready: false, error: false }));
    }
  }, [src]);

  const skBgCls = hasBgUtility(skeletonClassName) ? '' : 'bg-slate-200 dark:bg-slate-800';
  const mediaSizeCls = `${hasWidthUtility(mediaClassName) ? '' : 'w-full'} ${hasHeightUtility(mediaClassName) ? '' : 'h-full'}`;
  const showFallback = !src || error;

  return (
    <span className={`relative block overflow-hidden ${className} ${!ready ? loadingClassName : ''}`}>
      {!ready && (
        <span
          aria-hidden="true"
          className={`absolute inset-0 animate-pulse ${skBgCls} ${skeletonClassName}`}
        />
      )}
      {showFallback && (
        <span
          aria-hidden="true"
          data-media-error="true"
          className={`absolute inset-0 flex items-center justify-center text-slate-400 dark:text-slate-500 ${skBgCls} ${skeletonClassName}`}
        >
          <Film className="w-4 h-4 max-w-[50%] max-h-[50%] opacity-70" />
        </span>
      )}
      <video
        ref={videoRef}
        src={src}
        className={`${mediaSizeCls} transition-opacity duration-200 ${mediaClassName} ${
          ready && !showFallback ? 'opacity-100' : 'opacity-0 pointer-events-none select-none'
        }`}
        onLoadedMetadata={(e) => {
          setState({ src, ready: true, error: false });
          onLoadedMetadata?.(e);
        }}
        onLoadedData={(e) => {
          setState({ src, ready: true, error: false });
          onLoadedData?.(e);
        }}
        onCanPlay={(e) => {
          setState({ src, ready: true, error: false });
          onCanPlay?.(e);
        }}
        onError={(e) => {
          setState({ src, ready: true, error: true });
          onError?.(e);
        }}
        {...rest}
      />
    </span>
  );
};
