import { describe, expect, it } from 'vitest';
import { handler } from './health';

describe('GET /health', () => {
  it('answers 200 with status ok', async () => {
    process.env.STAGE = 'test';
    const result = await handler();

    expect(result).toMatchObject({ statusCode: 200 });
    expect(JSON.parse((result as { body: string }).body)).toEqual({
      status: 'ok',
      stage: 'test',
    });
  });
});
