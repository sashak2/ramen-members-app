// Screen 8b "Which branch is this tablet at?" (M8.3). Lists only the
// staff member's open branches (from GET /staff/me). Asked once per tablet;
// "change branch" on the scan screen opens it again.
import { FormEvent, useState } from 'react';
import type { StaffBranch } from '../api';
import { useBranchLabel } from '../staff/staff-texts';
import type { TabletBranch } from '../staff/tablet-branch';
import { StaffFrame } from './StaffFrame';

interface Props {
  displayName: string;
  /** The staff member's open branches (at least one). */
  branches: StaffBranch[];
  /** The tablet's branch now, if it has one: chosen at the start. */
  current: TabletBranch | null;
  onUse: (branch: StaffBranch) => void;
  /** Set when changing (not choosing for the first time): shows "Cancel". */
  onCancel?: () => void;
}

export function BranchPicker({
  displayName,
  branches,
  current,
  onUse,
  onCancel,
}: Props) {
  // Start with the tablet's branch if it's one of theirs, else the first.
  const [picked, setPicked] = useState(
    () =>
      branches.find((b) => b.branchId === current?.branchId)?.branchId ??
      branches[0].branchId,
  );
  // `!`: picked is always one of the listed ids (set from the list above).
  const pickedBranch = branches.find((b) => b.branchId === picked)!;

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    onUse(pickedBranch);
  }

  return (
    <StaffFrame label={`Staff mode · ${displayName}`}>
      <h1>Which branch is this tablet at?</h1>
      <p className="staff-lead">
        Asked once per tablet. Every stamp from this tablet records this branch.
      </p>

      <form className="stack" onSubmit={onSubmit}>
        {/* A fieldset + legend groups the radio buttons for screen readers. */}
        <fieldset className="branch-list">
          <legend>Your branches</legend>
          {branches.map((branch) => (
            <label
              key={branch.branchId}
              className={
                branch.branchId === picked
                  ? 'branch-option picked'
                  : 'branch-option'
              }
            >
              <input
                type="radio"
                name="branch"
                value={branch.branchId}
                checked={branch.branchId === picked}
                onChange={() => setPicked(branch.branchId)}
              />
              <span>
                <span className="branch-name">{branch.name}</span>
                <span className="branch-note">{branch.timeZone}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button type="submit" className="primary">
          {useBranchLabel(pickedBranch.name)}
        </button>
        {onCancel && (
          <button type="button" className="quiet" onClick={onCancel}>
            Cancel
          </button>
        )}
      </form>

      <p className="staff-foot">
        Only the branches in your staff profile are listed. To change later, tap
        your name on the scan screen. Branch names are made up for the demo.
      </p>
    </StaffFrame>
  );
}
