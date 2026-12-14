// Staff mode after sign-in (M8.3): loads GET /staff/me, then shows the
// branch picker (8b) or the scan screen (4), or a message (8c).
import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  getStaffMe,
  isSessionEnded,
  type StaffBranch,
  type StaffMe,
} from '../api';
import type { Message } from '../auth/messages';
import { accessToken, signOut } from '../auth/sign-in';
import type { WebAppConfig } from '../config';
import { notYourBranch, STAFF_MESSAGES } from '../staff/staff-texts';
import {
  readTabletBranch,
  saveTabletBranch,
  type TabletBranch,
} from '../staff/tablet-branch';
import { BranchPicker } from './BranchPicker';
import { ScanScreen } from './ScanScreen';
import { StaffFrame, StaffMessage } from './StaffFrame';

/** What staff mode needs from sign-in. Tests pass fakes. */
export interface StaffSession {
  token: () => Promise<string>;
  signOut: () => Promise<void>;
}

const realSession: StaffSession = {
  token: () => accessToken(),
  signOut: () => signOut(),
};

interface Props {
  config: WebAppConfig;
  onSignedOut: () => void;
  /** The sign-in ended by itself (30 days): back to sign-in with a notice. */
  onSessionEnded: () => void;
  session?: StaffSession;
  fetchFn?: typeof fetch;
}

/** What GET /staff/me gave us. A discriminated union, like CardState. */
type StaffState =
  | { status: 'loading' }
  | { status: 'offline' }
  | { status: 'failed' }
  | { status: 'notStaff' }
  | { status: 'noProfile' }
  | { status: 'ready'; me: StaffMe };

export function StaffHome({
  config,
  onSignedOut,
  onSessionEnded,
  session = realSession,
  fetchFn = fetch,
}: Props) {
  const [state, setState] = useState<StaffState>({ status: 'loading' });
  // The tablet's branch: read once from localStorage when the screen starts.
  // A function inside useState runs only on the first render.
  const [tabletBranch, setTabletBranch] = useState<TabletBranch | null>(() =>
    readTabletBranch(),
  );
  const [changing, setChanging] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  // The sign-in ended by itself: forget the old tokens first (like
  // MemberHome), then back to sign-in with "Please sign in again".
  const endSession = useCallback(async () => {
    try {
      await session.signOut();
    } catch {
      // Ignored: Amplify forgets the tokens anyway.
    }
    onSessionEnded();
  }, [session, onSessionEnded]);

  useEffect(() => {
    let active = true;
    async function load() {
      setState({ status: 'loading' });
      if (!navigator.onLine) {
        setState({ status: 'offline' });
        return;
      }
      try {
        const me = await getStaffMe(config, await session.token(), fetchFn);
        if (active) setState({ status: 'ready', me });
      } catch (error) {
        if (!active) return;
        if (isSessionEnded(error)) {
          void endSession();
          return;
        }
        if (error instanceof ApiError && error.status === 403) {
          // Our code = in the group but no profile; no code = API Gateway's
          // own 403: the token has no staff scope (not in the group).
          setState({
            status:
              error.code === 'NO_STAFF_PROFILE' ? 'noProfile' : 'notStaff',
          });
          return;
        }
        // The error's message only (status or field names): no personal data.
        console.error(
          error instanceof Error
            ? `Staff error: ${error.message}`
            : 'Staff error',
        );
        setState({ status: 'failed' });
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [config, session, fetchFn, endSession, attempt]);

  // Offline: load again by itself when the network comes back.
  useEffect(() => {
    if (state.status !== 'offline') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [state.status, retry]);

  async function onSignOut() {
    setSigningOut(true);
    try {
      await session.signOut();
    } catch {
      // Amplify forgets the tokens even if the revoke call fails (offline).
    }
    onSignedOut();
  }

  function onUse(branch: StaffBranch) {
    const chosen = { branchId: branch.branchId, name: branch.name };
    saveTabletBranch(chosen); // false = not saved: asked again next time
    setTabletBranch(chosen);
    setChanging(false);
  }

  switch (state.status) {
    case 'loading':
      return (
        <StaffFrame>
          <p className="staff-lead">Loading…</p>
        </StaffFrame>
      );
    case 'offline':
    case 'failed':
      return (
        <StaffFrame>
          <h1>Staff mode</h1>
          <StaffMessage
            message={STAFF_MESSAGES[state.status]}
            tone={state.status === 'offline' ? 'warn' : 'error'}
          />
          <button type="button" className="primary wide" onClick={retry}>
            Try again
          </button>
        </StaffFrame>
      );
    case 'notStaff':
    case 'noProfile':
      return (
        <StaffStop
          message={STAFF_MESSAGES[state.status]}
          onSignOut={onSignOut}
          signingOut={signingOut}
          showMemberLink={state.status === 'notStaff'}
        />
      );
    case 'ready':
      break;
  }

  // ----- Signed in as staff with a profile -----
  const { me } = state;
  if (me.branches.length === 0) {
    return (
      <StaffStop
        message={STAFF_MESSAGES.noBranches}
        onSignOut={onSignOut}
        signingOut={signingOut}
      />
    );
  }
  if (!tabletBranch || changing) {
    return (
      <BranchPicker
        displayName={me.displayName}
        branches={me.branches}
        current={tabletBranch}
        onUse={onUse}
        onCancel={tabletBranch ? () => setChanging(false) : undefined}
      />
    );
  }
  // The tablet's branch must be one of this person's open branches. (The
  // server checks it again for every scan since M9.2: this is only for the screen.)
  const mine = me.branches.find((b) => b.branchId === tabletBranch.branchId);
  return (
    <ScanScreen
      config={config}
      displayName={me.displayName}
      branchId={tabletBranch.branchId}
      branchName={mine?.name ?? tabletBranch.name}
      problem={mine ? null : notYourBranch(tabletBranch.name)}
      token={session.token}
      onChangeBranch={() => setChanging(true)}
      onSignOut={onSignOut}
      signingOut={signingOut}
      onSessionEnded={endSession}
      fetchFn={fetchFn}
    />
  );
}

/** A full-screen staff message with Sign out (not staff, no profile, no branches). */
function StaffStop({
  message,
  onSignOut,
  signingOut,
  showMemberLink = false,
}: {
  message: Message;
  onSignOut: () => void;
  signingOut: boolean;
  showMemberLink?: boolean;
}) {
  return (
    <StaffFrame>
      <h1>{message.title}</h1>
      <p className="staff-lead">{message.text}</p>
      <button
        type="button"
        className="primary wide"
        onClick={onSignOut}
        disabled={signingOut}
      >
        {signingOut ? 'Signing out…' : 'Sign out'}
      </button>
      {showMemberLink && (
        // A member who opened /staff by mistake: back to their card.
        <a className="staff-link" href="/">
          Open my member card instead
        </a>
      )}
    </StaffFrame>
  );
}
