import type { JSX } from 'react';
import { Policy } from '../types';

interface Props {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  policies: Policy[];
  error?: string;
}

function resultBadge(result: string): JSX.Element {
  switch (result) {
    case 'success':
    case 'notApplied':
      return <span className="badge badge-green">success</span>;
    case 'failure':
      return <span className="badge badge-red">failure</span>;
    case 'reportOnlySuccess':
      return <span className="badge badge-amber">report-only ✓</span>;
    case 'reportOnlyFailure':
      return <span className="badge badge-amber">report-only ✗</span>;
    case 'reportOnlyNotApplied':
      return <span className="badge badge-gray">report-only —</span>;
    default:
      return <span className="badge badge-gray">{result || 'unknown'}</span>;
  }
}

function SkeletonRow({ width }: { width: string }) {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '2fr 100px 140px 140px',
        gap: 12,
        alignItems: 'center',
        padding: '10px 0',
        borderBottom: '1px solid var(--border)'
      }}
    >
      <div className="skeleton" style={{ height: 14, width, borderRadius: 3 }} />
      <div className="skeleton" style={{ height: 20, width: 70, borderRadius: 3 }} />
      <div className="skeleton" style={{ height: 12, width: '80%', borderRadius: 3 }} />
      <div className="skeleton" style={{ height: 12, width: '60%', borderRadius: 3 }} />
    </div>
  );
}

function ControlsList({ controls }: { controls: string[] }) {
  if (!controls || controls.length === 0) {
    return <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>—</span>;
  }
  return (
    <span
      style={{
        fontFamily: 'var(--font-mono)',
        fontSize: 11,
        color: 'var(--text-muted)',
        lineHeight: 1.5
      }}
    >
      {controls.join(', ')}
    </span>
  );
}

export default function WhatIfPanel({ status, policies, error }: Props) {
  return (
    <div className="card">
      {/* Header */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
          <span className="section-label">Phase 2 — What-If Analysis (Simulated)</span>
          {status === 'loading' && (
            <span
              className="pulse"
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: 'var(--blue)',
                flexShrink: 0
              }}
            />
          )}
          {status === 'loaded' && (
            <span className="badge badge-blue">
              {policies.length} {policies.length === 1 ? 'policy' : 'policies'}
            </span>
          )}
        </div>
        <p
          style={{
            fontSize: 11,
            color: 'var(--text-muted)',
            fontFamily: 'var(--font-mono)',
            lineHeight: 1.5
          }}
        >
          Predicted CA policy outcomes · simulated at page load · may not reflect runtime conditions
        </p>
      </div>

      {/* Idle */}
      {status === 'idle' && (
        <div
          style={{
            padding: '20px 0',
            textAlign: 'center',
            color: 'var(--text-muted)',
            fontFamily: 'var(--font-mono)',
            fontSize: 12
          }}
        >
          Awaiting sign-in to run simulation...
        </div>
      )}

      {/* Loading — skeleton rows */}
      {status === 'loading' && (
        <div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: '2fr 100px 140px 140px',
              gap: 12,
              padding: '6px 0 8px',
              borderBottom: '1px solid var(--border)'
            }}
          >
            {['Policy', 'Result', 'Grant Controls', 'Session Controls'].map(h => (
              <span
                key={h}
                style={{
                  fontSize: 10,
                  fontFamily: 'var(--font-mono)',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  color: 'var(--text-muted)'
                }}
              >
                {h}
              </span>
            ))}
          </div>
          <SkeletonRow width="70%" />
          <SkeletonRow width="55%" />
          <SkeletonRow width="82%" />
        </div>
      )}

      {/* Error */}
      {status === 'error' && (
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            background: 'var(--amber-bg)',
            border: '1px solid var(--amber-border)',
            borderRadius: 'var(--radius-sm)',
            padding: '10px 14px'
          }}
        >
          <span className="badge badge-amber" style={{ flexShrink: 0, marginTop: 1 }}>
            warning
          </span>
          <span
            style={{
              fontSize: 12,
              color: 'var(--text)',
              fontFamily: 'var(--font-mono)',
              lineHeight: 1.5
            }}
          >
            {error ?? 'What-If simulation failed. The backend may be unavailable.'}
          </span>
        </div>
      )}

      {/* Loaded — empty */}
      {status === 'loaded' && policies.length === 0 && (
        <div
          style={{
            padding: '20px 0',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 6,
            textAlign: 'center'
          }}
        >
          <span className="badge badge-gray">No applicable policies</span>
          <p
            style={{
              fontSize: 11,
              color: 'var(--text-muted)',
              maxWidth: 420,
              lineHeight: 1.6
            }}
          >
            No CA policies matched this user/app combination in simulation. This may mean
            CA policies don't target this application, or the user is excluded from all
            applicable policies.
          </p>
        </div>
      )}

      {/* Loaded — policy table */}
      {status === 'loaded' && policies.length > 0 && (
        <div className="fade-in" style={{ overflowX: 'auto' }}>
          <table
            style={{
              width: '100%',
              borderCollapse: 'collapse',
              minWidth: 500
            }}
          >
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {['Policy', 'Result', 'Grant Controls', 'Session Controls'].map(h => (
                  <th
                    key={h}
                    style={{
                      padding: '6px 8px 8px 0',
                      fontSize: 10,
                      fontFamily: 'var(--font-mono)',
                      letterSpacing: '0.08em',
                      textTransform: 'uppercase',
                      color: 'var(--text-muted)',
                      fontWeight: 500
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {policies.map((policy, idx) => (
                <tr
                  key={policy.id}
                  style={{
                    borderBottom:
                      idx < policies.length - 1 ? '1px solid var(--border)' : 'none'
                  }}
                >
                  {/* Policy name */}
                  <td style={{ padding: '10px 8px 10px 0', verticalAlign: 'middle' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span
                        style={{
                          fontSize: 13,
                          color: 'var(--text)',
                          lineHeight: 1.4
                        }}
                      >
                        {policy.displayName}
                      </span>
                      <span
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontSize: 10,
                          color: 'var(--text-muted)'
                        }}
                      >
                        {policy.id}
                      </span>
                    </div>
                  </td>

                  {/* Result badge */}
                  <td style={{ padding: '10px 8px 10px 0', verticalAlign: 'middle' }}>
                    {resultBadge(policy.result)}
                  </td>

                  {/* Grant controls */}
                  <td style={{ padding: '10px 8px 10px 0', verticalAlign: 'middle' }}>
                    <ControlsList controls={policy.enforcedGrantControls} />
                  </td>

                  {/* Session controls */}
                  <td style={{ padding: '10px 0 10px 0', verticalAlign: 'middle' }}>
                    <ControlsList controls={policy.enforcedSessionControls} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
