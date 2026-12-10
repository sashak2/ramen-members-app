import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../../src/domain/rules';
import { parseBranch, parseShopConfig } from '../../src/lib/items';
import { SEED_BRANCHES, SEED_CONFIG } from '../../src/lib/seed-data';

// The seed must pass the same checks as data read from the table:
// otherwise the API would refuse the very data we just wrote.
describe('seed data', () => {
  it('CONFIG passes parseShopConfig unchanged', () => {
    expect(parseShopConfig({ ...SEED_CONFIG })).toStrictEqual(SEED_CONFIG);
  });

  it('CONFIG uses the rules from the requirements doc (incl. resetWarningDays)', () => {
    expect(SEED_CONFIG).toMatchObject(DEFAULT_RULES);
    expect(SEED_CONFIG.resetWarningDays).toBe(30);
  });

  it('CONFIG keeps the privacy plan periods (log 60 days, visits 30 days)', () => {
    expect(SEED_CONFIG).toMatchObject({ logDays: 60, visitDays: 30 });
  });

  it.each(SEED_BRANCHES.map((branch) => [branch.branchId, branch]))(
    'branch %s passes parseBranch unchanged',
    (_id, branch) => {
      expect(parseBranch({ ...branch })).toStrictEqual(branch);
    },
  );

  it('has two made-up branches with different ids (no real names)', () => {
    expect(SEED_BRANCHES.map((b) => [b.branchId, b.name])).toStrictEqual([
      ['br1', 'Branch 1'],
      ['br2', 'Branch 2'],
    ]);
  });

  it('CONFIG and every branch use BC time (America/Vancouver)', () => {
    expect(SEED_CONFIG.defaultTimeZone).toBe('America/Vancouver');
    for (const branch of SEED_BRANCHES) {
      expect(branch.timeZone).toBe('America/Vancouver');
    }
  });
});
