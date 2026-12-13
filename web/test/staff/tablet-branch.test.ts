import { describe, expect, it } from 'vitest';
import {
  readTabletBranch,
  saveTabletBranch,
  TABLET_BRANCH_KEY,
} from '../../src/staff/tablet-branch';

/** A small in-memory storage (like localStorage). */
function memoryStorage(start: Record<string, string> = {}) {
  const data = new Map(Object.entries(start));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

/** A storage that throws, like a blocked localStorage. */
const blocked = {
  getItem: () => {
    throw new Error('SecurityError');
  },
  setItem: () => {
    throw new Error('QuotaExceededError');
  },
};

describe('readTabletBranch', () => {
  it('reads a saved branch', () => {
    const storage = memoryStorage({
      [TABLET_BRANCH_KEY]: '{"branchId":"br2","name":"Branch 2"}',
    });
    expect(readTabletBranch(storage)).toStrictEqual({
      branchId: 'br2',
      name: 'Branch 2',
    });
  });

  it('uses the key ramen.staffBranch', () => {
    expect(TABLET_BRANCH_KEY).toBe('ramen.staffBranch');
  });

  it.each<[string, string | null]>([
    ['nothing saved', null],
    ['not JSON', 'br1'],
    ['JSON null', 'null'],
    ['no name', '{"branchId":"br1"}'],
    ['empty name', '{"branchId":"br1","name":""}'],
    ['a very long name', `{"branchId":"br1","name":"${'x'.repeat(61)}"}`],
    ['a bad branch code', '{"branchId":"BR#1","name":"Branch 1"}'],
    ['a number as code', '{"branchId":1,"name":"Branch 1"}'],
  ])('null for %s', (_, saved) => {
    const storage = memoryStorage(
      saved === null ? {} : { [TABLET_BRANCH_KEY]: saved },
    );
    expect(readTabletBranch(storage)).toBeNull();
  });

  it('null when storage is blocked or missing', () => {
    expect(readTabletBranch(blocked)).toBeNull();
    expect(readTabletBranch(null)).toBeNull();
  });
});

describe('saveTabletBranch', () => {
  it('saves only the code and the name', () => {
    const storage = memoryStorage();
    const extra = {
      branchId: 'br1',
      name: 'Branch 1',
      timeZone: 'America/Vancouver',
    };
    expect(saveTabletBranch(extra, storage)).toBe(true);
    expect(storage.data.get(TABLET_BRANCH_KEY)).toBe(
      '{"branchId":"br1","name":"Branch 1"}',
    );
    expect(readTabletBranch(storage)).toStrictEqual({
      branchId: 'br1',
      name: 'Branch 1',
    });
  });

  it('false (no crash) when storage is blocked or missing', () => {
    expect(
      saveTabletBranch({ branchId: 'br1', name: 'Branch 1' }, blocked),
    ).toBe(false);
    expect(saveTabletBranch({ branchId: 'br1', name: 'Branch 1' }, null)).toBe(
      false,
    );
  });
});
