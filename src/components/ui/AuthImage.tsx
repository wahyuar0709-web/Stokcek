import React, { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { mediaService } from '../../services/mediaService';
import { cacheMediaBlob, getCachedMediaBlob } from '../../services/offlineStore';

interface AuthImageProps {
  mediaId?: string | null;
  alt: string;
  className?: string;
  fallbackClassName?: string;
  onClick?: () => void;
}

export const AuthImage: React.FC<AuthImageProps> = ({
  mediaId,
  alt,
  className = 'w-full h-full object-cover',
  fallbackClassName = 'w-full h-full flex items-center justify-center bg-[var(--color-bg-subtle)] text-[var(--color-text-muted)]',
  onClick,
}) => {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!mediaId) {
      setSrc(null);
      setFailed(false);
      return;
    }

    let cancelled = false;
    let objectUrl: string | null = null;

    const load = async () => {
      setFailed(false);
      // Try IndexedDB cache first for instant offline display
      const cached = await getCachedMediaBlob(mediaId);
      if (cached && !cancelled) {
        objectUrl = URL.createObjectURL(cached);
        setSrc(objectUrl);
        return;
      }

      try {
        const blob = await mediaService.fetchMediaBlob(mediaId);
        if (cancelled) return;
        await cacheMediaBlob(mediaId, blob);
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch {
        if (!cancelled) {
          setSrc(null);
          setFailed(true);
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [mediaId]);

  if (!mediaId || failed) {
    return (
      <div className={fallbackClassName} aria-label={alt}>
        <ImageOff className="h-5 w-5" strokeWidth={1.5} />
      </div>
    );
  }

  if (!src) {
    return <div className={fallbackClassName} aria-hidden="true" />;
  }

  return (
    <img
      src={src}
      alt={alt}
      className={className}
      onClick={onClick}
      loading="lazy"
    />
  );
};
