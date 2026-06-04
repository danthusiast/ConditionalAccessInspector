#!/usr/bin/env bash
# runme.sh — Conditional Access Inspector — End-to-End Deployment
#
# Prerequisites:
#   1. Copy variables.sh.example → variables.sh and fill in your values
#   2. Ensure required tools are installed (see README Prerequisites)
#   3. Run: az login
#
# This script pauses between each major phase so you can review output
# and abort if something looks wrong (Ctrl+C at any pause prompt).

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; BOLD='\033[1m'; NC='\033[0m'

# ── Helpers ───────────────────────────────────────────────────────────────────
header() {
  echo ""
  echo -e "${BOLD}════════════════════════════════════════════════════════${NC}"
  echo -e "${BOLD}  $*${NC}"
  echo -e "${BOLD}════════════════════════════════════════════════════════${NC}"
  echo ""
}

pause() {
  local msg="${1:-Press Enter to continue, or Ctrl+C to abort...}"
  echo ""
  echo -e "${YELLOW}──────────────────────────────────────────────────────${NC}"
  read -rp "  $msg"
  echo -e "${YELLOW}──────────────────────────────────────────────────────${NC}"
  echo ""
}

check_tool() {
  local tool="$1" min_ver="$2" check_cmd="$3"
  if ! command -v "$tool" &>/dev/null; then
    echo "  ✗ $tool: NOT FOUND (required: $min_ver)"
    return 1
  fi
  local ver
  ver=$(eval "$check_cmd" 2>/dev/null | head -1 || echo "unknown")
  echo "  ✓ $tool: $ver"
}

# ── Load variables ────────────────────────────────────────────────────────────
if [[ ! -f "$SCRIPT_DIR/variables.sh" ]]; then
  echo ""
  echo "ERROR: variables.sh not found."
  echo "  cp variables.sh.example variables.sh"
  echo "  # Then fill in your values"
  exit 1
fi
# shellcheck source=/dev/null
source "$SCRIPT_DIR/variables.sh"

for var in SUBSCRIPTION_ID TENANT_ID RESOURCE_GROUP_NAME LOCATION RESOURCE_PREFIX; do
  [[ -z "${!var:-}" ]] && { echo "ERROR: $var not set in variables.sh"; exit 1; }
done

# ── Tool version checks ───────────────────────────────────────────────────────
header "Pre-Flight Checks"

echo "Toolchain:"
check_tool "az"   "2.20.0+" "az version --query '\"azure-cli\"' -o tsv"
check_tool "node" "20.x"    "node --version"
check_tool "npm"  "9.x"     "npm --version"
check_tool "func" "4.x"     "func --version"
check_tool "swa"  "2.0.2+"  "swa --version"

# SWA CLI version gate
SWA_VER=$(swa --version 2>/dev/null | head -1 || echo "0.0.0")
SWA_MAJOR=$(echo "$SWA_VER" | cut -d. -f1)
SWA_MINOR=$(echo "$SWA_VER" | cut -d. -f2)
SWA_PATCH=$(echo "$SWA_VER" | cut -d. -f3)
if [[ "$SWA_MAJOR" -lt 2 ]] || { [[ "$SWA_MAJOR" -eq 2 ]] && [[ "$SWA_MINOR" -eq 0 ]] && [[ "$SWA_PATCH" -lt 2 ]]; }; then
  echo ""
  echo "ERROR: SWA CLI must be >= 2.0.2 (found: $SWA_VER)"
  echo "  Fix: npm install -g @azure/static-web-apps-cli@latest"
  exit 1
fi

echo ""
echo "Deployment target:"
echo "  Subscription:   $SUBSCRIPTION_ID"
echo "  Resource Group: $RESOURCE_GROUP_NAME"
echo "  Location:       $LOCATION"
echo "  Prefix:         $RESOURCE_PREFIX"

pause "Pre-flight complete. Press Enter to begin deployment..."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 1 — App Registrations (Entra)
# ─────────────────────────────────────────────────────────────────────────────
header "Step 1 / 5 — App Registrations (bootstrap pre-phase)"

bash "$SCRIPT_DIR/scripts/bootstrap.sh" pre

