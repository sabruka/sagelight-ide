import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  /** Small text after the title, such as a count. */
  meta?: ReactNode;
  children?: ReactNode;
}

/** The 40px bar at the top of every view: title on the left, the view's controls on the right, clear of the pet tile. */
export function PageHeader({ title, meta, children }: PageHeaderProps) {
  return (
    <header className="flex h-10 shrink-0 items-center gap-3 border-b border-line-soft bg-panel pr-[calc(var(--pet-gutter,0px)+16px)] pl-4">
      <h1 className="font-display text-ui font-semibold text-fg-strong">{title}</h1>
      {meta !== undefined && <span className="text-meta text-fg-faint tabular-nums">{meta}</span>}
      <div className="ml-auto flex min-w-0 items-center gap-2">{children}</div>
    </header>
  );
}
