// The two real API functions, called the way API Gateway calls them.
import { describe, expect, it, vi } from 'vitest';
import { createApiHandler } from '../src/lib/handler';
import { SEED_CONFIG } from '../src/lib/seed-data';
import type { AppStore } from '../src/lib/store';
import { handler as realMemberHandler, memberRoutes } from '../src/member';
import { handler as staffApi } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';

// A fake store (no AWS needed). Its rules differ from the defaults on
// purpose: if the route ignored CONFIG and sent 5 and 10, the test would see it.
const fakeStore: AppStore = {
  getShopConfig: async () => ({ ...SEED_CONFIG, toppingAt: 6, ramenAt: 12 }),
  getBranch: async () => null,
};
const memberApi = createApiHandler({
  fn: 'member-api',
  routes: memberRoutes(() => fakeStore),
  write: () => {}, // keep test output quiet
});

describe('member API', () => {
  it('GET /me/ping answers the caller id and two reward rules from CONFIG', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({
      ok: true,
      userId: MEMBER_ID,
      toppingAt: 6,
      ramenAt: 12,
    });
  });

  it('is open to staff too (staff can also be members)', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', staffClaims()));
    expect(result.statusCode).toBe(200);
  });

  it('answers 401 without a token', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', undefined));
    expect(result.statusCode).toBe(401);
  });

  it('answers 500 (not a crash) when CONFIG is broken', async () => {
    const broken = createApiHandler({
      fn: 'member-api',
      routes: memberRoutes(() => ({
        ...fakeStore,
        getShopConfig: async () => {
          throw new Error('CONFIG / RULES item is missing');
        },
      })),
      write: () => {},
    });
    const result = await broken(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(500);
  });

  it('the real handler loads without APP_TABLE, and answers 500 instead of crashing', async () => {
    delete process.env.APP_TABLE;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const result = await realMemberHandler(
      fakeEvent('GET /me/ping', memberClaims()),
    );
    expect(result.statusCode).toBe(500);
    expect(JSON.stringify(log.mock.calls)).toContain('APP_TABLE is not set');
    log.mockRestore();
  });
});

describe('staff API', () => {
  it('GET /staff/ping works for staff', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', staffClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({
      ok: true,
      userId: STAFF_ID,
      staff: true,
    });
  });

  it('answers 403 for a member who is not staff', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', memberClaims()));
    expect(result.statusCode).toBe(403);
  });

  it('answers 401 without a token', async () => {
    const result = await staffApi(fakeEvent('GET /staff/ping', undefined));
    expect(result.statusCode).toBe(401);
  });
});
