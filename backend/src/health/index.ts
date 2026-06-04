import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { getGraphClient } from '../shared/graphClient.js';

type CheckStatus = 'ok' | 'fail' | 'consent_required';

async function healthHandler(_req: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const result = {
    healthy: false,
    tenantId: process.env.TENANT_ID ?? 'NOT_SET',
    testAppId: process.env.TEST_APP_ID ?? 'NOT_SET',
    checks: {
      graphAuth: 'fail' as CheckStatus,
      auditLog: 'fail' as CheckStatus,
      policy: 'fail' as CheckStatus
    },
    timestamp: new Date().toISOString()
  };

  try {
    const client = getGraphClient();

    // Test Policy.Read.All
    try {
      await client.api('/policies/conditionalAccessPolicies').top(1).get();
      result.checks.graphAuth = 'ok';
      result.checks.policy = 'ok';
    } catch (e: any) {
      const status: CheckStatus = e.statusCode === 403 ? 'consent_required' : 'fail';
      result.checks.graphAuth = status;
      result.checks.policy = status;
    }

    // Test AuditLog.Read.All
    try {
      await client.api('/auditLogs/signIns').top(1).get();
      result.checks.auditLog = 'ok';
    } catch (e: any) {
      result.checks.auditLog = e.statusCode === 403 ? 'consent_required' : 'fail';
    }

    result.healthy = Object.values(result.checks).every(v => v === 'ok');
  } catch (e: any) {
    context.warn('Health check failed to initialize Graph client:', e.message);
  }

  return {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(result)
  };
}

app.http('health', {
  methods: ['GET'],
  route: 'health',
  authLevel: 'anonymous',
  handler: healthHandler
});
