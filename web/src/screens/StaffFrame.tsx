// The dark staff layout (screens 8a, 8b, 4): a full-height dark page with the
// small "STAFF MODE" label on top. Every staff screen draws inside it.
import type { ReactNode } from 'react';
import type { Message } from '../auth/messages';

interface Props {
  /** "Staff mode" or "Staff mode · Aki". */
  label?: string;
  children: ReactNode;
}

export function StaffFrame({ label = 'Staff mode', children }: Props) {
  return (
    <div className="staff-page">
      <main className="screen staff">
        <span className="staff-label">{label}</span>
        {children}
      </main>
    </div>
  );
}

/** A staff message box (8c): yellow edge for "warn", red for "error". */
export function StaffMessage({
  message,
  tone,
}: {
  message: Message;
  tone: 'warn' | 'error';
}) {
  return (
    // role="alert" is read out at once by screen readers.
    <div className={`message staff-${tone}`} role="alert">
      <strong>{message.title}</strong>
      <span>{message.text}</span>
    </div>
  );
}
