import React, { useMemo } from 'react';
import { encodeCode128B } from '../../domain/barcode';

export const BarcodeSvg: React.FC<{
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}> = ({ value, height = 44, showText = true, className = '' }) => {
  const encoded = useMemo(() => {
    try {
      return encodeCode128B(value, 10);
    } catch {
      return null;
    }
  }, [value]);

  if (!encoded) {
    return (
      <div className={`text-xs font-mono text-[var(--color-danger)] ${className}`}>
        Kode barcode tidak valid
      </div>
    );
  }

  return (
    <div className={`inline-flex flex-col items-center bg-white text-black ${className}`}>
      <svg
        viewBox={`0 0 ${encoded.totalWidth} ${height}`}
        className="w-full h-auto block"
        style={{ maxHeight: `${height}px` }}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`Barcode Code-128B untuk ${encoded.text}`}
      >
        <rect x={0} y={0} width={encoded.totalWidth} height={height} fill="#FFFFFF" />
        {encoded.bars.map((bar, idx) => (
          <rect
            key={`${bar.x}-${idx}`}
            x={bar.x}
            y={0}
            width={bar.w}
            height={height}
            fill="#000000"
          />
        ))}
      </svg>
      {showText && (
        <span className="mt-1 font-mono text-[10px] font-semibold tracking-wider text-black">
          {encoded.text}
        </span>
      )}
    </div>
  );
};
