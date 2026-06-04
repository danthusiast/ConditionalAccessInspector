# Conditional Access Inspector

A real-authentication Conditional Access policy test harness for Microsoft Entra ID.

Unlike the built-in What-If tool (simulation-only) or the Insights & Reporting workbook (retrospective), this tool gives you a live, correlated view of a real sign-in: what CA policies were predicted to apply, what actually applied, and where the two diverge.

---

## Overview

**The three-phase UX:**

| Phase | What it shows | When it populates |
|-------|--------------|-------------------|
| **1 — Auth Result** | Auth status, AADSTS code (if blocked), UPN, device, timestamp | Immediately on MSAL redirect return |
| **2 — What-If Analysis** | Predicted CA policy outcomes (simulated via Graph API at page load) | On page load — typically already populated by the time Phase 1 fires |
| **3 — Log Correlation** | Actual CA policy outcomes from Entra sign-in logs, diffed against What-If | 5–10 min after sign-in; auto-polled with countdown timer |

**Typical engineer workflow:**
1. Spin up resources: `bash runme.sh`
2. Complete the post-deployment checklist (4 manual Entra steps)
3. Navigate to the app URL
4. Click "Sign In to Test" — use your test account, on the device/platform you're validating
5. Review Phase 1 (immediate) and Phase 2 (immediate-ish)
6. Wait for Phase 3 (~5–10 min) to see actual log data and the What-If diff
7. Adjust CA policies in Entra, refresh the page, repeat
8. When done: `bash teardown.sh`

---

## Prerequisites

### ⚠️ Entra ID P1 License Required

The Graph APIs used by this tool (`AuditLog.Read.All` for sign-in logs, `Policy.Read.All` for What-If) require **Entra ID P1** (or P2, or Microsoft 365 Business Premium). Without it, the backend returns 403 errors silently. The `/api/health` endpoint surfaces this.

Risk-based CA policies (sign-in risk, user risk) require **Entra ID P2**. If your tenant only has P1, risk-based policies will appear in What-If results but evaluation behavior may differ from runtime.

### Required Tools

| Tool | Minimum | Check |
|------|---------|-------|
| Azure CLI | 2.20.0 | `az version` |
| Bicep CLI | bundled with Az CLI | `az bicep upgrade` before deploy |
| Node.js | 20.x LTS | `node --version` (`.nvmrc` pins this) |
| Azure Functions Core Tools | 4.x | `func --version` |
| SWA CLI | **2.0.2+** | `swa --version` |

> **SWA CLI must be ≥ 2.0.2.** A breaking change in January 2025 causes older versions to fail silently. Install: `npm install -g @azure/static-web-apps-cli@latest`

> **Run `az bicep upgrade` before deploying.** Bicep CLI is bundled with Azure CLI but may not be current. Mismatched Bicep versions are a common cause of silent deployment failures.

### Required Azure Permissions

The engineer running the scripts needs:
- **Azure RBAC**: `Contributor` on the resource group (or ability to create one) + `User Access Administrator` (for role assignments on KV and Storage)
- **Entra**: `Application Administrator` or `Cloud Application Administrator` (to create app registrations)

---

## Architecture

```
┌──────────────────────────────────────────────────────────────────┐
│                        Engineer's Browser                         │
└──────────────────────┬───────────────────────────────────────────┘
                       │ HTTPS
                       ▼
┌──────────────────────────────────────────────────────────────────┐
│          Azure Static Web App (Standard, ~$9/mo)                  │
│          https://{prefix}-swa.azurestaticapps.net                 │
│                                                                    │
│  React SPA (Vite + MSAL)     /api/* → BYOB backend proxy          │
│  Auth code + PKCE             SWA proxy token enforced by EasyAuth │
└─────────┬───────────────────────────────┬────────────────────────┘
          │ OIDC redirect (sign-in)        │ /api/* proxy
          ▼                               ▼
┌──────────────────┐   ┌──────────────────────────────────────────┐
│  Microsoft Entra  │   │  Azure Function App (Flex Consumption)    │
│  login.micro...   │   │  Node 20 · System MI · EasyAuth           │
│                   │   │                                           │
│  App Reg 1:       │   │  GET /api/health                          │
│  Conditional      │   │  GET /api/whatif                          │
│  Access Inspector │   │  GET /api/signin-result                   │
│  (users sign in)  │   │       │                   │               │
│                   │   │       ▼                   ▼               │
│  App Reg 2:       │   │  Graph API           Azure Key Vault      │
│  CA Inspector     │◄──┤  (MSAL client        graph-client-secret  │
│  Backend          │   │   credentials)       (via MI reference)   │
│  (Graph access)   │   │                                           │
└──────────────────┘   └──────────────────────────────────────────┘
```

