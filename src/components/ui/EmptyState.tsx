import React from 'react';
import type { LucideIcon } from 'lucide-react';

export const EmptyState: React.FC<{
  icon: LucideIcon;
  title: string;
  description: string;
  action?: React.ReactNode;
}> = ({ icon: Icon, title, description, action }) => {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[var(--color-border-strong)] bg-[var(--color-bg-surface)] px-6 py-14 text-center shadow-[var(--color-shadow-card)]">
      <div className="mb-3.5 flex h-13 w-13 items-center justify-center rounded-2xl bg-[var(--color-primary-soft)] text-[var(--color-primary)]">
        <Icon className="h-6 w-6" strokeWidth={1.75} />
      </div>
      <h3 className="text-sm font-bold text-[var(--color-text-primary)]">{title}</h3>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-[var(--color-text-secondary)]">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
};
