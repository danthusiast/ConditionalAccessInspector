#!/usr/bin/env bash
# bootstrap.sh — Conditional Access Inspector
#
# Usage:
#   bash scripts/bootstrap.sh pre    # Phase 1: Create Entra app registrations
#   bash scripts/bootstrap.sh post   # Phase 2: Seed KV, configure app settings
#
# Run pre BEFORE Bicep deployment. Run post AFTER Bicep deployment.
# This script is idempotent: re-running detects existing resources and skips
# creation, updating only what has changed.

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
PHASE="${1:-}"

# ── Helpers ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

info()    { echo -e "${CYAN}  →${NC} $*"; }
success() { echo -e "${GREEN}  ✓${NC} $*"; }
warn()    { echo -e "${YELLOW}  ⚠${NC} $*"; }
error()   { echo -e "${RED}  ✗${NC} $*" >&2; exit 1; }
header()  { echo ""; echo "════════════════════════════════════════════════════════"; echo "  $*"; echo "════════════════════════════════════════════════════════"; echo ""; }

SECRET_TEMP_FILE="/tmp/.cai_bootstrap_secret_${RESOURCE_PREFIX:-default}"

# ── Load and validate variables ───────────────────────────────────────────────
load_variables() {
  if [[ ! -f "$REPO_ROOT/variables.sh" ]]; then
    error "variables.sh not found. Copy variables.sh.example to variables.sh and fill in your values."
  fi
  # shellcheck source=/dev/null
  source "$REPO_ROOT/variables.sh"

  [[ -z "${SUBSCRIPTION_ID:-}" ]]    && error "SUBSCRIPTION_ID not set in variables.sh"
  [[ -z "${TENANT_ID:-}" ]]          && error "TENANT_ID not set in variables.sh"
  [[ -z "${RESOURCE_GROUP_NAME:-}" ]] && error "RESOURCE_GROUP_NAME not set in variables.sh"
  [[ -z "${LOCATION:-}" ]]           && error "LOCATION not set in variables.sh"
  [[ -z "${RESOURCE_PREFIX:-}" ]]    && error "RESOURCE_PREFIX not set in variables.sh"

  SECRET_TEMP_FILE="/tmp/.cai_bootstrap_secret_${RESOURCE_PREFIX}"
}

# ── Verify az login ───────────────────────────────────────────────────────────
check_az_login() {
  if ! az account show &>/dev/null; then
    error "Not logged in to Azure CLI. Run: az login"
  fi
  az account set --subscription "$SUBSCRIPTION_ID" --output none
  success "Subscription set: $SUBSCRIPTION_ID"
}

# ── Idempotent app registration helper ────────────────────────────────────────
# Returns existing appId if found, creates and returns new one if not.
get_or_create_app() {
  local display_name="$1"
  local existing_id
  existing_id=$(az ad app list --display-name "$display_name" --query "[0].appId" -o tsv 2>/dev/null || true)

  if [[ -n "$existing_id" && "$existing_id" != "None" && "$existing_id" != "null" ]]; then
    warn "App registration '$display_name' already exists — reusing: $existing_id"
    echo "$existing_id"
  else
    info "Creating app registration: $display_name"
    local new_id
    new_id=$(az ad app create --display-name "$display_name" --query appId -o tsv)
    success "Created: $display_name ($new_id)"
    echo "$new_id"
  fi
}

# ── Idempotent service principal helper ───────────────────────────────────────
get_or_create_sp() {
  local app_id="$1"
  local existing_sp_id
  existing_sp_id=$(az ad sp show --id "$app_id" --query id -o tsv 2>/dev/null || true)

  if [[ -n "$existing_sp_id" && "$existing_sp_id" != "None" ]]; then
    echo "$existing_sp_id"
  else
    local new_sp_id
    new_sp_id=$(az ad sp create --id "$app_id" --query id -o tsv)
    echo "$new_sp_id"
  fi
}

