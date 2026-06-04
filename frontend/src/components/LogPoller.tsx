import { useEffect, useRef, useState, useCallback } from 'react';
import type { JSX } from 'react';
import { Policy, SignInResult } from '../types';

interface Props {
  authCompletedAt: string;
  upn: string;
  appId: string;
  whatIfPolicies: Policy[];
}

type PollPhase = 'waiting' | 'polling' | 'found' | 'timeout';

const FIRST_POLL_DELAY_MS = 180_000;  // 3 minutes
const RETRY_INTERVAL_MS   =  60_000;  // 60 seconds
const MAX_ATTEMPTS        =       6;

const ENTRA_SIGNIN_URL =
  'https://entra.microsoft.com/#view/Microsoft_AAD_IAM/SignInEventsV3';

// ── helpers ────────────────────────────────────────────────────────────────

function formatCountdown(ms: number): string {
  if (ms <= 0) return '0:00';
  const totalSec = Math.ceil(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function statusBadge(status: SignInResult['status']): JSX.Element {
  switch (status) {
    case 'success':
      return <span className="badge badge-green">success</span>;
    case 'failure':
      return <span className="badge badge-red">failure</span>;
    case 'interrupted':
      return <span className="badge badge-amber">interrupted</span>;
    case 'pending':
      return <span className="badge badge-gray">pending</span>;
    default:
      return <span className="badge badge-gray">{status}</span>;
  }
}

function resultBadge(result: string, small = false): JSX.Element {
  const style = small ? { fontSize: 10, padding: '1px 5px' } : {};
  switch (result) {
    case 'success':
    case 'notApplied':
      return <span className="badge badge-green" style={style}>success</span>;
    case 'failure':
      return <span className="badge badge-red" style={style}>failure</span>;
    case 'reportOnlySuccess':
      return <span className="badge badge-amber" style={style}>report-only ✓</span>;
    case 'reportOnlyFailure':
      return <span className="badge badge-amber" style={style}>report-only ✗</span>;
    case 'reportOnlyNotApplied':
      return <span className="badge badge-gray" style={style}>report-only —</span>;
    default:
      return <span className="badge badge-gray" style={style}>{result || 'unknown'}</span>;
  }
}

function complianceBadge(value: boolean | undefined, label: string): JSX.Element | null {
  if (value === undefined || value === null) return null;
  return value
    ? <span className="badge badge-green">{label}</span>
    : <span className="badge badge-red">not {label}</span>;
}

function SkeletonRows({ count }: { count: number }) {
  const widths = ['65%', '80%', '55%', '72%', '88%', '60%'];
  return (
    <div>
      {Array.from({ length: count }).map((_, i) => (
        <div
          key={i}
          style={{
            display: 'grid',
            gridTemplateColumns: '2fr 100px 100px 80px',
            gap: 12,
            alignItems: 'center',
            padding: '10px 0',
            borderBottom: i < count - 1 ? '1px solid var(--border)' : 'none'
          }}
        >
          <div
            className="skeleton"
            style={{ height: 13, width: widths[i % widths.length], borderRadius: 3 }}
          />
          <div className="skeleton" style={{ height: 20, width: 70, borderRadius: 3 }} />
          <div className="skeleton" style={{ height: 20, width: 70, borderRadius: 3 }} />
          <div className="skeleton" style={{ height: 18, width: 55, borderRadius: 3 }} />
        </div>
      ))}
    </div>
  );
}

function DeepLink({ upn }: { upn: string }) {
  return (
    <div style={{ marginTop: 14 }}>
      <a
        href={ENTRA_SIGNIN_URL}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '7px 14px',
          background: 'transparent',
          border: '1px solid var(--border)',
          borderRadius: 'var(--radius-sm)',
          color: 'var(--blue)',
          fontFamily: 'var(--font-mono)',
          fontSize: 11,
          textDecoration: 'none',
          transition: 'border-color 0.15s ease, background 0.15s ease'
        }}
        onMouseEnter={e => {
          (e.currentTarget as HTMLAnchorElement).style.borderColor = 'var(--blue-border)';
          (e.currentTarget as HTMLAnchorElement).style.background = 'var(--blue-bg)';
        }}
        onMouseLeave={e => {
          (e.currentTarget as HTMLAnchorElement).style.borderColor = 'var(--border)';
          (e.currentTarget as HTMLAnchorElement).style.background = 'transparent';
        }}
      >
        View in Entra Sign-In Logs ↗
      </a>
      <p
        style={{
          marginTop: 6,
          fontSize: 11,
          color: 'var(--text-muted)',
          fontFamily: 'var(--font-mono)',
          lineHeight: 1.5
        }}
      >
        Filter by: User = {upn} · Application = Conditional Access Inspector · Time = Last
        30 minutes
      </p>
    </div>
  );
}

