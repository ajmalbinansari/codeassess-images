#!/bin/bash
# inject.sh - Inject tracking.js into code-server HTML and modify CSP
set -e

CODE_SERVER_DIR="/usr/lib/code-server"
SESSION_ID="${SESSION_ID:-unknown}"
TRACKING_PORT="${TRACKING_PORT:-3456}"
TRACKING_JS="/codeassess/tracking/tracking.js"

echo "=========================================="
echo "[Inject] Code-Server Tracking Injection"
echo "[Inject] Session: ${SESSION_ID}"
echo "=========================================="

# Find workbench.html
WORKBENCH_HTML=""
PRIMARY_PATH="${CODE_SERVER_DIR}/lib/vscode/out/vs/code/browser/workbench/workbench.html"

if [ -f "$PRIMARY_PATH" ]; then
    WORKBENCH_HTML="$PRIMARY_PATH"
    echo "[Inject] Found workbench.html at primary location"
else
    echo "[Inject] Primary location not found, searching..."
    WORKBENCH_HTML=$(find ${CODE_SERVER_DIR} -name "workbench.html" -type f 2>/dev/null | head -1)
fi

if [ -z "$WORKBENCH_HTML" ] || [ ! -f "$WORKBENCH_HTML" ]; then
    echo "[Inject] ERROR: Could not find workbench.html"
    exit 1
fi

echo "[Inject] Target: $WORKBENCH_HTML"

# Restore from backup if exists
BACKUP_FILE="${WORKBENCH_HTML}.original"
if [ -f "$BACKUP_FILE" ]; then
    cp "$BACKUP_FILE" "$WORKBENCH_HTML"
    echo "[Inject] Restored from backup"
else
    cp "$WORKBENCH_HTML" "$BACKUP_FILE"
    echo "[Inject] Created backup"
fi

# ==========================================
# Step 1: Prepare the script content
# ==========================================
if [ ! -f "$TRACKING_JS" ]; then
    echo "[Inject] ERROR: tracking.js not found at $TRACKING_JS"
    exit 1
fi

echo "[Inject] Preparing inline script..."

# Create the exact script content (what goes between <script> and </script>)
TEMP_CONTENT=$(mktemp)
printf "window.__TRACKING_SESSION_ID__='%s';\nwindow.__TRACKING_RECEIVER_URL__='http://localhost:%s';\n" "${SESSION_ID}" "${TRACKING_PORT}" > "$TEMP_CONTENT"
cat "$TRACKING_JS" >> "$TEMP_CONTENT"

# Remove trailing newline - browsers hash exact content without trailing newline
perl -pi -e 'chomp if eof' "$TEMP_CONTENT"

# Calculate SHA-256 hash - must match exactly what browser calculates
# Using printf '%s' to avoid any extra characters from echo
SCRIPT_HASH=$(printf '%s' "$(cat "$TEMP_CONTENT")" | openssl dgst -sha256 -binary | base64)
echo "[Inject] Script hash: sha256-${SCRIPT_HASH}"

# ==========================================
# Step 2: Modify CSP in server-main.js
# ==========================================
SERVER_MAIN="${CODE_SERVER_DIR}/lib/vscode/out/server-main.js"
SERVER_MAIN_BACKUP="${SERVER_MAIN}.original"

if [ -f "$SERVER_MAIN" ]; then
    echo "[Inject] Modifying CSP in server-main.js..."

    if [ ! -f "$SERVER_MAIN_BACKUP" ]; then
        cp "$SERVER_MAIN" "$SERVER_MAIN_BACKUP"
    else
        cp "$SERVER_MAIN_BACKUP" "$SERVER_MAIN"
    fi

    # Add script hash to CSP script-src (use | as delimiter since hash contains /)
    sed -i "s|'unsafe-eval'|'unsafe-eval' 'sha256-${SCRIPT_HASH}'|g" "$SERVER_MAIN"

    # Add http://localhost:* to connect-src to allow fetch to activity receiver
    sed -i "s|connect-src 'self'|connect-src 'self' http://localhost:*|g" "$SERVER_MAIN"

    echo "[Inject] CSP modified with script hash and connect-src"
fi

# ==========================================
# Step 3: Inject tracking script into HTML
# ==========================================
echo "[Inject] Injecting inline tracking script..."

# Create full script tag - content must EXACTLY match what we hashed
TEMP_SCRIPT=$(mktemp)
printf '<script>' > "$TEMP_SCRIPT"
cat "$TEMP_CONTENT" >> "$TEMP_SCRIPT"
printf '</script>' >> "$TEMP_SCRIPT"

# Use sed with 'r' command to read file contents literally (no escape interpretation)
# This preserves backslashes like \n in the JavaScript code
sed -i "/<head>/r $TEMP_SCRIPT" "$WORKBENCH_HTML"

rm -f "$TEMP_SCRIPT" "$TEMP_CONTENT"

# Verify
if grep -q "TRACKING_SESSION_ID" "$WORKBENCH_HTML"; then
    echo "[Inject] SUCCESS: Tracking script injected"
    echo "[Inject] Session: ${SESSION_ID}"
    echo "[Inject] Receiver: http://localhost:${TRACKING_PORT}"
else
    echo "[Inject] WARNING: Injection verification failed!"
    exit 1
fi

echo "=========================================="
echo "[Inject] Injection complete"
echo "=========================================="
