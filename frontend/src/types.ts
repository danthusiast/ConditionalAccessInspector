export interface Policy {
  id: string;
  displayName: string;
  result: string;
  enforcedGrantControls: string[];
  enforcedSessionControls: string[];
  state?: string;
}

export interface AuthState {
  upn: string;
  displayName: string;
  authenticated: boolean;
  timestamp: string;
  status: 'success' | 'blocked' | 'error';
  errorCode?: string;
  errorDescription?: string;
}

export interface SignInResult {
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
  policies: Policy[];
}