// ── Policy comparison table ────────────────────────────────────────────────

interface PolicyRowData {
  id: string;
  displayName: string;
  actualResult: string;
  predictedResult: string | null;
  matchState: 'match' | 'diverged' | 'unexpected' | 'not-in-log';
}

function buildComparisonRows(
  logPolicies: Policy[],
  whatIfPolicies: Policy[]
): PolicyRowData[] {
  const whatIfMap = new Map(whatIfPolicies.map(p => [p.id, p]));
  const logMap    = new Map(logPolicies.map(p => [p.id, p]));

  const rows: PolicyRowData[] = [];

  // Policies that appeared in the sign-in log
  for (const lp of logPolicies) {
    const wi = whatIfMap.get(lp.id);
    if (wi) {
      rows.push({
        id: lp.id,
        displayName: lp.displayName || wi.displayName,
        actualResult: lp.result,
        predictedResult: wi.result,
        matchState: lp.result === wi.result ? 'match' : 'diverged'
      });
    } else {
      rows.push({
        id: lp.id,
        displayName: lp.displayName,
        actualResult: lp.result,
        predictedResult: null,
        matchState: 'unexpected'
      });
    }
  }

  // What-If policies that did NOT appear in the log
  for (const wp of whatIfPolicies) {
    if (!logMap.has(wp.id)) {
      rows.push({
        id: wp.id,
        displayName: wp.displayName,
        actualResult: '',
        predictedResult: wp.result,
        matchState: 'not-in-log'
      });
    }
  }

  return rows;
}

