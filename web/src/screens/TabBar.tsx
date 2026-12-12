// The bottom tabs on the member screens (design: Card · Account; no Menu tab
// in v1, decided 2026-12-11).
// Buttons, not links: a tab only changes what this page shows, it doesn't
// load another page. aria-current="page" tells screen readers which tab is on.
import type { ReactNode } from 'react';

/** The tabs. A union of string literals: only these values are allowed. */
export type Tab = 'card' | 'account';

interface Props {
  current: Tab;
  onChange: (tab: Tab) => void;
}

export function TabBar({ current, onChange }: Props) {
  return (
    <nav className="tab-bar" aria-label="Main">
      <TabButton
        label="Card"
        on={current === 'card'}
        onClick={() => onChange('card')}
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="9" cy="12" r="2" />
          <circle cx="15" cy="12" r="2" />
        </svg>
      </TabButton>
      <TabButton
        label="Account"
        on={current === 'account'}
        onClick={() => onChange('account')}
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      </TabButton>
    </nav>
  );
}

/**
 * One tab. Its icon is passed as `children` (whatever is written between
 * <TabButton> and </TabButton>). Kept OUTSIDE TabBar on purpose: a component
 * defined inside another one is a new component on every render, so React
 * would throw its buttons away and rebuild them each time.
 */
function TabButton({
  label,
  on,
  onClick,
  children,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="tab"
      // React leaves out an attribute whose value is undefined.
      aria-current={on ? 'page' : undefined}
      onClick={onClick}
    >
      {children}
      {label}
    </button>
  );
}
