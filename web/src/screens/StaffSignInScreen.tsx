// Screen 8a "Staff sign-in" (M8.3): the same email-code flow as members
// (CodeSignInForm), with the staff texts and the "What is recorded about
// you" notice from the design (privacy plan: staff are told before they use
// the scanner).
import type { Message } from '../auth/messages';
import { CodeSignInForm, realFlow, type SignInFlow } from './CodeSignInForm';
import { StaffFrame } from './StaffFrame';

interface Props {
  onSignedIn: () => void;
  /** A message to show first, e.g. "Please sign in again". */
  notice?: Message;
  flow?: SignInFlow;
}

export function StaffSignInScreen({
  onSignedIn,
  notice,
  flow = realFlow,
}: Props) {
  return (
    <StaffFrame>
      <h1>Staff sign-in</h1>
      <p className="staff-lead">
        Use your own staff email, not a shared one. Each stamp you give is
        logged with your first name.
      </p>

      <CodeSignInForm
        onSignedIn={onSignedIn}
        flow={flow}
        startMessage={notice}
        emailLabel="Staff email"
        signInLabel="Sign in"
      />

      <div className="staff-spacer" />
      <div className="staff-box">
        <span>
          <strong>What is recorded about you:</strong> your first name, the
          branch, and the time of each stamp, reward and undo. Kept 2 months,
          seen by managers.
        </span>
        <span>
          Only accounts the manager added to the staff group can open the
          scanner.
        </span>
      </div>
    </StaffFrame>
  );
}