# ─────────────────────────────────────────────────────────────────────────────
# PHASE 1 — App Registrations
# ─────────────────────────────────────────────────────────────────────────────
phase_pre() {
  header "Phase 1 — Entra App Registrations"

  check_az_login

  # ── Test Harness App (users authenticate against this) ────────────────────
  echo "→ Test Harness App"
  TEST_APP_ID=$(get_or_create_app "Conditional Access Inspector")

  # Disable implicit grant — enforce auth code + PKCE
  az ad app update --id "$TEST_APP_ID" \
    --web-implicit-grant-access-token-issuance-enabled false \
    --web-implicit-grant-id-token-issuance-enabled false \
    --output none 2>/dev/null || true
  success "Implicit grant disabled on test harness app"

  # Ensure Enterprise App exists and set assignmentRequired=true
  TEST_SP_ID=$(get_or_create_sp "$TEST_APP_ID")
  az ad sp update --id "$TEST_SP_ID" \
    --set "appRoleAssignmentRequired=true" \
    --output none 2>/dev/null || true
  success "assignmentRequired=true on Enterprise App (Conditional Access Inspector)"

  # ── Backend Service Principal (Graph API access) ───────────────────────────
  echo ""
  echo "→ Backend Service Principal"
  BACKEND_APP_ID=$(get_or_create_app "Conditional Access Inspector - Backend")
  BACKEND_SP_ID=$(get_or_create_sp "$BACKEND_APP_ID")

  # Graph API permissions
  GRAPH_API_ID="00000003-0000-0000-c000-000000000000"
  AUDIT_LOG_PERM="b0afded3-3588-46d8-8b3d-9842eff778da"   # AuditLog.Read.All
  POLICY_PERM="246dd0d5-5bd0-584f-4e47-cce2e4cc6df7"      # Policy.Read.All

  existing_perms=$(az ad app permission list \
    --id "$BACKEND_APP_ID" \
    --query "[].resourceAccess[].id" -o tsv 2>/dev/null || true)

  if ! echo "$existing_perms" | grep -q "$AUDIT_LOG_PERM"; then
    az ad app permission add --id "$BACKEND_APP_ID" \
      --api "$GRAPH_API_ID" \
      --api-permissions "${AUDIT_LOG_PERM}=Role" \
      --output none
    success "Added: AuditLog.Read.All"
  else
    warn "AuditLog.Read.All already present"
  fi

  if ! echo "$existing_perms" | grep -q "$POLICY_PERM"; then
    az ad app permission add --id "$BACKEND_APP_ID" \
      --api "$GRAPH_API_ID" \
      --api-permissions "${POLICY_PERM}=Role" \
      --output none
    success "Added: Policy.Read.All"
  else
    warn "Policy.Read.All already present"
  fi

  # ── Generate client secret ─────────────────────────────────────────────────
  echo ""
  echo "→ Generating client secret (1-year expiry)"
  CLIENT_SECRET=$(az ad app credential reset \
    --id "$BACKEND_APP_ID" \
    --years 1 \
    --query password -o tsv)
  success "Client secret generated"

  # Store temporarily for phase 2 (restricted permissions)
  echo "$CLIENT_SECRET" > "$SECRET_TEMP_FILE"
  chmod 600 "$SECRET_TEMP_FILE"
  info "Secret cached at $SECRET_TEMP_FILE (for phase 2)"

  # ── Write infra/parameters.json ───────────────────────────────────────────
  cat > "$REPO_ROOT/infra/parameters.json" << EOF
{
  "\$schema": "https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#",
  "contentVersion": "1.0.0.0",
  "parameters": {
    "prefix":       { "value": "${RESOURCE_PREFIX}" },
    "location":     { "value": "${LOCATION}" },
    "tenantId":     { "value": "${TENANT_ID}" },
    "testAppId":    { "value": "${TEST_APP_ID}" },
    "backendAppId": { "value": "${BACKEND_APP_ID}" }
  }
}
EOF
  success "infra/parameters.json written"

  # ── Output ────────────────────────────────────────────────────────────────
  echo ""
  echo -e "${GREEN}════════════════════════════════════════════════════════${NC}"
  echo "  ADMIN CONSENT REQUIRED"
  echo ""
  echo "  Open this URL in a browser and click 'Grant admin consent':"
  echo ""
  echo "  https://entra.microsoft.com/#view/Microsoft_AAD_IAM/ManagedAppMenuBlade/~/Permissions/objectId/${BACKEND_SP_ID}/appId/${BACKEND_APP_ID}"
  echo ""
  echo "  Without this, all Graph calls return 403 silently."
  echo -e "${GREEN}════════════════════════════════════════════════════════${NC}"
  echo ""
  echo "Phase 1 complete. Values for reference:"
  echo "  TEST_APP_ID    = $TEST_APP_ID"
  echo "  BACKEND_APP_ID = $BACKEND_APP_ID"
  echo "  BACKEND_SP_ID  = $BACKEND_SP_ID"
  echo ""
  echo "Next: deploy infrastructure, then run: bash scripts/bootstrap.sh post"
}

