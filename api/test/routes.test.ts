// The two real API functions, called the way API Gateway calls them.
import { describe, expect, it } from 'vitest';
import { handler as memberApi } from '../src/member';
import { handler as staffApi } from '../src/staff';
import {
  bodyOf,
  fakeEvent,
  MEMBER_ID,
  memberClaims,
  STAFF_ID,
  staffClaims,
} from './lib/fake-event';

describe('member API', () => {
  it('GET /me/ping answers the caller id', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', memberClaims()));
    expect(result.statusCode).toBe(200);
    expect(bodyOf(result)).toStrictEqual({ ok: true, userId: MEMBER_ID });
  });

  it('is open to staff too (staff can also be members)', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', staffClaims()));
    expect(result.statusCode).toBe(200);
  });

  it('answers 401 without a token', async () => {
    const result = await memberApi(fakeEvent('GET /me/ping', undefined));
    expect(result.statusCode).toBe(401);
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
