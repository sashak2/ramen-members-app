// The Card tab. TEMPORARY (M6.2): it still shows the connection check from
// M5.3 (GET /me/ping). M6.3 replaces it with the stamp card (screens 2a–2f)
// from GET /me/card.
import { useEffect, useState } from 'react';
import { ApiError, pingMe } from '../api';
import type { WebAppConfig } from '../config';
import { BrandHeader } from './BrandHeader';

interface Props {
  config: WebAppConfig;
  token: () => Promise<string>;
  fetchFn: typeof fetch;
}

type ApiCheck = 'checking' | 'ok' | 'failed';

export function CardTab({ config, token, fetchFn }: Props) {
  const [apiCheck, setApiCheck] = useState<ApiCheck>('checking');

  useEffect(() => {
    let active = true;
    token()
      .then((value) => pingMe(config, value, fetchFn))
      .then(
        () => active && setApiCheck('ok'),
        (error: unknown) => {
          // Status only: never log the token.
          console.error(
            error instanceof ApiError ? error.message : 'API check failed',
          );
          if (active) setApiCheck('failed');
        },
      );
    return () => {
      active = false;
    };
  }, [config, token, fetchFn]);

  return (
    <>
      <BrandHeader />
      <section className="panel">
        <p role="status" className="note">
          {apiCheck === 'checking' && 'Checking the connection…'}
          {apiCheck === 'ok' && 'Connected to the members API.'}
          {apiCheck === 'failed' &&
            'Could not reach the members API. Try again later.'}
        </p>
        <p className="note">Your stamp card comes in the next step.</p>
      </section>
    </>
  );
}
