// "How we use your data" (privacy sheet), opened by "Privacy details" on the
// log in screen; the Account tab (M6) will open the same sheet.
// Text from the App screens design and the privacy plan v1.
interface Props {
  onClose: () => void;
}

export function PrivacySheet({ onClose }: Props) {
  return (
    <div className="sheet-backdrop">
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-title"
      >
        <h2 id="privacy-title">How we use your data</h2>
        <p>
          <strong>What we keep:</strong> your email (for your login code), your
          stamps and rewards, and the day and branch of each stamp.
        </p>
        <p>
          <strong>Why:</strong> to give you stamps and rewards, stop a second
          stamp on the same day, and fix mistakes at the counter.
        </p>
        <p>
          <strong>Who sees it:</strong> you. Staff see your stamp count when
          they scan. The manager sees stamp records to fix mistakes. We never
          sell or share it.
        </p>
        <p>
          <strong>How long:</strong> visit records 30 days, stamp records 2
          months, backups up to 35 days. Your email and card stay until you
          delete them.
        </p>
        <p>
          <strong>Where:</strong> in Canada, on Amazon Web Services (AWS).
        </p>
        <p>
          <strong>Questions:</strong> ask our staff at the counter. No marketing
          emails.
        </p>
        <button type="button" className="primary" onClick={onClose} autoFocus>
          Got it
        </button>
      </div>
    </div>
  );
}
