import React, { useEffect, useState } from 'react';
import { Hammer, Layers, Package, Wrench } from 'lucide-react';
import { mediaService } from '../../services/mediaService';
import { cacheMediaBlob, getCachedMediaBlob } from '../../services/offlineStore';
import type { ItemCategory } from '../../types/inventory';

interface AuthImageProps {
  mediaId?: string | null;
  alt: string;
  category?: ItemCategory;
  className?: string;
  fallbackClassName?: string;
  onClick?: () => void;
}

const CATEGORY_ICON_STYLE: Record<
  ItemCategory,
  { Icon: typeof Package; cls: string }
> = {
  raw_material: {
    Icon: Layers,
    cls: 'bg-[var(--color-info-soft)] text-[var(--color-info)]',
  },
  spare_part: {
    Icon: Wrench,
    cls: 'bg-[var(--color-primary-soft)] text-[var(--color-primary)]',
  },
  tools_indirect: {
    Icon: Hammer,
    cls: 'bg-[var(--color-bg-subtle)] text-[var(--color-text-secondary)]',
  },
};

export const AuthImage: React.FC<AuthImageProps> = ({
  mediaId,
  alt,
  category,
  className = 'w-full h-full object-cover',
  fallbackClassName,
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

  const fallbackMeta = category ? CATEGORY_ICON_STYLE[category] : null;
  const FallbackIcon = fallbackMeta?.Icon ?? Package;
  const resolvedFallbackCls =
    fallbackClassName ??
    `w-full h-full flex items-center justify-center ${
      fallbackMeta?.cls ?? 'bg-[var(--color-bg-subtle)] text-[var(--color-text-muted)]'
    }`;

  if (!mediaId || failed) {
    return (
      <div className={resolvedFallbackCls} aria-label={alt}>
        <FallbackIcon className="h-[46%] w-[46%] max-h-7 max-w-7 opacity-85" strokeWidth={1.65} />
      </div>
    );
  }

  if (!src) {
    return <div className={resolvedFallbackCls} aria-hidden="true" />;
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
