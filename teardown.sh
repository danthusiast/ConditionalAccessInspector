#!/usr/bin/env bash
# teardown.sh — Conditional Access Inspector — Resource Cleanup
#
# Prompts separately for each deletion so you can choose what to nuke.
# Re-deploying afterward: bash runme.sh  (bootstrap is idempotent — it will
# reuse existing app registrations if you chose to keep them).

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

# ── Load variables ─────────────────────────────────────────────────────────────
if [[ ! -f "$SCRIPT_DIR/variables.sh" ]]; then
  echo "ERROR: variables.sh not found." >&2; exit 1
fi
# shellcheck source=/dev/null
source "$SCRIPT_DIR/variables.sh"

confirm() {
  local prompt="$1"
  local response
  echo ""
  read -rp "$(echo -e "  ${YELLOW}?${NC} $prompt [y/N]: ")" response
  [[ "${response,,}" == "y" ]]
}

echo ""
echo "════════════════════════════════════════════════════════"
echo "  Conditional Access Inspector — Teardown"
echo "════════════════════════════════════════════════════════"
echo ""
echo "  Resource Group:    $RESOURCE_GROUP_NAME ($SUBSCRIPTION_ID)"
echo "  App Registrations: Conditional Access Inspector"
echo "                     Conditional Access Inspector - Backend"
echo ""
echo "  Each deletion is prompted separately."
echo ""

az account set --subscription "$SUBSCRIPTION_ID" --output none 2>/dev/null || true

DELETED_ANYTHING=false

# ── Azure Resource Group ───────────────────────────────────────────────────────
if confirm "Delete Azure resource group '$RESOURCE_GROUP_NAME' and ALL resources within it?"; then
  RG_EXISTS=$(az group exists --name "$RESOURCE_GROUP_NAME" --output tsv 2>/dev/null || echo "false")
  if [[ "$RG_EXISTS" == "true" ]]; then
    echo -e "  ${CYAN}→${NC} Deleting resource group (runs in background, takes 1-3 minutes)..."
    az group delete \
      --name "$RESOURCE_GROUP_NAME" \
      --subscription "$SUBSCRIPTION_ID" \
      --yes \
      --no-wait
    echo -e "  ${GREEN}✓${NC} Resource group deletion initiated: $RESOURCE_GROUP_NAME"
    DELETED_ANYTHING=true
  else
    echo -e "  ${YELLOW}⚠${NC}  Resource group not found — already deleted?"
  fi
else
  echo "  Skipped resource group deletion."
fi

# ── Test Harness App Registration ──────────────────────────────────────────────
if confirm "Delete Entra app registration 'Conditional Access Inspector' (test harness)?"; then
  APP_ID=$(az ad app list \
    --display-name "Conditional Access Inspector" \
    --query "[0].appId" -o tsv 2>/dev/null || true)

  if [[ -n "$APP_ID" && "$APP_ID" != "None" && "$APP_ID" != "null" ]]; then
    az ad app delete --id "$APP_ID"
    echo -e "  ${GREEN}✓${NC} Deleted app registration: Conditional Access Inspector ($APP_ID)"
    DELETED_ANYTHING=true
  else
    echo -e "  ${YELLOW}⚠${NC}  Not found — already deleted?"
  fi
else
  echo "  Skipped test harness app registration."
fi

# ── Backend Service Principal App Registration ─────────────────────────────────
if confirm "Delete Entra app registration 'Conditional Access Inspector - Backend' (service principal)?"; then
  BACKEND_ID=$(az ad app list \
    --display-name "Conditional Access Inspector - Backend" \
    --query "[0].appId" -o tsv 2>/dev/null || true)

  if [[ -n "$BACKEND_ID" && "$BACKEND_ID" != "None" && "$BACKEND_ID" != "null" ]]; then
    az ad app delete --id "$BACKEND_ID"
    echo -e "  ${GREEN}✓${NC} Deleted app registration: Conditional Access Inspector - Backend ($BACKEND_ID)"
    DELETED_ANYTHING=true
  else
    echo -e "  ${YELLOW}⚠${NC}  Not found — already deleted?"
  fi
else
  echo "  Skipped backend app registration."
fi

# ── Clean up local generated files ────────────────────────────────────────────
if confirm "Remove locally generated files (infra/parameters.json, frontend/.env.local)?"; then
  rm -f "$SCRIPT_DIR/infra/parameters.json"
  rm -f "$SCRIPT_DIR/frontend/.env.local"
  rm -f "/tmp/.cai_bootstrap_secret_${RESOURCE_PREFIX}" 2>/dev/null || true
  echo -e "  ${GREEN}✓${NC} Local generated files removed"
  DELETED_ANYTHING=true
else
  echo "  Skipped local file cleanup."
fi

# ── Summary ───────────────────────────────────────────────────────────────────
echo ""
echo "════════════════════════════════════════════════════════"
if [[ "$DELETED_ANYTHING" == "true" ]]; then
  echo -e "  ${GREEN}Teardown complete.${NC}"
  echo ""
  echo "  Note: Soft-deleted Key Vault may linger for 7 days (purge protection)."
  echo "  If redeploying with the same prefix, the KV name will conflict."
  echo "  Purge manually if needed:"
  echo "    az keyvault purge --name ${RESOURCE_PREFIX}-kv --location $LOCATION"
else
  echo "  Nothing deleted."
fi
echo ""
echo "  To redeploy: bash runme.sh"
echo "════════════════════════════════════════════════════════"
echo ""
