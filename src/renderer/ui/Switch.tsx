interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Switch({ checked, onChange, label, disabled }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors disabled:opacity-40 ${checked ? 'bg-accent-500' : 'bg-fg-strong/10'}`}
    >
      <span
        className={`size-3 rounded-full shadow transition-transform ${checked ? 'translate-x-3.5 bg-on-accent' : 'translate-x-0.5 bg-fg-strong'}`}
      />
    </button>
  );
}
