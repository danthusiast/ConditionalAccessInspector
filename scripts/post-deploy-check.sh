#!/usr/bin/env bash
# post-deploy-check.sh — Validates the Conditional Access Inspector deployment.
#
# Run after full deployment to confirm health endpoint, resource existence,
# and Function App configuration before testing CA policies.

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

pass() { echo -e "  ${GREEN}✓${NC} $*"; ((PASS_COUNT++)) || true; }
fail() { echo -e "  ${RED}✗${NC} $*"; ((FAIL_COUNT++)) || true; }
info() { echo -e "  ${CYAN}→${NC} $*"; }

PASS_COUNT=0
FAIL_COUNT=0

# ── Load variables ────────────────────────────────────────────────────────────
if [[ ! -f "$REPO_ROOT/variables.sh" ]]; then
  echo "ERROR: variables.sh not found." >&2; exit 1
fi
# shellcheck source=/dev/null
source "$REPO_ROOT/variables.sh"

echo ""
echo "════════════════════════════════════════════════════════"
echo "  Conditional Access Inspector — Post-Deploy Check"
echo "════════════════════════════════════════════════════════"
echo ""
echo "  Prefix: $RESOURCE_PREFIX"
echo "  Resource Group: $RESOURCE_GROUP_NAME"
echo ""

FUNC_NAME="${RESOURCE_PREFIX}-func"
KV_NAME="${RESOURCE_PREFIX}-kv"
SWA_NAME="${RESOURCE_PREFIX}-swa"

# ── Check SWA exists ──────────────────────────────────────────────────────────
info "Checking Static Web App..."
SWA_HOSTNAME=$(az staticwebapp show \
  --name "$SWA_NAME" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query defaultHostname -o tsv 2>/dev/null || true)

if [[ -n "$SWA_HOSTNAME" ]]; then
  pass "SWA exists: $SWA_HOSTNAME"
else
  fail "SWA not found: $SWA_NAME"
fi

# ── Check Function App exists ─────────────────────────────────────────────────
info "Checking Function App..."
FUNC_STATE=$(az functionapp show \
  --name "$FUNC_NAME" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query state -o tsv 2>/dev/null || true)

if [[ "$FUNC_STATE" == "Running" ]]; then
  pass "Function App running: $FUNC_NAME"
elif [[ -n "$FUNC_STATE" ]]; then
  fail "Function App exists but state is: $FUNC_STATE"
else
  fail "Function App not found: $FUNC_NAME"
fi

# ── Check Key Vault exists ────────────────────────────────────────────────────
info "Checking Key Vault..."
KV_URI=$(az keyvault show \
  --name "$KV_NAME" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query properties.vaultUri -o tsv 2>/dev/null || true)

if [[ -n "$KV_URI" ]]; then
  pass "Key Vault exists: $KV_NAME"
else
  fail "Key Vault not found: $KV_NAME"
fi

# ── Check KV secret exists ────────────────────────────────────────────────────
info "Checking Key Vault secret..."
SECRET_STATUS=$(az keyvault secret show \
  --vault-name "$KV_NAME" \
  --name "graph-client-secret" \
  --query "attributes.enabled" -o tsv 2>/dev/null || true)

if [[ "$SECRET_STATUS" == "true" ]]; then
  pass "KV secret 'graph-client-secret' exists and is enabled"
else
  fail "KV secret 'graph-client-secret' not found or disabled"
fi

# ── Check app registrations ───────────────────────────────────────────────────
info "Checking app registrations..."
TEST_APP=$(az ad app list \
  --display-name "Conditional Access Inspector" \
  --query "[0].appId" -o tsv 2>/dev/null || true)

BACKEND_APP=$(az ad app list \
  --display-name "Conditional Access Inspector - Backend" \
  --query "[0].appId" -o tsv 2>/dev/null || true)

if [[ -n "$TEST_APP" && "$TEST_APP" != "None" ]]; then
  pass "Test harness app reg found: $TEST_APP"
else
  fail "Test harness app reg 'Conditional Access Inspector' not found"
fi

if [[ -n "$BACKEND_APP" && "$BACKEND_APP" != "None" ]]; then
  pass "Backend SP app reg found: $BACKEND_APP"
else
  fail "Backend SP app reg 'Conditional Access Inspector - Backend' not found"
fi

# ── Health endpoint check ─────────────────────────────────────────────────────
if [[ -n "$SWA_HOSTNAME" ]]; then
  echo ""
  info "Calling /api/health..."
  HEALTH_URL="https://${SWA_HOSTNAME}/api/health"
  HEALTH_RESPONSE=$(curl -sf --max-time 15 "$HEALTH_URL" 2>/dev/null || true)

  if [[ -z "$HEALTH_RESPONSE" ]]; then
    fail "Health endpoint did not respond: $HEALTH_URL"
  else
    HEALTHY=$(echo "$HEALTH_RESPONSE" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d.get('healthy', False))" 2>/dev/null || echo "false")
    GRAPH_AUTH=$(echo "$HEALTH_RESPONSE" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['checks']['graphAuth'])" 2>/dev/null || echo "unknown")
    AUDIT_LOG=$(echo "$HEALTH_RESPONSE" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['checks']['auditLog'])" 2>/dev/null || echo "unknown")
    POLICY=$(echo "$HEALTH_RESPONSE" | python3 -c "import json,sys; d=json.load(sys.stdin); print(d['checks']['policy'])" 2>/dev/null || echo "unknown")

    if [[ "$HEALTHY" == "True" ]]; then
      pass "Health: healthy=true"
    else
      fail "Health: healthy=false"
    fi

    [[ "$GRAPH_AUTH" == "ok" ]] && pass "graphAuth: ok" || fail "graphAuth: $GRAPH_AUTH"
    [[ "$AUDIT_LOG" == "ok" ]] && pass "auditLog: ok" || fail "auditLog: $AUDIT_LOG"
    [[ "$POLICY" == "ok" ]]    && pass "policy: ok"   || fail "policy: $POLICY"

    if [[ "$GRAPH_AUTH" == "consent_required" || "$AUDIT_LOG" == "consent_required" || "$POLICY" == "consent_required" ]]; then
      echo ""
      echo -e "  ${YELLOW}⚠  Admin consent required.${NC}"
      echo "     Run: bash scripts/bootstrap.sh pre  (to get the consent URL)"
    fi
  fi
fi

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
echo "────────────────────────────────────────────────────────"
if [[ $FAIL_COUNT -eq 0 ]]; then
  echo -e "  ${GREEN}All checks passed ($PASS_COUNT/$((PASS_COUNT + FAIL_COUNT)))${NC}"
  echo ""
  echo "  App: https://${SWA_HOSTNAME}"
else
  echo -e "  ${RED}$FAIL_COUNT check(s) failed${NC} ($PASS_COUNT passed)"
  echo ""
  echo "  See README troubleshooting section for resolution steps."
  exit 1
fi
echo ""
