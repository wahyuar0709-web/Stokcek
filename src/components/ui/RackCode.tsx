import React from 'react';

interface RackCodeProps {
  code: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const SIZE_MAP: Record<NonNullable<RackCodeProps['size']>, string> = {
  sm: 'px-2 py-0.5 text-xs border rounded',
  md: 'px-2.5 py-1 text-sm border-[1.5px] rounded-md',
  lg: 'px-3.5 py-1.5 text-xl sm:text-2xl border-2 rounded-lg',
};

export const RackCode: React.FC<RackCodeProps> = ({
  code,
  size = 'md',
  className = '',
}) => {
  return (
    <span
      className={`inline-flex items-center font-mono font-bold tracking-tight leading-none whitespace-nowrap border-[var(--color-text-primary)] bg-[var(--color-bg-surface)] text-[var(--color-text-primary)] ${SIZE_MAP[size]} ${className}`}
      title={`Lokasi rak ${code}`}
    >
      {code || '—'}
    </span>
  );
};