function MatchCell({ state, actual, predicted }: {
  state: PolicyRowData['matchState'];
  actual: string;
  predicted: string | null;
}) {
  switch (state) {
    case 'match':
      return (
        <span style={{ color: 'var(--green)', fontFamily: 'var(--font-mono)', fontSize: 12 }}>
          ✓ Match
        </span>
      );
    case 'diverged':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <span className="badge badge-amber" style={{ fontSize: 10 }}>⚠ Diverged</span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            actual: {actual}
          </span>
          <span style={{ fontSize: 10, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            predicted: {predicted}
          </span>
        </div>
      );
    case 'unexpected':
      return <span className="badge badge-amber" style={{ fontSize: 10 }}>Unexpected</span>;
    case 'not-in-log':
      return <span className="badge badge-gray" style={{ fontSize: 10 }}>Not in log</span>;
  }
}

function PolicyComparisonTable({
  logPolicies,
  whatIfPolicies
}: {
  logPolicies: Policy[];
  whatIfPolicies: Policy[];
}) {
  const rows = buildComparisonRows(logPolicies, whatIfPolicies);

  if (rows.length === 0) {
    return (
      <p style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic', padding: '8px 0' }}>
        No CA policy data in sign-in log.
      </p>
    );
  }

  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 520 }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--border)' }}>
            {['Policy', 'Actual Result', 'Predicted (What-If)', 'Match'].map(h => (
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
          {rows.map((row, idx) => (
            <tr
              key={row.id}
              style={{
                borderBottom: idx < rows.length - 1 ? '1px solid var(--border)' : 'none',
                opacity: row.matchState === 'not-in-log' ? 0.6 : 1
              }}
            >
              <td style={{ padding: '9px 8px 9px 0', verticalAlign: 'top' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <span style={{ fontSize: 12, color: 'var(--text)', lineHeight: 1.4 }}>
                    {row.displayName}
                  </span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    {row.id}
                  </span>
                </div>
              </td>
              <td style={{ padding: '9px 8px 9px 0', verticalAlign: 'top' }}>
                {row.actualResult
                  ? resultBadge(row.actualResult, true)
                  : <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>—</span>}
              </td>
              <td style={{ padding: '9px 8px 9px 0', verticalAlign: 'top' }}>
                {row.predictedResult !== null
                  ? resultBadge(row.predictedResult, true)
                  : <span style={{ color: 'var(--text-muted)', fontSize: 11 }}>—</span>}
              </td>
              <td style={{ padding: '9px 0 9px 0', verticalAlign: 'top' }}>
                <MatchCell
                  state={row.matchState}
                  actual={row.actualResult}
                  predicted={row.predictedResult}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────

export default function LogPoller({ authCompletedAt, upn, appId, whatIfPolicies }: Props) {
  const [phase, setPhase]               = useState<PollPhase>('waiting');
  const [countdown, setCountdown]       = useState<number>(0);
  const [result, setResult]             = useState<SignInResult | null>(null);
  const [attemptDisplay, setAttemptDisplay] = useState(0);

  const attemptCountRef   = useRef(0);
  const countdownTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pollTimerRef      = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef        = useRef(true);

  // Keep latest props in a ref so timer callbacks never go stale
  const propsRef = useRef({ upn, authCompletedAt, appId });
  useEffect(() => { propsRef.current = { upn, authCompletedAt, appId }; }, [upn, authCompletedAt, appId]);

  const clearAllTimers = useCallback(() => {
    if (countdownTimerRef.current !== null) {
      clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  // scheduleNextPoll is stored in a ref so the setTimeout callback can call
  // the latest version without a stale-closure dependency cycle.
  const scheduleNextPollRef = useRef<() => void>(() => { /* placeholder */ });

  // Fetches once; returns true if sign-in log was found.
  const doFetch = useCallback(async (): Promise<boolean> => {
    if (!mountedRef.current) return false;
    setPhase('polling');
    try {
      const { upn: u, authCompletedAt: after, appId: app } = propsRef.current;
      const params = new URLSearchParams({ upn: u, after, appId: app });
      const res = await fetch(`/api/signin-result?${params}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: SignInResult = await res.json();
      if (mountedRef.current) {
        setResult(data);
        setPhase('found');
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  // Wire up scheduleNextPoll into the ref after doFetch is stable
  useEffect(() => {
    scheduleNextPollRef.current = () => {
      if (!mountedRef.current) return;
      if (attemptCountRef.current >= MAX_ATTEMPTS) {
        setPhase('timeout');
        return;
      }

      // Countdown display for next retry
      let remaining = RETRY_INTERVAL_MS;
      setCountdown(remaining);

      countdownTimerRef.current = setInterval(() => {
        remaining -= 1000;
        if (!mountedRef.current) return;
        setCountdown(Math.max(0, remaining));
      }, 1000);

      pollTimerRef.current = setTimeout(async () => {
        if (countdownTimerRef.current !== null) {
          clearInterval(countdownTimerRef.current);
          countdownTimerRef.current = null;
        }
        if (!mountedRef.current) return;

        attemptCountRef.current += 1;
        setAttemptDisplay(attemptCountRef.current);
        const found = await doFetch();
        if (!found && mountedRef.current) {
          scheduleNextPollRef.current();
        }
      }, RETRY_INTERVAL_MS);
    };
  }, [doFetch]);

  const startPolling = useCallback(() => {
    attemptCountRef.current = 1;
    setAttemptDisplay(1);
    doFetch().then(found => {
      if (!found && mountedRef.current) {
        scheduleNextPollRef.current();
      }
    });
  }, [doFetch]);

  const handleRetry = useCallback(() => {
    clearAllTimers();
    attemptCountRef.current = 0;
    setAttemptDisplay(0);
    setPhase('polling');
    doFetch().then(found => {
      if (!found && mountedRef.current) {
        scheduleNextPollRef.current();
      }
    });
  }, [clearAllTimers, doFetch]);

  useEffect(() => {
    mountedRef.current = true;

    const completedAt = new Date(authCompletedAt).getTime();
    const now         = Date.now();
    const elapsed     = now - completedAt;
    const delay       = Math.max(0, FIRST_POLL_DELAY_MS - elapsed);

    let remaining = delay;
    setCountdown(remaining);

    // Countdown tick toward first poll
    countdownTimerRef.current = setInterval(() => {
      remaining -= 1000;
      if (!mountedRef.current) return;
      setCountdown(Math.max(0, remaining));
    }, 1000);

    // First poll fires after computed delay
    pollTimerRef.current = setTimeout(() => {
      if (countdownTimerRef.current !== null) {
        clearInterval(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
      if (!mountedRef.current) return;
      startPolling();
    }, delay);

    return () => {
      mountedRef.current = false;
      clearAllTimers();
    };
  // authCompletedAt is stable (set once on MSAL redirect); startPolling/clearAllTimers
  // are stable useCallbacks — this effect runs once on mount only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const skeletonCount = whatIfPolicies.length > 0 ? whatIfPolicies.length : 3;

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="card">
      {/* Section header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="section-label">Phase 3 — Sign-In Log Correlation</span>
          {phase === 'polling' && (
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
          {phase === 'found' && (
            <span className="badge badge-green">logs retrieved</span>
          )}
          {phase === 'timeout' && (
            <span className="badge badge-amber">timed out</span>
          )}
        </div>

        {/* Attempt counter */}
        {(phase === 'waiting' || phase === 'polling') && attemptDisplay > 0 && (
          <span
            style={{
              fontSize: 10,
              fontFamily: 'var(--font-mono)',
              color: 'var(--text-muted)'
            }}
          >
            attempt {attemptDisplay}/{MAX_ATTEMPTS}
          </span>
        )}
      </div>

      {/* Info notice */}
      {(phase === 'waiting' || phase === 'polling') && (
        <div
          style={{
            background: 'var(--blue-bg)',
            border: '1px solid var(--blue-border)',
            borderRadius: 'var(--radius-sm)',
            padding: '10px 14px',
            marginBottom: 16,
            display: 'flex',
            alignItems: 'flex-start',
            gap: 8
          }}
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 16 16"
            fill="var(--blue)"
            style={{ flexShrink: 0, marginTop: 1 }}
          >
            <path d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm0 1.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM7.25 7.25h1.5v4.5h-1.5v-4.5zm0-2.5h1.5v1.5h-1.5V4.75z" />
          </svg>
          <span style={{ fontSize: 12, color: 'var(--text)', lineHeight: 1.6 }}>
            CA sign-in logs typically appear 5–10 minutes after authentication. Stay on
            this page to retrieve results automatically.
          </span>
        </div>
      )}

      {/* Waiting phase — countdown + skeletons */}
      {phase === 'waiting' && (
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 16,
              padding: '8px 12px',
              background: 'var(--surface-2)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border)'
            }}
          >
            <svg
              width="12"
              height="12"
              viewBox="0 0 16 16"
              fill="var(--text-muted)"
              style={{ flexShrink: 0 }}
            >
              <path d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm.75 3.5h-1.5v5l3.5 2.1.75-1.26-2.75-1.64V4.5z" />
            </svg>
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              Next check in{' '}
              <span style={{ color: 'var(--text)', fontWeight: 600 }}>
                {formatCountdown(countdown)}
              </span>
            </span>
          </div>
          <SkeletonRows count={skeletonCount} />
          <DeepLink upn={upn} />
        </div>
      )}

      {/* Polling phase — spinner message + skeletons */}
      {phase === 'polling' && (
        <div>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              marginBottom: 16,
              padding: '8px 12px',
              background: 'var(--surface-2)',
              borderRadius: 'var(--radius-sm)',
              border: '1px solid var(--border)'
            }}
          >
            <span
              className="pulse"
              style={{
                display: 'inline-block',
                width: 7,
                height: 7,
                borderRadius: '50%',
                background: 'var(--blue)',
                flexShrink: 0
              }}
            />
            <span style={{ fontSize: 12, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
              Checking sign-in logs...
            </span>
          </div>
          <SkeletonRows count={skeletonCount} />
          <DeepLink upn={upn} />
        </div>
      )}

      {/* Timeout state */}
      {phase === 'timeout' && (
        <div>
          <div
            style={{
              background: 'var(--amber-bg)',
              border: '1px solid var(--amber-border)',
              borderRadius: 'var(--radius-sm)',
              padding: '12px 14px',
              marginBottom: 14
            }}
          >
            <p style={{ fontSize: 12, color: 'var(--text)', lineHeight: 1.6 }}>
              Sign-in logs not yet available after 12 minutes. The log may still appear
              — check Entra directly.
            </p>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <button
              onClick={handleRetry}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 14px',
                background: 'transparent',
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text)',
                fontFamily: 'var(--font-mono)',
                fontSize: 11,
                cursor: 'pointer',
                transition: 'border-color 0.15s ease, background 0.15s ease'
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--text-muted)';
                (e.currentTarget as HTMLButtonElement).style.background = 'var(--surface-2)';
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLButtonElement).style.borderColor = 'var(--border)';
                (e.currentTarget as HTMLButtonElement).style.background = 'transparent';
              }}
            >
              ↺ Retry
            </button>
          </div>
          <DeepLink upn={upn} />
        </div>
      )}

      {/* Found state — full result */}
      {phase === 'found' && result && (
        <div className="fade-in">
          {/* Sign-in summary row */}
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
              gap: 14,
              padding: '14px 0',
              borderBottom: '1px solid var(--border)',
              marginBottom: 18
            }}
          >
            {/* Status */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="section-label" style={{ fontSize: 9 }}>Sign-In Status</span>
              {statusBadge(result.status)}
            </div>

            {/* Timestamp */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="section-label" style={{ fontSize: 9 }}>Timestamp</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)' }}>
                {new Date(result.timestamp).toLocaleString(undefined, {
                  month: 'short', day: 'numeric',
                  hour: '2-digit', minute: '2-digit', second: '2-digit',
                  timeZoneName: 'short'
                })}
              </span>
            </div>

            {/* CA Status */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="section-label" style={{ fontSize: 9 }}>CA Status</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)' }}>
                {result.conditionalAccessStatus || '—'}
              </span>
            </div>

            {/* Client App */}
            {result.clientApp && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="section-label" style={{ fontSize: 9 }}>Client App</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)' }}>
                  {result.clientApp}
                </span>
              </div>
            )}

            {/* Location */}
            {(result.location.city || result.location.countryOrRegion || result.location.ip) && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="section-label" style={{ fontSize: 9 }}>Location</span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)' }}>
                  {[result.location.city, result.location.countryOrRegion]
                    .filter(Boolean).join(', ') || result.location.ip || '—'}
                </span>
                {result.location.ip && (result.location.city || result.location.countryOrRegion) && (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 10, color: 'var(--text-muted)' }}>
                    {result.location.ip}
                  </span>
                )}
              </div>
            )}
          </div>

          {/* Device info */}
          {result.device && (
            <div
              style={{
                marginBottom: 18,
                padding: '12px 14px',
                background: 'var(--surface-2)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--border)'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="section-label" style={{ fontSize: 9, marginRight: 4 }}>Device</span>

                {result.device.displayName && (
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)' }}>
                    {result.device.displayName}
                  </span>
                )}

                {complianceBadge(result.device.isCompliant, 'compliant')}
                {complianceBadge(result.device.isManaged, 'managed')}

                {result.device.trustType && (
                  <span className="badge badge-gray" style={{ fontSize: 10 }}>
                    {result.device.trustType}
                  </span>
                )}

                {!result.device.displayName &&
                  result.device.isCompliant === undefined &&
                  result.device.isManaged === undefined && (
                  <span style={{ fontSize: 11, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    No device info available — may be an unregistered device
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Policy comparison */}
          <div>
            <div style={{ marginBottom: 10 }}>
              <span className="section-label" style={{ fontSize: 9 }}>
                CA Policy Comparison · Actual vs. What-If Prediction
              </span>
            </div>
            <PolicyComparisonTable
              logPolicies={result.policies}
              whatIfPolicies={whatIfPolicies}
            />
          </div>

          {/* Error details if sign-in failed */}
          {result.status !== 'success' && result.errorCode && (
            <div
              style={{
                marginTop: 16,
                background: 'var(--red-bg)',
                border: '1px solid var(--red-border)',
                borderRadius: 'var(--radius-sm)',
                padding: '10px 14px'
              }}
            >
              <div style={{ marginBottom: 4 }}>
                <span className="section-label" style={{ fontSize: 9 }}>Error Code</span>
                <div style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--red)', marginTop: 2 }}>
                  {result.errorCode}
                </div>
              </div>
              {result.errorDescription && (
                <div>
                  <span className="section-label" style={{ fontSize: 9 }}>Description</span>
                  <div style={{ fontFamily: 'var(--font-mono)', fontSize: 11, color: 'var(--text)', marginTop: 2, lineHeight: 1.5 }}>
                    {result.errorDescription}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Deep link always visible when found */}
          <DeepLink upn={upn} />
        </div>
      )}
    </div>
  );
}
