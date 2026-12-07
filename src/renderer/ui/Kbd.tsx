import type { ReactNode } from 'react';

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-4 min-w-4 items-center justify-center rounded-[3px] bg-fg-strong/[0.06] px-1 font-mono text-[10px] leading-none text-fg-muted ring-1 ring-fg-strong/10 ring-inset">
      {children}
    </kbd>
  );
}
