import { AuthState } from '../types';

interface Props {
  authState: AuthState | null;
  onSignIn: () => void;
}

function DataRow({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      <span
        style={{
          fontSize: 10,
          fontFamily: 'var(--font-mono)',
          letterSpacing: '0.08em',
          textTransform: 'uppercase',
          color: 'var(--text-muted)'
        }}
      >
        {label}
      </span>
      <span
        style={{
          fontSize: mono ? 12 : 13,
          fontFamily: mono ? 'var(--font-mono)' : 'var(--font-sans)',
          color: 'var(--text)',
          wordBreak: 'break-all'
        }}
      >
        {value}
      </span>
    </div>
  );
}

export default function AuthResult({ authState, onSignIn }: Props) {
  const isAuthenticated = authState?.status === 'success';
  const isError = authState?.status === 'error' || authState?.status === 'blocked';

  return (
    <div className="card fade-in">
      {/* Section header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <span className="section-label">Phase 1 — Authentication Result</span>
        {isAuthenticated && (
          <span className="badge badge-green">
            <span
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--green)'
              }}
            />
            authenticated
          </span>
        )}
        {isError && (
          <span className="badge badge-red">
            <span
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--red)'
              }}
            />
            {authState?.status === 'blocked' ? 'blocked' : 'error'}
          </span>
        )}
      </div>

      {/* Unauthenticated state */}
      {!authState && (
        <div>
          <p
            style={{
              color: 'var(--text-muted)',
              fontSize: 13,
              lineHeight: 1.7,
              marginBottom: 22
            }}
          >
            Sign in to capture real CA policy evaluation against your device and session.
            This triggers a live authentication event — Conditional Access policies are
            evaluated against your actual identity, device compliance state, and network location.
          </p>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <button
              onClick={onSignIn}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 8,
                padding: '10px 28px',
                background: 'transparent',
                border: '1px solid var(--blue)',
                borderRadius: 'var(--radius)',
                color: 'var(--blue)',
                fontFamily: 'var(--font-mono)',
                fontSize: 13,
                fontWeight: 500,
                letterSpacing: '0.04em',
                cursor: 'pointer',
                transition: 'background 0.15s ease, box-shadow 0.15s ease'
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLButtonElement).style.background = 'var(--blue-bg)';
                (e.currentTarget as HTMLButtonElement).style.boxShadow = '0 0 12px rgba(88,166,255,0.2)';
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
                (e.currentTarget as HTMLButtonElement).style.boxShadow = 'none';
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <path d="M3.5 1.75a.25.25 0 0 1 .25-.25h3.5v3.5A1.75 1.75 0 0 0 9 6.75h3.5v7.5a.25.25 0 0 1-.25.25h-9a.25.25 0 0 1-.25-.25V1.75z" />
                <path d="M9.75 5.25H13l-3.25-3.5v3.5z" />
              </svg>
              Sign In to Test
            </button>
          </div>
        </div>
      )}

      {/* Error state */}
      {isError && authState && (
        <div>
          <div
            style={{
              background: 'var(--red-bg)',
              border: '1px solid var(--red-border)',
              borderRadius: 'var(--radius-sm)',
              padding: '12px 14px',
              marginBottom: 16
            }}
          >
            {authState.errorCode && (
              <div style={{ marginBottom: 6 }}>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Error Code
                </span>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--red)', marginTop: 2 }}>
                  {authState.errorCode}
                </div>
              </div>
            )}
            {authState.errorDescription && (
              <div>
                <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Description
                </span>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--text)', marginTop: 2, lineHeight: 1.5 }}>
                  {authState.errorDescription}
                </div>
              </div>
            )}
          </div>
          <button
            onClick={onSignIn}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--blue)',
              fontFamily: 'var(--font-mono)',
              fontSize: 12,
              cursor: 'pointer',
              padding: 0,
              textDecoration: 'underline'
            }}
          >
            Try again
          </button>
        </div>
      )}

      {/* Authenticated state */}
      {isAuthenticated && authState && (
        <div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              gap: '14px 24px',
              marginBottom: 18
            }}
          >
            <DataRow label="User Principal Name" value={authState.upn} mono />
            <DataRow label="Display Name" value={authState.displayName} />
            <DataRow
              label="Auth Timestamp"
              value={new Date(authState.timestamp).toLocaleString(undefined, {
                year: 'numeric',
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                timeZoneName: 'short'
              })}
              mono
            />
            <DataRow label="Auth Status" value="Interactive sign-in complete" />
          </div>

          <div
            style={{
              borderTop: '1px solid var(--border)',
              paddingTop: 12,
              display: 'flex',
              alignItems: 'center',
              gap: 6
            }}
          >
            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              Need to re-authenticate with different credentials?
            </span>
            <button
              onClick={onSignIn}
              style={{
                background: 'transparent',
                border: 'none',
                color: 'var(--blue)',
                fontFamily: 'var(--font-sans)',
                fontSize: 11,
                cursor: 'pointer',
                padding: 0,
                textDecoration: 'underline'
              }}
            >
              Sign In Again
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
