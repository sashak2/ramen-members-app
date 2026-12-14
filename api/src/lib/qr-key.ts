// Gets the QR signing key from AWS Secrets Manager (M7.2).
//
// The key is a 64-character random text that CloudFormation generated when
// the secret was created: it is not in our code, in GitHub, in the template
// or in the Lambda settings. The function only gets the secret's ARN (its
// address) in the QR_KEY_SECRET_ARN setting, and its role may read only that
// one secret.
//
// Asking Secrets Manager on every request would be slow and cost a little
// (USD 0.05 per 10,000 calls), so the key is kept in the Lambda's memory for
// 5 minutes. If someone puts a new key in the secret, every function uses it
// within 5 minutes; the member's QR code refreshes every 30 s anyway.
//
// Same "ports and adapters" idea as store.ts: `ReadSecret` is the port,
// `secretsManagerReader` the only part that talks to AWS. Tests pass a fake.

import {
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { qrKeyFromSecret, type QrKey } from './qr-token';

/** Reads a secret's text by its ARN. */
export type ReadSecret = (secretId: string) => Promise<string>;

/** How long a key is reused before it's read again: 5 minutes. */
export const QR_KEY_CACHE_MS = 5 * 60 * 1000;

/** The secret's ARN from the Lambda's settings (CDK sets it). */
export function qrKeySecretArn(): string {
  const arn = process.env.QR_KEY_SECRET_ARN;
  if (!arn) throw new Error('QR_KEY_SECRET_ARN is not set');
  return arn;
}

/** The real adapter: one GetSecretValue call. */
export function secretsManagerReader(client: SecretsManagerClient): ReadSecret {
  return async (secretId) => {
    const answer = await client.send(
      new GetSecretValueCommand({ SecretId: secretId }),
    );
    // A secret can hold text or binary data; ours is always text.
    if (typeof answer.SecretString !== 'string') {
      throw new Error('The QR key secret has no text value');
    }
    return answer.SecretString;
  };
}

/**
 * Returns a function that gives the key, reading the secret at most once
 * every 5 minutes. `nowMs` is the clock in milliseconds (tests pass a fake).
 * If two requests arrive while the key is being read, both wait for the
 * same read instead of reading twice. A failed read is not remembered: the
 * next request tries again.
 */
export function cachedQrKey(
  secretId: string,
  readSecret: ReadSecret,
  nowMs: () => number = Date.now,
): () => Promise<QrKey> {
  let key: QrKey | undefined;
  let loadedAt = 0;
  let loading: Promise<QrKey> | undefined;

  return async () => {
    if (key && nowMs() - loadedAt < QR_KEY_CACHE_MS) return key;
    // `??=` starts a read only if none is running yet.
    loading ??= readSecret(secretId)
      .then((text) => {
        key = qrKeyFromSecret(text); // checks the length
        loadedAt = nowMs();
        return key;
      })
      .finally(() => {
        loading = undefined; // done (or failed): the next call may read again
      });
    return loading;
  };
}

/**
 * The real key for a Lambda function: read from Secrets Manager on first
 * use, then cached as above. A function, not a value, so QR_KEY_SECRET_ARN
 * is read only when a request needs the key (tests and a file that only
 * imports the handler don't need it). `async`: a missing setting becomes a
 * rejected Promise (500 from the handler), never a crash while loading.
 * Used by the member API (signs codes) and, since M9.2, the staff API
 * (checks them), so both read the key the same way.
 */
export function lazyQrKey(): () => Promise<QrKey> {
  let getKey: (() => Promise<QrKey>) | undefined;
  return async () => {
    getKey ??= cachedQrKey(
      qrKeySecretArn(),
      secretsManagerReader(new SecretsManagerClient({})),
    );
    return getKey();
  };
}
