import { useEffect, useState, useCallback, useRef } from 'react';
import { AuthenticationResult } from '@azure/msal-browser';
import { msalInstance, loginRequest } from './auth/msalConfig';
import { AuthState, Policy } from './types';
import AuthResult from './components/AuthResult';
import WhatIfPanel from './components/WhatIfPanel';
import LogPoller from './components/LogPoller';

type WhatIfStatus = 'idle' | 'loading' | 'loaded' | 'error';

interface WhatIfState {
  status: WhatIfStatus;
  policies: Policy[];
  error?: string;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [whatIfState, setWhatIfState] = useState<WhatIfState>({ status: 'idle', policies: [] });
  const [authCompletedAt, setAuthCompletedAt] = useState<string | null>(null);
  const whatIfFiredRef = useRef(false);

  const fireWhatIf = useCallback(async (upn: string) => {
    if (whatIfFiredRef.current) return;
    whatIfFiredRef.current = true;
    setWhatIfState({ status: 'loading', policies: [] });
    try {
      const res = await fetch(`/api/whatif?${new URLSearchParams({ upn })}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setWhatIfState({ status: 'loaded', policies: data.policies ?? [] });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      setWhatIfState({ status: 'error', policies: [], error: msg });
    }
  }, []);

  useEffect(() => {
    msalInstance.initialize().then(() => {
      msalInstance
        .handleRedirectPromise()
        .then((result: AuthenticationResult | null) => {
          if (result?.account) {
            const upn = result.account.username;
            const now = new Date().toISOString();
            sessionStorage.setItem('cai_upn', upn);
            sessionStorage.setItem('cai_auth_completed_at', now);
            setAuthState({
              upn,
              displayName: result.account.name ?? upn,
              authenticated: true,
              timestamp: now,
              status: 'success'
            });
            setAuthCompletedAt(now);
            fireWhatIf(upn);
          } else {
            const accounts = msalInstance.getAllAccounts();
            const storedUpn = sessionStorage.getItem('cai_upn');
            const storedAt = sessionStorage.getItem('cai_auth_completed_at');

            if (accounts.length > 0 && storedAt) {
              const upn = accounts[0].username;
              setAuthState({
                upn,
                displayName: accounts[0].name ?? upn,
                authenticated: true,
                timestamp: storedAt,
                status: 'success'
              });
              setAuthCompletedAt(storedAt);
              fireWhatIf(upn);
            } else if (storedUpn) {
              fireWhatIf(storedUpn);
            }
          }
        })
        .catch((e: unknown) => {
          const err = e as { errorCode?: string; errorMessage?: string };
          setAuthState({
            upn: '',
            displayName: '',
            authenticated: false,
            timestamp: new Date().toISOString(),
            status: 'error',
            errorCode: err.errorCode,
            errorDescription: err.errorMessage
          });
        })
        .finally(() => setReady(true));
    });
  }, [fireWhatIf]);

  const handleSignIn = useCallback(() => {
    msalInstance.loginRedirect(loginRequest);
  }, []);

  const appId = import.meta.env.VITE_CLIENT_ID as string;
  const upn = authState?.upn ?? sessionStorage.getItem('cai_upn') ?? '';

  if (!ready) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          color: 'var(--text-muted)',
          fontFamily: 'var(--font-mono)',
          fontSize: 13
        }}
      >
        Initializing...
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: '28px 16px' }}>
      <header style={{ marginBottom: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            style={{
              display: 'inline-block',
              width: 9,
              height: 9,
              borderRadius: '50%',
              background: authState?.authenticated ? 'var(--green)' : 'var(--gray)',
              boxShadow: authState?.authenticated ? '0 0 6px var(--green)' : 'none',
              flexShrink: 0
            }}
          />
          <h1
            style={{
              fontSize: 17,
              fontWeight: 600,
              letterSpacing: '-0.02em',
              color: 'var(--text)'
            }}
          >
            Conditional Access Inspector
          </h1>
        </div>
        <p
          style={{
            color: 'var(--text-muted)',
            fontSize: 12,
            marginTop: 4,
            marginLeft: 19,
            fontFamily: 'var(--font-mono)'
          }}
        >
          real-auth ca policy test harness
        </p>
      </header>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <AuthResult authState={authState} onSignIn={handleSignIn} />
        <WhatIfPanel
          status={whatIfState.status}
          policies={whatIfState.policies}
          error={whatIfState.error}
        />
        {authCompletedAt && upn && (
          <LogPoller
            authCompletedAt={authCompletedAt}
            upn={upn}
            appId={appId}
            whatIfPolicies={whatIfState.policies}
          />
        )}
      </div>
    </div>
  );
}
