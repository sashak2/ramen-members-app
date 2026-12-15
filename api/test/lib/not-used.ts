// The store methods a test doesn't expect to be called. Each one fails the
// test loudly if a route calls it anyway (better than a fake answer).
import type { AppStore } from '../../src/lib/store';

function notUsed(name: string) {
  return async (): Promise<never> => {
    throw new Error(`store.${name} was not expected in this test`);
  };
}

/** The stamp methods (M10.3), for fakes of the routes that don't stamp. */
export const STAMP_METHODS_NOT_USED: Pick<
  AppStore,
  'getQrGuard' | 'getStoredCard' | 'getVisit' | 'writeStamp'
> = {
  getQrGuard: notUsed('getQrGuard'),
  getStoredCard: notUsed('getStoredCard'),
  getVisit: notUsed('getVisit'),
  writeStamp: notUsed('writeStamp'),
};
