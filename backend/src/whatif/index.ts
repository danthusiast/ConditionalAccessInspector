import { app, HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions';
import { getGraphClient } from '../shared/graphClient.js';
import { normalizeWhatIfPolicies } from '../shared/normalizer.js';

async function whatIfHandler(req: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const upn = req.query.get('upn');
  if (!upn) {
    return { status: 400, headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({ error: 'upn query parameter is required' }) };
  }

  const testAppId = process.env.TEST_APP_ID;
  if (!testAppId || testAppId === 'NOT_SET') {
    return { status: 503, headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({ error: 'TEST_APP_ID not configured — check deployment' }) };
  }

  const conditions: Record<string, string> = { servicePrincipalId: testAppId };
  const ipAddress = req.query.get('ipAddress');
  const devicePlatform = req.query.get('devicePlatform');
  if (ipAddress) conditions['ipAddress'] = ipAddress;
  if (devicePlatform) conditions['devicePlatform'] = devicePlatform;

  try {
    const client = getGraphClient();

    const response = await client.api('/identity/conditionalAccess/evaluate').post({
      conditionalAccessWhatIfSubject: { userPrincipalName: upn },
      conditionalAccessWhatIfConditions: conditions
    });

    const policies = normalizeWhatIfPolicies(response?.value ?? []);

    return {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify({ policies })
    };
  } catch (e: any) {
    context.warn('What-If error:', e.message);
    return {
      status: e.statusCode ?? 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: e.message, code: e.code })
    };
  }
}

app.http('whatif', {
  methods: ['GET'],
  route: 'whatif',
  authLevel: 'anonymous',
  handler: whatIfHandler
});