**Security model highlights:**
- Function App is not directly reachable — EasyAuth validates SWA proxy tokens; direct calls return 401
- Client secret never appears in environment variables — referenced from Key Vault via managed identity
- Azure RBAC on Key Vault (not legacy access policies)
- Flex Consumption storage connected via managed identity (no connection string)
- `assignmentRequired=true` on the test harness app — unauthorized users cannot sign in

---

## Step 1: Bootstrap (Pre-Deploy)

### 1.1 Configure variables

```bash
cp variables.sh.example variables.sh
# Edit variables.sh — fill in SUBSCRIPTION_ID, TENANT_ID, RESOURCE_GROUP_NAME, LOCATION, RESOURCE_PREFIX
```

`variables.sh` is listed in `.gitignore`. Never commit it.

**Variable reference:**

| Variable | Example | Description |
|----------|---------|-------------|
| `SUBSCRIPTION_ID` | `00000000-...` | Azure subscription ID |
| `TENANT_ID` | `00000000-...` | Entra tenant ID |
| `RESOURCE_GROUP_NAME` | `rg-cai-test` | Resource group to deploy into (created if absent) |
| `LOCATION` | `eastus` | Azure region |
| `RESOURCE_PREFIX` | `cai` | Short prefix for resource names — 3–12 lowercase alphanumeric chars |

> **Storage account naming:** The storage account name is derived from your prefix and a unique suffix. If you see a storage account name collision on redeploy, change the prefix or purge the old storage account first.

### 1.2 Run bootstrap pre-phase

```bash
az login
bash scripts/bootstrap.sh pre
```

This creates:
- App registration **Conditional Access Inspector** (test harness — users authenticate against this)
  - Implicit grant disabled; auth code + PKCE only
  - `assignmentRequired=true` on the Enterprise Application object
- App registration **Conditional Access Inspector — Backend** (service principal for Graph)
  - `AuditLog.Read.All` and `Policy.Read.All` application permissions
  - Client secret (1-year expiry)
- `infra/parameters.json` (populated with generated IDs)

The script outputs an **admin consent URL** — keep it handy for Step 5.

> **Idempotency:** If app registrations already exist by display name, they are reused. Re-running `pre` generates a new client secret (the old one is invalidated).

---

## Step 2: Deploy Infrastructure

```bash
az deployment group create \
  --name "cai-deploy-$(date +%Y%m%d%H%M%S)" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --template-file infra/main.bicep \
  --parameters infra/parameters.json
```

Or use `runme.sh` which handles this and all other steps with pauses between each.

**Resources deployed:**

| Resource | SKU/Plan | Notes |
|----------|----------|-------|
| Static Web App | Standard (~$9/mo) | Required for BYOB backend; Free plan does not support external Function Apps |
| Function App | Flex Consumption | Node 20; system-assigned MI; HTTPS-only; EasyAuth enabled |
| Key Vault | Standard | RBAC model; soft-delete 7 days; purge protection enabled |
| Storage Account | Standard LRS | Required by Flex Consumption; connected via managed identity — no connection string |
| App Insights | Workspace-based | Log level: Warning (prevents UPN/IP from appearing in traces) |
| Log Analytics Workspace | PerGB2018 | 30-day retention |

> **No DNS zones are deployed.** If you need a custom domain on the SWA, configure it in the Azure portal after deployment: Static Web App → Custom domains → Add. DNS configuration is manual and environment-specific.

---

## Step 3: Seed Key Vault & Configure App Settings

```bash
bash scripts/bootstrap.sh post
```

This:
- Retrieves the SWA default hostname from Azure
- Patches the redirect URI on the test harness app registration (`https://{swa-hostname}/auth/callback`)
- Stores the client secret in Key Vault (`graph-client-secret`)
- Sets Function App application settings (including the KV secret reference)
- Writes `frontend/.env.local` with `VITE_TENANT_ID`, `VITE_CLIENT_ID`, `VITE_REDIRECT_URI` (used by Vite at build time)

> **`frontend/.env.local` must exist before building the frontend.** The VITE_ variables are baked into the JavaScript bundle at build time — they are not runtime-configurable.

---

## Step 4: Deploy Frontend and Backend

