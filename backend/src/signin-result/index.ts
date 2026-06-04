import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { getGraphClient } from '../shared/graphClient.js';
import { normalizeSignInLog } from '../shared/normalizer.js';

async function signInResultHandler(req: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const upn = req.query.get('upn');
  const after = req.query.get('after');
  const appId = req.query.get('appId');

  if (!upn || !after || !appId) {
    return {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'upn, after, and appId query parameters are required' })
    };
  }

  try {
    const client = getGraphClient();

    const filter = `userPrincipalName eq '${upn}' and appId eq '${appId}' and createdDateTime ge ${after}`;
    const select = [
      'id', 'createdDateTime', 'status', 'conditionalAccessStatus',
      'appliedConditionalAccessPolicies', 'deviceDetail', 'location',
      'clientAppUsed', 'ipAddress', 'userDisplayName', 'appDisplayName', 'userPrincipalName'
    ].join(',');

    const response = await client.api('/auditLogs/signIns')
      .filter(filter)
      .orderby('createdDateTime desc')
      .top(1)
      .select(select)
      .get();

    if (!response?.value || response.value.length === 0) {
      return {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify({ status: 'pending' })
      };
    }

    const normalized = normalizeSignInLog(response.value[0]);

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify(normalized)
    };
  } catch (e: any) {
    context.warn('Sign-in result error:', e.message);
    return {
      status: e.statusCode ?? 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: e.message, code: e.code })
    };
  }
}

app.http('signInResult', {
  methods: ['GET'],
  route: 'signin-result',
  authLevel: 'anonymous',
  handler: signInResultHandler
});
