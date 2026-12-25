import {useEffect, useState} from 'react';
import {ImageOff, Loader2} from 'lucide-react';
import type {GrampsSession, MediaAttachment} from '../types/genealogy';
import {fetchGrampsMediaBlobUrl} from '../services/grampsClient';
import {
  getCachedMediaThumbnail,
  makeMediaCacheKey,
  saveCachedMediaThumbnail,
} from '../services/mediaCache';

interface GrampsMediaImageProps {
  media: MediaAttachment;
  session: GrampsSession | null;
  className?: string;
  alt?: string;
  onClick?: () => void;
}

export function GrampsMediaImage({
  media,
  session,
  className = 'w-full h-44 object-cover rounded-md',
  alt,
  onClick,
}: GrampsMediaImageProps) {
  const [src, setSrc] = useState<string | null>(media.url || null);
  const [loading, setLoading] = useState<boolean>(!media.url && Boolean(session));
  const [error, setError] = useState<string | null>(null);
  const [retryCount, setRetryCount] = useState(0);

  const rectKey = media.rect ? media.rect.join(',') : '';

  useEffect(() => {
    if (media.url) {
      if (!media.rect) {
        setSrc(media.url);
        setLoading(false);
        setError(null);
        return;
      }
      let cancelled = false;
      let createdUrl: string | null = null;
      const [x1, y1, x2, y2] = media.rect;
      const img = new Image();
      img.onload = () => {
        if (cancelled) return;
        const sx = Math.floor((x1 / 100) * img.naturalWidth);
        const sy = Math.floor((y1 / 100) * img.naturalHeight);
        const sw = Math.max(1, Math.round(((x2 - x1) / 100) * img.naturalWidth));
        const sh = Math.max(1, Math.round(((y2 - y1) / 100) * img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setSrc(media.url!);
          setLoading(false);
          return;
        }
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
        canvas.toBlob(
          (blob) => {
            if (cancelled || !blob) return;
            createdUrl = URL.createObjectURL(blob);
            setSrc(createdUrl);
            setLoading(false);
            setError(null);
          },
          'image/jpeg',
          0.9
        );
      };
      img.onerror = () => {
        if (!cancelled) {
          setError('Unable to decode image');
          setLoading(false);
        }
      };
      img.src = media.url;
      return () => {
        cancelled = true;
        if (createdUrl) URL.revokeObjectURL(createdUrl);
      };
    }
    const cacheKey = makeMediaCacheKey(media.id, media.rect);
    let cancelled = false;
    let cachedObjUrl: string | null = null;
    let hasCachedPreview = false;

    if (!session) {
      setLoading(true);
      setError(null);
      getCachedMediaThumbnail(cacheKey)
        .then((blob) => {
          if (cancelled) return;
          if (blob) {
            cachedObjUrl = URL.createObjectURL(blob);
            setSrc(cachedObjUrl);
            setError(null);
          } else {
            setSrc(null);
            setError('Reconnect Gramps to load this image');
          }
          setLoading(false);
        })
        .catch(() => {
          if (!cancelled) {
            setSrc(null);
            setError('Reconnect Gramps to load this image');
            setLoading(false);
          }
        });
      return () => {
        cancelled = true;
        if (cachedObjUrl) URL.revokeObjectURL(cachedObjUrl);
      };
    }

    setLoading(true);
    setError(null);

    // Show cached thumbnail immediately while fetching fresh image from Gramps
    getCachedMediaThumbnail(cacheKey)
      .then((blob) => {
        if (cancelled || !blob) return;
        hasCachedPreview = true;
        cachedObjUrl = URL.createObjectURL(blob);
        setSrc(cachedObjUrl);
        setLoading(false);
      })
      .catch(() => {});

    fetchGrampsMediaBlobUrl(session, media.id, media.rect)
      .then((blobUrl) => {
        if (cancelled) return;
        setSrc(blobUrl);
        setError(null);
        setLoading(false);
        void saveCachedMediaThumbnail(cacheKey, blobUrl);
      })
      .catch((err) => {
        if (cancelled) return;
        if (!hasCachedPreview) {
          setError(err instanceof Error ? err.message : 'Unable to load image');
        }
        setLoading(false);
      });
    return () => {
      cancelled = true;
      if (cachedObjUrl) URL.revokeObjectURL(cachedObjUrl);
    };
  }, [media.id, media.url, rectKey, session, retryCount]);

  const isNonImage =
    Boolean(media.mime) &&
    !media.mime.toLowerCase().startsWith('image/') &&
    !media.url?.startsWith('data:image/');

  if (isNonImage) {
    return (
      <div
        onClick={onClick}
        className={`flex flex-col items-center justify-center gap-1 p-3 bg-[#FAF9F5] border border-[#D8D4C9] text-[11px] text-[#5C616B] text-center ${
          onClick ? 'cursor-pointer hover:border-[#1E3A5F]/60' : ''
        } ${className}`}
      >
        <span className="font-mono-nums text-[10px] uppercase text-[#8A8F99]">
          {media.mime.split('/').pop() || 'file'}
        </span>
        <span className="leading-snug line-clamp-2 font-medium text-[#1B1E23]">
          {media.title}
        </span>
      </div>
    );
  }

  if (loading) {
    return (
      <div
        className={`flex items-center justify-center bg-[#F2F0EA] border border-[#E4E1D9] text-[#8A8F99] ${className}`}
      >
        <Loader2 className="w-4 h-4 animate-spin" />
      </div>
    );
  }

  if (error || !src) {
    return (
      <div
        className={`flex flex-col items-center justify-center gap-1.5 p-3 bg-[#FAF9F5] border border-dashed border-[#D8D4C9] text-[11px] text-[#8A8F99] text-center ${className}`}
      >
        <ImageOff className="w-4 h-4 shrink-0" />
        <span className="leading-snug line-clamp-2">{error || 'Image unavailable'}</span>
        {session && !media.url && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setRetryCount((c) => c + 1);
            }}
            className="mt-0.5 px-2 py-0.5 rounded border border-[#D8D4C9] bg-white hover:bg-[#EEF2F6] text-[10px] font-medium text-[#1E3A5F] cursor-pointer"
          >
            Retry
          </button>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt || media.title}
      onClick={onClick}
      className={`${className} ${onClick ? 'cursor-zoom-in' : ''}`}
    />
  );
}