### Backend (Azure Functions)

```bash
cd backend
npm install
npm run build
func azure functionapp publish {RESOURCE_PREFIX}-func --typescript
cd ..
```

### Frontend (Static Web App)

```bash
cd frontend
npm install
npm run build

SWA_TOKEN=$(az staticwebapp secrets list \
  --name "{RESOURCE_PREFIX}-swa" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query "properties.apiKey" -o tsv)

swa deploy ./dist --deployment-token "$SWA_TOKEN" --env production
cd ..
```

> **Or just run `bash runme.sh`** — it executes all five steps with interactive pauses between each.

---

## Step 5: Post-Deployment Admin Checklist

> **These steps cannot be automated.** They require manual action in the Entra portal. The app will not work without them.

### ✋ 1. Grant admin consent (BLOCKING)

The backend service principal requires admin consent for its Graph permissions. Without this, all `/api/whatif` and `/api/signin-result` calls return 403 silently.

Navigate to the consent URL output by `bootstrap.sh pre` and click **"Grant admin consent for {tenant}"**:

```
https://entra.microsoft.com/#view/Microsoft_AAD_IAM/ManagedAppMenuBlade/~/Permissions/objectId/{SP_OBJECT_ID}/appId/{BACKEND_APP_ID}
```

You can also get this URL by running `bash scripts/bootstrap.sh pre` again (it re-outputs the URL without recreating anything).

### ✋ 2. Assign users to the test harness app (BLOCKING)

The app has `assignmentRequired=true`. No one can sign in until explicitly assigned.

**Entra portal → Enterprise Applications → Conditional Access Inspector → Users and Groups → Add user/group**

Start with your own account to validate, then broaden as needed.

### ✋ 3. Verify CA policies target this app

Your CA policies must target **"All cloud apps"** OR explicitly include **"Conditional Access Inspector"** for the tool to produce meaningful results.

If no policies target this app, What-If returns empty and sign-in logs show `conditionalAccessStatus: notApplied`. This may itself be the finding (the app is not in scope), but is confusing on first run.

### ✓ 4. Validate deployment

```bash
bash scripts/post-deploy-check.sh
```

Or hit the health endpoint directly:

```
https://{swa-hostname}/api/health
```

If any check returns `consent_required`, resolve admin consent before testing. If any check returns `fail`, see the troubleshooting section.

---

## Permissions Reference

**App Reg 2 — Backend Service Principal — Application permissions:**

| Permission | Type | Required | Purpose |
|-----------|------|----------|---------|
| `AuditLog.Read.All` | Application | Yes | Read sign-in logs from Graph |
| `Policy.Read.All` | Application | Yes | Read CA policy definitions for What-If evaluation |
| `Directory.Read.All` | Application | Optional (v2) | Resolve group display names in policy conditions — omit in v1 |

All application permissions require admin consent. The consent URL is output by `bootstrap.sh pre`.

**App Reg 1 — Test Harness — Delegated permissions:**

| Permission | Type | Purpose |
|-----------|------|---------|
| `openid` | Delegated | OIDC sign-in |
| `profile` | Delegated | UPN and display name in token claims |
| `email` | Delegated | Email in token claims |

No admin consent required for delegated permissions.

---

## Entra Sign-In Log Manual Filter Instructions

The Phase 3 deep link opens the Entra sign-in events blade. The portal does not reliably accept UPN/app filters as query string parameters, so manual filtering is required.

**URL:** `https://entra.microsoft.com/#view/Microsoft_AAD_IAM/SignInEventsV3`

**Apply these filters:**
1. **User** = `{your UPN}`
2. **Application** = `Conditional Access Inspector`
3. **Time** = Last 30 minutes (or custom range)

