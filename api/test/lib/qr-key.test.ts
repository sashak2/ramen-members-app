import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import {
  cachedQrKey,
  QR_KEY_CACHE_MS,
  qrKeySecretArn,
  secretsManagerReader,
} from '../../src/lib/qr-key';

const ARN =
  'arn:aws:secretsmanager:ca-central-1:111111111111:secret:QrKey-AbCdEf';
const SECRET = 'k'.repeat(64);
const NEW_SECRET = 'n'.repeat(64);

/** A fake Secrets Manager read that counts its calls. */
function fakeReader(...answers: Array<string | Error>) {
  const calls: string[] = [];
  const read = async (secretId: string) => {
    calls.push(secretId);
    const answer = answers[Math.min(calls.length, answers.length) - 1];
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { read, calls };
}

describe('cachedQrKey', () => {
  it('reads the secret once and reuses the key for 5 minutes', async () => {
    let now = 1_000_000;
    const { read, calls } = fakeReader(SECRET, NEW_SECRET);
    const getKey = cachedQrKey(ARN, read, () => now);

    const first = await getKey();
    now += QR_KEY_CACHE_MS - 1; // 1 ms before the 5 minutes are up
    const second = await getKey();

    expect(calls).toStrictEqual([ARN]);
    expect(second).toBe(first);
    expect(first.toString()).toBe(SECRET);
  });

  it('reads it again after 5 minutes (a new key is picked up)', async () => {
    let now = 1_000_000;
    const { read, calls } = fakeReader(SECRET, NEW_SECRET);
    const getKey = cachedQrKey(ARN, read, () => now);

    await getKey();
    now += QR_KEY_CACHE_MS;
    const key = await getKey();

    expect(calls).toHaveLength(2);
    expect(key.toString()).toBe(NEW_SECRET);
  });

  it('two requests at the same time share one read', async () => {
    const { read, calls } = fakeReader(SECRET);
    const getKey = cachedQrKey(ARN, read);
    const [a, b] = await Promise.all([getKey(), getKey()]);
    expect(calls).toHaveLength(1);
    expect(a).toBe(b);
  });

  it('does not remember a failed read: the next request tries again', async () => {
    const { read, calls } = fakeReader(new Error('throttled'), SECRET);
    const getKey = cachedQrKey(ARN, read);

    await expect(getKey()).rejects.toThrow('throttled');
    await expect(getKey()).resolves.toHaveLength(64);
    expect(calls).toHaveLength(2);
  });

  it('refuses a secret that is too short (and never caches it)', async () => {
    const { read, calls } = fakeReader('short', SECRET);
    const getKey = cachedQrKey(ARN, read);
    await expect(getKey()).rejects.toThrow('too short');
    await expect(getKey()).resolves.toHaveLength(64);
    expect(calls).toHaveLength(2);
  });
});

describe('secretsManagerReader', () => {
  // A fake client: `send` gets the command and returns a canned answer.
  function fakeClient(answer: object) {
    const send = vi.fn(async () => answer);
    return { client: { send } as unknown as SecretsManagerClient, send };
  }

  it('asks for the secret by its ARN and returns its text', async () => {
    const { client, send } = fakeClient({ SecretString: SECRET });
    await expect(secretsManagerReader(client)(ARN)).resolves.toBe(SECRET);
    expect(send).toHaveBeenCalledTimes(1);
    const [[command]] = send.mock.calls as unknown as [[{ input: object }]];
    expect(command.input).toStrictEqual({ SecretId: ARN });
  });

  it('refuses a secret without a text value', async () => {
    const { client } = fakeClient({ SecretBinary: new Uint8Array([1]) });
    await expect(secretsManagerReader(client)(ARN)).rejects.toThrow(
      'no text value',
    );
  });
});

describe('qrKeySecretArn', () => {
  afterEach(() => {
    delete process.env.QR_KEY_SECRET_ARN;
  });

  it('reads QR_KEY_SECRET_ARN', () => {
    process.env.QR_KEY_SECRET_ARN = ARN;
    expect(qrKeySecretArn()).toBe(ARN);
  });

  it('throws a clear error when it is missing', () => {
    delete process.env.QR_KEY_SECRET_ARN;
    expect(() => qrKeySecretArn()).toThrow('QR_KEY_SECRET_ARN is not set');
  });
});
