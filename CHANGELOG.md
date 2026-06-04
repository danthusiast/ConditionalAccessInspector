# Changelog

All notable changes to Conditional Access Inspector are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

---

## [1.0.0] — 2026-06-04

### Added

**Infrastructure**
- Azure Bicep templates: Static Web App (Standard), Function App (Flex Consumption, Node 20), Key Vault (RBAC model), Storage Account (LRS, managed identity), App Insights (workspace-based, Warning log level)
- `infra/main.bicep` — orchestrator calling three submodules in dependency order
- `infra/modules/function-app.bicep` — Flex Consumption hosting plan, EasyAuth (azureStaticWebApps provider), storage role assignments (Blob/Queue/Table), App Insights
- `infra/modules/static-web-app.bicep` — Standard plan SWA with linked backend BYOB configuration
- `infra/modules/keyvault.bicep` — RBAC-enabled KV, soft-delete 7 days, purge protection, Key Vault Secrets User role for Function App MI
- `infra/parameters.json` — template file (overwritten at deploy time by `bootstrap.sh pre`)

**Scripts**
- `scripts/bootstrap.sh` — idempotent two-phase script: `pre` creates Entra app registrations and generates client secret; `post` seeds Key Vault, sets Function App settings, patches redirect URI, writes `frontend/.env.local`
- `scripts/post-deploy-check.sh` — validates SWA, Function App, Key Vault, app registrations, and calls `/api/health` to surface consent/config issues
- `runme.sh` — end-to-end orchestrator with five sequential, pausable steps: pre-flight checks → app regs → Bicep deploy → backend deploy → frontend deploy
- `teardown.sh` — interactive cleanup with separate Y/N prompts for resource group, each app registration, and local generated files; includes purge-protection note for Key Vault

**Backend (Azure Functions v4, Node 20, TypeScript)**
- `GET /api/health` — tests `Policy.Read.All` and `AuditLog.Read.All` Graph permissions; returns structured JSON with per-check status (`ok | fail | consent_required`)
- `GET /api/whatif` — runs What-If simulation via `POST /identity/conditionalAccess/evaluate`; filters `notApplied`/`notEnabled` results; returns normalized policy list
- `GET /api/signin-result` — polls Graph audit logs for a specific sign-in event; returns `{ status: "pending" }` until found; normalizes full result shape including device detail, location, and applied CA policies
- `shared/graphClient.ts` — singleton `@azure/msal-node` ConfidentialClientApplication + Graph client; lazy-initialized; resettable for secret rotation
- `shared/normalizer.ts` — `normalizeWhatIfPolicies()` and `normalizeSignInLog()` with typed output interfaces

**Frontend (React 18, TypeScript, Vite 5, MSAL Browser v3)**
- Three-phase progressive layout on a single dark-themed page
- Phase 1 (`AuthResult`): shows "Sign In to Test" before auth; populates immediately on MSAL redirect return with status badge, UPN, display name, timestamp
- Phase 2 (`WhatIfPanel`): fires on page load when UPN is known; skeleton loading rows; policy table with result badges; filters `notApplied`/`notEnabled`
- Phase 3 (`LogPoller`): starts 3 minutes after auth; polls every 60 seconds; maximum 6 attempts; countdown timer; Entra deep link; policy diff vs. What-If predictions (amber divergence badges); timeout state with retry button
- MSAL auth code + PKCE (implicit grant disabled); `sessionStorage` for UPN and auth timestamp (cleared on tab close)
- `staticwebapp.config.json` — SWA routing, `/api/*` proxy, security headers (CSP, X-Frame-Options, NOSNIFF, Referrer-Policy), SPA fallback

**Configuration & Developer Experience**
- `variables.sh.example` — annotated template for engineer-specific values (subscription, tenant, resource group, region, prefix); git-ignored counterpart `variables.sh` holds actual values
- `.nvmrc` — pins Node 20
- `.gitignore` — excludes `variables.sh`, `infra/parameters.json`, `frontend/.env.local`, build outputs, OS files
- `README.md` — full operational guide covering prerequisites, architecture diagram, five-step deployment, post-deployment checklist, permissions reference, Entra log filter instructions, troubleshooting table, security decisions reference, and ongoing operations
