import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { Icon, type IconName } from './Icon';

type Variant = 'default' | 'primary' | 'ghost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  default: 'bg-raised text-fg ring-1 ring-inset ring-line hover:bg-hover hover:text-fg-strong',
  primary: 'bg-sage-600 text-white hover:bg-sage-500',
  ghost: 'text-fg-muted hover:bg-hover hover:text-fg-strong',
  danger: 'bg-rose-500/15 text-rose-200 ring-1 ring-inset ring-rose-400/30 hover:bg-rose-500/25',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  icon?: IconName;
  /** Spins the icon, for work in flight. */
  spinning?: boolean;
}

/** One dense button for the whole app. Icon-only buttons must pass `aria-label`; `title` doubles as the tooltip. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'default', icon, spinning = false, className = '', children, type = 'button', ...rest },
  ref,
) {
  const shape = children === undefined ? 'w-6 justify-center' : 'gap-1.5 px-2';
  return (
    <button
      ref={ref}
      type={type}
      className={`inline-flex h-6 shrink-0 items-center rounded text-meta whitespace-nowrap transition-colors disabled:pointer-events-none disabled:opacity-40 ${shape} ${VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {icon && <Icon name={icon} size={13} className={spinning ? 'animate-spin' : undefined} />}
      {children}
    </button>
  );
});
