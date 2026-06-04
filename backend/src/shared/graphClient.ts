import { ConfidentialClientApplication, Configuration } from '@azure/msal-node';
import { Client, AuthenticationProvider } from '@microsoft/microsoft-graph-client';

let _cca: ConfidentialClientApplication | null = null;
let _client: Client | null = null;

function getCca(): ConfidentialClientApplication {
  if (_cca) return _cca;

  const config: Configuration = {
    auth: {
      clientId: process.env.BACKEND_APP_ID!,
      clientSecret: process.env.GRAPH_CLIENT_SECRET!,
      authority: `https://login.microsoftonline.com/${process.env.TENANT_ID}`
    }
  };

  _cca = new ConfidentialClientApplication(config);
  return _cca;
}

const authProvider: AuthenticationProvider = {
  getAccessToken: async (): Promise<string> => {
    const result = await getCca().acquireTokenByClientCredential({
      scopes: ['https://graph.microsoft.com/.default']
    });
    if (!result?.accessToken) throw new Error('Failed to acquire Graph token');
    return result.accessToken;
  }
};

export function getGraphClient(): Client {
  if (_client) return _client;
  _client = Client.initWithMiddleware({ authProvider });
  return _client;
}

// Reset singletons — call this if GRAPH_CLIENT_SECRET changes at runtime
export function resetGraphClient(): void {
  _cca = null;
  _client = null;
}