# ─────────────────────────────────────────────────────────────────────────────
# PHASE 2 — Post-deploy configuration
# ─────────────────────────────────────────────────────────────────────────────
phase_post() {
  header "Phase 2 — Post-Deploy Configuration"

  check_az_login

  # ── Read IDs from parameters.json ─────────────────────────────────────────
  PARAMS_FILE="$REPO_ROOT/infra/parameters.json"
  if [[ ! -f "$PARAMS_FILE" ]]; then
    error "infra/parameters.json not found. Run phase 1 first: bash scripts/bootstrap.sh pre"
  fi

  TEST_APP_ID=$(python3 -c "import json,sys; d=json.load(open('$PARAMS_FILE')); print(d['parameters']['testAppId']['value'])")
  BACKEND_APP_ID=$(python3 -c "import json,sys; d=json.load(open('$PARAMS_FILE')); print(d['parameters']['backendAppId']['value'])")

  # ── Load client secret ────────────────────────────────────────────────────
  if [[ -f "$SECRET_TEMP_FILE" ]]; then
    CLIENT_SECRET=$(cat "$SECRET_TEMP_FILE")
    rm -f "$SECRET_TEMP_FILE"
    success "Client secret loaded from cache"
  else
    warn "Cached secret not found (different shell session?)"
    echo "  Options:"
    echo "  1. Generate a new secret: az ad app credential reset --id $BACKEND_APP_ID --years 1 --query password -o tsv"
    echo "  2. Enter manually below"
    echo ""
    read -rsp "  Enter client secret (input hidden): " CLIENT_SECRET
    echo ""
    [[ -z "$CLIENT_SECRET" ]] && error "Client secret is required"
  fi

  FUNC_NAME="${RESOURCE_PREFIX}-func"
  KV_NAME="${RESOURCE_PREFIX}-kv"
  SWA_NAME="${RESOURCE_PREFIX}-swa"

  # ── Get SWA hostname ──────────────────────────────────────────────────────
  info "Retrieving SWA hostname..."
  SWA_HOSTNAME=$(az staticwebapp show \
    --name "$SWA_NAME" \
    --resource-group "$RESOURCE_GROUP_NAME" \
    --query defaultHostname -o tsv)
  success "SWA hostname: $SWA_HOSTNAME"

  # ── Patch redirect URI on test harness app ─────────────────────────────────
  REDIRECT_URI="https://${SWA_HOSTNAME}/auth/callback"
  az ad app update \
    --id "$TEST_APP_ID" \
    --web-redirect-uris "$REDIRECT_URI" \
    --output none
  success "Redirect URI set: $REDIRECT_URI"

  # ── Seed Key Vault ────────────────────────────────────────────────────────
  info "Seeding Key Vault secret..."
  az keyvault secret set \
    --vault-name "$KV_NAME" \
    --name "graph-client-secret" \
    --value "$CLIENT_SECRET" \
    --output none
  success "Secret 'graph-client-secret' stored in $KV_NAME"

  # ── Configure Function App settings ───────────────────────────────────────
  KV_SECRET_URI="https://${KV_NAME}.vault.azure.net/secrets/graph-client-secret/"
  info "Configuring Function App settings..."
  az functionapp config appsettings set \
    --name "$FUNC_NAME" \
    --resource-group "$RESOURCE_GROUP_NAME" \
    --settings \
      "TENANT_ID=${TENANT_ID}" \
      "TEST_APP_ID=${TEST_APP_ID}" \
      "BACKEND_APP_ID=${BACKEND_APP_ID}" \
      "GRAPH_CLIENT_SECRET=@Microsoft.KeyVault(SecretUri=${KV_SECRET_URI})" \
      "KEY_VAULT_NAME=${KV_NAME}" \
    --output none
  success "Function App settings configured"

  # ── Write frontend/.env.local (used by Vite at build time) ────────────────
  cat > "$REPO_ROOT/frontend/.env.local" << EOF
VITE_TENANT_ID=${TENANT_ID}
VITE_CLIENT_ID=${TEST_APP_ID}
VITE_REDIRECT_URI=https://${SWA_HOSTNAME}/auth/callback
EOF
  success "frontend/.env.local written (used by Vite build)"

  # ── Output checklist ──────────────────────────────────────────────────────
  echo ""
  echo -e "${YELLOW}════════════════════════════════════════════════════════${NC}"
  echo "  POST-DEPLOY ADMIN CHECKLIST"
  echo "  These steps CANNOT be automated — manual action required."
  echo -e "${YELLOW}════════════════════════════════════════════════════════${NC}"
  echo ""
  echo "  1. ✋ GRANT ADMIN CONSENT (BLOCKING)"
  echo "     URL output in Phase 1 — navigate to it and click 'Grant admin consent'."
  echo "     Without this, all API calls return 403 silently."
  echo ""
  echo "  2. ✋ ASSIGN USERS TO THE APP (BLOCKING)"
  echo "     Entra portal → Enterprise Applications → 'Conditional Access Inspector'"
  echo "     → Users and Groups → Add user/group"
  echo "     Start with your own account. app has assignmentRequired=true."
  echo ""
  echo "  3. ✋ VERIFY CA POLICIES TARGET THIS APP"
  echo "     Ensure your CA policies target 'All cloud apps' OR explicitly include"
  echo "     'Conditional Access Inspector'. If no policy targets this app,"
  echo "     What-If returns empty and logs show conditionalAccessStatus: notApplied."
  echo ""
  echo "  4. ✓ VALIDATE DEPLOYMENT"
  echo "     Hit health endpoint before testing:"
  echo "     https://${SWA_HOSTNAME}/api/health"
  echo ""
  echo "  App URL:  https://${SWA_HOSTNAME}"
  echo ""
  echo "Phase 2 complete."
}

# ── Main ──────────────────────────────────────────────────────────────────────
load_variables

case "$PHASE" in
  pre)  phase_pre  ;;
  post) phase_post ;;
  *)
    echo "Usage: bash scripts/bootstrap.sh [pre|post]"
    echo ""
    echo "  pre   — Create Entra app registrations (run BEFORE Bicep deploy)"
    echo "  post  — Seed KV, set app settings, write .env.local (run AFTER Bicep deploy)"
    exit 1
    ;;
esac
