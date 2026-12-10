// The starting data written into the RamenApp table on every deploy (M4.5):
// the shop's rules (CONFIG / RULES) and the made-up branches (demo answers,
// 2026-12-08: no real branch names). The seed only FILLS IN missing fields,
// so a value the shop changes later in the table is never overwritten.
//
// Typed as ShopConfig and Branch: if a field is missing or has the wrong
// type here, `npm run typecheck` fails before anything is deployed.

import { DEFAULT_RULES } from '../domain/rules';
import type { Branch, ShopConfig } from './items';

export const SEED_CONFIG: ShopConfig = {
  ...DEFAULT_RULES, // toppingAt 5, ramenAt 10, undoSeconds 120, 180 / 30 days
  logDays: 60, // audit log kept 2 months (privacy plan)
  visitDays: 30, // visit records kept 30 days (privacy plan)
  qrSeconds: 60, // a QR code works for 60 seconds (M7)
  defaultTimeZone: 'America/Vancouver', // all branches are in BC
};

export const SEED_BRANCHES: readonly Branch[] = [
  {
    branchId: 'br1',
    name: 'Branch 1',
    timeZone: 'America/Vancouver',
    active: true,
  },
  {
    branchId: 'br2',
    name: 'Branch 2',
    timeZone: 'America/Vancouver',
    active: true,
  },
];
