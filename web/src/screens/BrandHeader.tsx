// The header at the top of every member tab: logo, shop name, "Members".
// `children` = anything put between <BrandHeader> and </BrandHeader>, shown
// on the right (the Card tab adds its "How rewards work" button in M6.3).
import type { ReactNode } from 'react';

interface Props {
  children?: ReactNode;
}

export function BrandHeader({ children }: Props) {
  return (
    <header className="member-header">
      <div className="brand">
        <img src="/icon.svg" alt="" width="36" height="36" />
        <div>
          <span className="brand-name">Ramen Shop</span>
          <h1 className="brand-sub">Members</h1>
        </div>
      </div>
      {children}
    </header>
  );
}
