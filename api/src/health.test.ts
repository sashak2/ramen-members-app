import { describe, expect, it } from 'vitest';
import { handler, hasBcPermanentTime } from './health';

describe('GET /health', () => {
  it('answers 200 with status ok, the stage and the time zone check', async () => {
    process.env.STAGE = 'test';
    const result = await handler();

    expect(result).toMatchObject({ statusCode: 200 });
    expect(JSON.parse((result as { body: string }).body)).toStrictEqual({
      status: 'ok',
      stage: 'test',
      tzData: process.versions.tz,
      bcPermanentTime: true, // this Node has time zone data 2026b+ (M3.1)
    });
  });
});

describe('hasBcPermanentTime', () => {
  // Fixed-offset zones stand in for old and new time zone data. ("Etc/GMT+8"
  // means UTC-8: the sign is reversed in these names, an old POSIX rule.)
  it.each([
    ['America/Vancouver on this Node (2026b+)', 'America/Vancouver', true],
    ['UTC-7 (the new BC rule)', 'Etc/GMT+7', true],
    ['UTC-8 (BC winter with old data)', 'Etc/GMT+8', false],
  ])('%s → %s', (_name, zone, expected) => {
    expect(hasBcPermanentTime(zone)).toBe(expected);
  });
});
