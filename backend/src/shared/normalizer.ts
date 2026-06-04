export interface NormalizedPolicy {
  id: string;
  displayName: string;
  result: string;
  enforcedGrantControls: string[];
  enforcedSessionControls: string[];
  state?: string;
}

export interface NormalizedSignInResult {
  status: 'success' | 'failure' | 'interrupted' | 'pending';
  errorCode?: string;
  errorDescription?: string;
  timestamp: string;
  user: { upn: string; displayName: string };
  device: {
    deviceId?: string;
    displayName?: string;
    isCompliant?: boolean;
    isManaged?: boolean;
    trustType?: string;
  };
  location: { city?: string; countryOrRegion?: string; ip?: string };
  clientApp?: string;
  conditionalAccessStatus: string;
  policies: NormalizedPolicy[];
}

const FILTERED_RESULTS = new Set(['notApplied', 'notEnabled']);

export function normalizeWhatIfPolicies(policies: any[]): NormalizedPolicy[] {
  return (policies ?? [])
    .filter((p: any) => !FILTERED_RESULTS.has(p.value))
    .map((p: any) => ({
      id: p.id ?? '',
      displayName: p.displayName ?? '',
      result: p.value,
      enforcedGrantControls: p.enforcedGrantControls ?? [],
      enforcedSessionControls: p.enforcedSessionControls ?? [],
      state: p.policyAppliesTo
    }));
}

export function normalizeSignInLog(log: any): NormalizedSignInResult {
  const errorCode = log.status?.errorCode;
  const status: NormalizedSignInResult['status'] =
    errorCode === 0 || errorCode === null || errorCode === undefined ? 'success' : 'failure';

  return {
    status,
    errorCode: errorCode != null ? String(errorCode) : undefined,
    errorDescription: log.status?.failureReason ?? undefined,
    timestamp: log.createdDateTime,
    user: {
      upn: log.userPrincipalName ?? '',
      displayName: log.userDisplayName ?? ''
    },
    device: {
      deviceId: log.deviceDetail?.deviceId ?? undefined,
      displayName: log.deviceDetail?.displayName ?? undefined,
      isCompliant: log.deviceDetail?.isCompliant ?? undefined,
      isManaged: log.deviceDetail?.isManaged ?? undefined,
      trustType: log.deviceDetail?.trustType ?? undefined
    },
    location: {
      city: log.location?.city ?? undefined,
      countryOrRegion: log.location?.countryOrRegion ?? undefined,
      ip: log.ipAddress ?? undefined
    },
    clientApp: log.clientAppUsed ?? undefined,
    conditionalAccessStatus: log.conditionalAccessStatus ?? 'unknown',
    policies: (log.appliedConditionalAccessPolicies ?? []).map((p: any) => ({
      id: p.id ?? '',
      displayName: p.displayName ?? '',
      result: p.result ?? '',
      enforcedGrantControls: p.enforcedGrantControls ?? [],
      enforcedSessionControls: p.enforcedSessionControls ?? []
    }))
  };
}