pause "Step 1 done. Review the output above — note the admin consent URL.
  Press Enter to deploy Azure infrastructure (Bicep)..."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 2 — Deploy Infrastructure (Bicep)
# ─────────────────────────────────────────────────────────────────────────────
header "Step 2 / 5 — Deploy Azure Infrastructure (Bicep)"

echo -e "${CYAN}→${NC} Ensuring resource group exists: $RESOURCE_GROUP_NAME"
az group create \
  --name "$RESOURCE_GROUP_NAME" \
  --location "$LOCATION" \
  --output none
echo -e "${GREEN}✓${NC} Resource group ready"

DEPLOY_NAME="cai-deploy-$(date +%Y%m%d%H%M%S)"
echo -e "${CYAN}→${NC} Running Bicep deployment: $DEPLOY_NAME"

az deployment group create \
  --name "$DEPLOY_NAME" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --template-file "$SCRIPT_DIR/infra/main.bicep" \
  --parameters "$SCRIPT_DIR/infra/parameters.json" \
  --output table

echo -e "${GREEN}✓${NC} Infrastructure deployed"

pause "Step 2 done. Press Enter to run post-deploy configuration (KV, app settings, redirect URI)..."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 3 — Post-Deploy Configuration
# ─────────────────────────────────────────────────────────────────────────────
header "Step 3 / 5 — Post-Deploy Configuration (bootstrap post-phase)"

bash "$SCRIPT_DIR/scripts/bootstrap.sh" post

pause "Step 3 done. Press Enter to build and deploy the Azure Function backend..."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 4 — Deploy Backend (Azure Functions)
# ─────────────────────────────────────────────────────────────────────────────
header "Step 4 / 5 — Build & Deploy Backend (Azure Functions)"

cd "$SCRIPT_DIR/backend"

echo -e "${CYAN}→${NC} Installing dependencies..."
npm install

echo -e "${CYAN}→${NC} Building TypeScript..."
npm run build

echo -e "${CYAN}→${NC} Publishing to Azure Functions..."
func azure functionapp publish "${RESOURCE_PREFIX}-func" --typescript

cd "$SCRIPT_DIR"
echo -e "${GREEN}✓${NC} Backend deployed"

pause "Step 4 done. Press Enter to build and deploy the React frontend..."

# ─────────────────────────────────────────────────────────────────────────────
# STEP 5 — Deploy Frontend (Static Web App)
# ─────────────────────────────────────────────────────────────────────────────
header "Step 5 / 5 — Build & Deploy Frontend (Static Web App)"

cd "$SCRIPT_DIR/frontend"

echo -e "${CYAN}→${NC} Installing dependencies..."
npm install

echo -e "${CYAN}→${NC} Building React app..."
npm run build

echo -e "${CYAN}→${NC} Retrieving SWA deployment token..."
SWA_TOKEN=$(az staticwebapp secrets list \
  --name "${RESOURCE_PREFIX}-swa" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query "properties.apiKey" -o tsv)

echo -e "${CYAN}→${NC} Deploying to Static Web App..."
swa deploy ./dist \
  --deployment-token "$SWA_TOKEN" \
  --env production

cd "$SCRIPT_DIR"
echo -e "${GREEN}✓${NC} Frontend deployed"

# ─────────────────────────────────────────────────────────────────────────────
# Done
# ─────────────────────────────────────────────────────────────────────────────
header "Deployment Complete"

SWA_HOSTNAME=$(az staticwebapp show \
  --name "${RESOURCE_PREFIX}-swa" \
  --resource-group "$RESOURCE_GROUP_NAME" \
  --query defaultHostname -o tsv)

echo "  App URL:    https://${SWA_HOSTNAME}"
echo "  Health:     https://${SWA_HOSTNAME}/api/health"
echo ""
echo "  Remaining manual steps (see Step 3 output above for details):"
echo "    1. Grant admin consent for Graph permissions"
echo "    2. Assign users to 'Conditional Access Inspector' in Enterprise Apps"
echo "    3. Verify CA policies target this app"
echo ""
echo "  Validate deployment:"
echo "    bash scripts/post-deploy-check.sh"
echo ""
echo "  When done testing, tear down resources:"
echo "    bash teardown.sh"
