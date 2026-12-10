import { useEffect, useState } from 'react';
import { loadWebAppConfig, WebAppConfig } from './config';

// What the app knows about its settings right now. A "discriminated union"
// (like the domain code's results): "status" says which of the three it is,
// and TypeScript only lets us read "config" when the status is 'ready'.
type ConfigState =
  | { status: 'loading' }
  | { status: 'ready'; config: WebAppConfig }
  | { status: 'error' };

export function App() {
  // useState keeps a value between renders; calling setState re-renders the app.
  const [state, setState] = useState<ConfigState>({ status: 'loading' });

  // useEffect runs after the first render: a good place to start a download.
  useEffect(() => {
    // In development React's StrictMode runs effects twice on purpose; the
    // "active" flag makes sure an old run can't set the state after cleanup.
    let active = true;
    loadWebAppConfig()
      .then((config) => {
        if (active) setState({ status: 'ready', config });
      })
      .catch((error: unknown) => {
        // The details go to the browser console only (they hold no personal data).
        console.error(error);
        if (active) setState({ status: 'error' });
      });
    // The function we return is the "cleanup": React calls it when the
    // component goes away (or before the effect runs again).
    return () => {
      active = false;
    };
  }, []); // [] = run once, not after every render

  if (state.status === 'loading') {
    return (
      <main>
        <p>Loading…</p>
      </main>
    );
  }

  if (state.status === 'error') {
    return (
      <main>
        <h1>Ramen Shop</h1>
        <p role="alert">
          The app can't start right now. Please try again later.
        </p>
      </main>
    );
  }

  return (
    <main>
      <h1>Hello from Ramen Shop 🍜</h1>
      <p>Members app: coming soon.</p>
      <p className="note">
        Demo app{state.config.stage === 'dev' ? ' (dev)' : ''}: test data only.
      </p>
    </main>
  );
}