The specific sign-in entry will have `conditionalAccessStatus` set and `appliedConditionalAccessPolicies` populated.

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---------|-------------|-----|
| No policies in What-If results | App not in scope of any CA policy | Verify CA policies include "All cloud apps" or explicitly target "Conditional Access Inspector" |
| `/api/whatif` returns 403 | `Policy.Read.All` not consented | Grant admin consent via the URL output by `bootstrap.sh pre` |
| Sign-in logs never arrive (Phase 3 times out) | `AuditLog.Read.All` not consented, or Entra P1 license missing | Check `/api/health` → `auditLog` check; grant consent or verify P1 license |
| `AADSTS50105` on sign-in | User not assigned to the test harness app | Entra portal → Enterprise Apps → Conditional Access Inspector → Users and Groups → assign user |
| `AADSTS53003` on sign-in | Blocked by CA policy — **this is the expected behavior** when a blocking policy fires | Review Phase 2 What-If results and wait for Phase 3 log data to see which policy fired |
| `/api/health` returns `consent_required` | Admin consent not yet granted | Navigate to consent URL from `bootstrap.sh pre` output and grant consent |
| SWA deployment fails | SWA CLI version < 2.0.2 | `npm install -g @azure/static-web-apps-cli@latest` |
| Function App returns 401 on direct calls | EasyAuth blocking direct access — this is correct behavior | All API calls must go through `/api/` route on the SWA hostname, not the Function App hostname directly |
| Function App returns 401 through SWA | EasyAuth misconfigured or linked backend not established | Verify the linked backend was created (SWA → Linked backends in portal); re-run Bicep deploy if missing |
| `AADSTS700016` on sign-in | App registration not found in tenant | Verify `VITE_CLIENT_ID` and `VITE_TENANT_ID` in `frontend/.env.local` match the app reg IDs from `bootstrap.sh pre` |
| Phase 3 shows "Unexpected" for all policies | What-If ran before auth completed using different conditions | Expected when device state or location changes between page load and actual sign-in; results are still valid |
| Key Vault reference shows `@Microsoft.KeyVault(...)` literally | Function App MI does not have KV Secrets User role, or KV secret not yet seeded | Run `bash scripts/bootstrap.sh post`; check role assignment in Azure portal |
| Redeploy fails with Key Vault name conflict | Purge protection prevents reuse of deleted KV name for 7 days | Purge manually: `az keyvault purge --name {prefix}-kv --location {location}` |

---

## Security Decisions Reference

| Decision | What Was Chosen | Why |
|----------|----------------|-----|
| SWA plan | Standard (not Free) | Required for BYOB backend; Free plan does not support external Function App linking |
| Function hosting | Flex Consumption (not Consumption) | Full managed identity support; Microsoft-recommended for new apps |
| Function auth | EasyAuth + SWA proxy token binding (not CORS-only) | CORS headers are bypassable; SWA proxy token binding is enforced at platform level |
| KV auth model | Azure RBAC (not legacy access policies) | RBAC is the current recommended model; access policies are legacy |
| Client credentials storage | Key Vault via managed identity reference (not env var) | Prevents secret exposure in app settings, deployment logs, or portal UI |
| `Directory.Read.All` | Optional/v2 only | Overly broad for v1; group display name resolution can be added later |
| sessionStorage vs localStorage | `sessionStorage` for UPN and auth timestamp | `localStorage` persists across sessions; `sessionStorage` clears on tab close |
| What-If API version | v1.0 (not beta) | Beta is unstable; v1.0 provides sufficient fields |
| App Insights log level | Warning in production | Prevents PII (UPNs, IPs) from being written to traces at debug/info level |
| MSAL grant type | Auth code + PKCE (not implicit) | Implicit grant is deprecated and disabled; PKCE is the current standard for SPAs |
| `assignmentRequired` | `true` on test harness Enterprise App | Prevents unauthorized users from running auth tests against CA policies |

---

## Ongoing Operations

### Annual client secret rotation

The backend SP client secret expires after 1 year. Set a calendar reminder.

```bash
# Generate new secret
NEW_SECRET=$(az ad app credential reset \
  --id {BACKEND_APP_ID} --years 1 --query password -o tsv)

# Update Key Vault (Function App picks up new value automatically — no restart needed)
az keyvault secret set \
  --vault-name {RESOURCE_PREFIX}-kv \
  --name graph-client-secret \
  --value "$NEW_SECRET"
```

> Consider migrating to certificate credentials for a stronger security posture.

### App Insights log retention

Sign-in log data (UPNs, IPs) may appear in Function traces if log level is inadvertently raised. Keep at `Warning` in production. The log level is set in `backend/host.json`.

### Monitoring secret expiry

Configure Entra notifications for expiring credentials: Entra portal → App registrations → Conditional Access Inspector — Backend → Certificates & secrets — set an alert or check periodically.

### Re-deploying after teardown

The repo is the source of truth. Re-deployment requires:
1. `variables.sh` (re-use existing or fill in fresh)
2. `bash runme.sh`

Bootstrap is idempotent — if app registrations were kept during teardown, they are reused. If deleted, new ones are created. Key Vault purge protection means re-deploying with the same prefix within 7 days of teardown will fail at the KV step — see the troubleshooting table.