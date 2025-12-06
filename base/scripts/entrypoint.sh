#!/bin/bash
set -e

# ===========================================
# CodeAssess Entrypoint
# Manifest-driven service startup
# ===========================================

WORKSPACE_DIR="/workspace"
MANIFEST_FILE="${WORKSPACE_DIR}/codeassess.yml"
SESSION_ID="${SESSION_ID:-session-$(date +%s)}"

export SESSION_ID

echo "=========================================="
echo "CodeAssess Development Environment"
echo "=========================================="
echo "Session ID: ${SESSION_ID}"
echo "=========================================="

# ===========================================
# 1. Clone GitHub repository (if provided)
# ===========================================
if [ -n "$GITHUB_REPO_URL" ]; then
    echo ""
    echo "[Startup] Cloning GitHub repository..."
    echo "[Startup] URL: $GITHUB_REPO_URL"

    # Determine source branch to clone from
    SOURCE_BRANCH="${GITHUB_BRANCH:-main}"

    # Build the clone URL with token if provided
    if [ -n "$GITHUB_TOKEN" ]; then
        # Insert token into URL: https://TOKEN@github.com/...
        CLONE_URL=$(echo "$GITHUB_REPO_URL" | sed "s|https://|https://${GITHUB_TOKEN}@|")
    else
        CLONE_URL="$GITHUB_REPO_URL"
    fi

    # Clone into workspace
    echo "[Startup] Cloning branch: $SOURCE_BRANCH"
    rm -rf "${WORKSPACE_DIR}/"* 2>/dev/null || true
    rm -rf "${WORKSPACE_DIR}/."* 2>/dev/null || true

    if git clone --branch "$SOURCE_BRANCH" --single-branch "$CLONE_URL" "${WORKSPACE_DIR}"; then
        echo "[Startup] Repository cloned successfully"

        cd "${WORKSPACE_DIR}"

        # Configure git user for commits
        git config user.email "candidate@codeassess.dev"
        git config user.name "CodeAssess Candidate"

        # Create session branch (candidates work on their own branch, not main)
        SESSION_BRANCH="session/${SESSION_ID}"
        echo "[Startup] Creating session branch: $SESSION_BRANCH"
        git checkout -b "$SESSION_BRANCH"

        # Reset remote to clean URL (remove token from URL for security)
        git remote set-url origin "$GITHUB_REPO_URL"

        # Note: No credentials stored in container
        # Push will be handled by backend with fresh token on submit/terminate

        echo "[Startup] Working on branch: $SESSION_BRANCH"
        echo "[Startup] Note: Changes will be pushed on session submit"
    else
        echo "[Startup] ERROR: Failed to clone repository"
        echo "[Startup] Continuing without repository..."
    fi
else
    echo ""
    echo "[Startup] No GITHUB_REPO_URL provided, skipping clone"
fi

# ===========================================
# 2. Setup terminal logging
# ===========================================
echo ""
echo "[Startup] Setting up terminal logging..."
/codeassess/scripts/terminal-logger.sh

# ===========================================
# 3. Inject tracking into code-server
# ===========================================
echo ""
echo "[Startup] Injecting tracking script..."
/codeassess/scripts/inject.sh

# ===========================================
# 4. Start activity receiver (always runs)
# ===========================================
echo ""
echo "[Startup] Starting activity receiver on port ${TRACKING_PORT}..."
cd /codeassess/tracking && node activity-receiver.js &
RECEIVER_PID=$!
echo "[Startup] Activity receiver PID: $RECEIVER_PID"

# ===========================================
# 5. Start file watcher (always runs)
# ===========================================
echo ""
echo "[Startup] Starting file watcher..."
cd /codeassess/tracking && WORKSPACE_PATH=/workspace USE_POLLING=true node file-watcher.js &
WATCHER_PID=$!
echo "[Startup] File watcher PID: $WATCHER_PID"

# Give tracking services time to start
sleep 2

# ===========================================
# 6. Run setup commands from manifest
# ===========================================
if [ -f "$MANIFEST_FILE" ]; then
    echo ""
    echo "[Startup] Found codeassess.yml, reading configuration..."

    # Get working directory from manifest (default: /workspace)
    WORK_DIR=$(yq -r '.workdir // "/workspace"' "$MANIFEST_FILE")
    cd "$WORK_DIR"

    # Run setup commands
    SETUP_COUNT=$(yq -r '.setup | length // 0' "$MANIFEST_FILE")
    if [ "$SETUP_COUNT" -gt 0 ]; then
        echo "[Startup] Running $SETUP_COUNT setup commands..."
        for i in $(seq 0 $((SETUP_COUNT - 1))); do
            CMD=$(yq -r ".setup[$i]" "$MANIFEST_FILE")
            echo "[Setup] Running: $CMD"
            eval "$CMD" || echo "[Setup] Warning: Command failed: $CMD"
        done
    fi
else
    echo ""
    echo "[Startup] No codeassess.yml found, using defaults..."

    # Default: if package.json exists, run npm install
    if [ -f "${WORKSPACE_DIR}/package.json" ]; then
        echo "[Startup] Found package.json, running npm install..."
        cd "$WORKSPACE_DIR" && npm install
    fi
fi

# ===========================================
# 7. Start code-server (always runs)
# ===========================================
echo ""
echo "=========================================="
echo "Starting code-server on port ${CODE_SERVER_PORT}..."
echo "=========================================="

# Determine which directory to open
if [ -f "$MANIFEST_FILE" ]; then
    OPEN_DIR=$(yq -r '.workdir // "/workspace"' "$MANIFEST_FILE")
else
    OPEN_DIR="/workspace"
fi

code-server --bind-addr 0.0.0.0:${CODE_SERVER_PORT} --auth none "$OPEN_DIR" &
CODE_SERVER_PID=$!
echo "[Startup] code-server PID: $CODE_SERVER_PID"

# Wait for code-server to start
sleep 3

# ===========================================
# 8. Start services from manifest
# ===========================================
SERVICE_PIDS=()

if [ -f "$MANIFEST_FILE" ]; then
    SERVICE_COUNT=$(yq -r '.services | length // 0' "$MANIFEST_FILE")

    if [ "$SERVICE_COUNT" -gt 0 ]; then
        echo ""
        echo "=========================================="
        echo "Starting $SERVICE_COUNT services from manifest..."
        echo "=========================================="

        for i in $(seq 0 $((SERVICE_COUNT - 1))); do
            SERVICE_NAME=$(yq -r ".services[$i].name" "$MANIFEST_FILE")
            SERVICE_CMD=$(yq -r ".services[$i].command" "$MANIFEST_FILE")
            SERVICE_PORT=$(yq -r ".services[$i].port // \"\"" "$MANIFEST_FILE")
            SERVICE_DIR=$(yq -r ".services[$i].workdir // \"$OPEN_DIR\"" "$MANIFEST_FILE")

            echo "[Service] Starting '$SERVICE_NAME': $SERVICE_CMD"
            if [ -n "$SERVICE_PORT" ]; then
                echo "[Service] Port: $SERVICE_PORT"
            fi

            cd "$SERVICE_DIR" && eval "$SERVICE_CMD" &
            SERVICE_PIDS+=($!)
        done
    fi
else
    # No manifest - check for SERVICES_CONFIG env var (JSON)
    if [ -n "$SERVICES_CONFIG" ]; then
        echo ""
        echo "[Startup] Starting services from SERVICES_CONFIG..."
        echo "$SERVICES_CONFIG" | jq -c '.[]' | while read service; do
            CMD=$(echo "$service" | jq -r '.command')
            PORT=$(echo "$service" | jq -r '.port // ""')
            echo "[Service] Starting: $CMD (port: $PORT)"
            cd "$WORKSPACE_DIR" && eval "$CMD" &
        done
    fi
fi

# ===========================================
# Cleanup handler
# ===========================================
cleanup() {
    echo ""
    echo "=========================================="
    echo "[Shutdown] Stopping services..."
    echo "=========================================="

    # Kill all tracked processes
    kill $RECEIVER_PID $WATCHER_PID $CODE_SERVER_PID ${SERVICE_PIDS[@]} 2>/dev/null || true

    wait 2>/dev/null || true

    echo "[Shutdown] All services stopped"
}

trap cleanup SIGTERM SIGINT EXIT

# ===========================================
# Startup complete
# ===========================================
echo ""
echo "=========================================="
echo "All services started successfully!"
echo "=========================================="
echo ""
echo "Access points:"
echo "  code-server: http://localhost:${CODE_SERVER_PORT}"
echo "  Activity stats: http://localhost:${TRACKING_PORT}/stats"

if [ -f "$MANIFEST_FILE" ]; then
    SERVICE_COUNT=$(yq -r '.services | length // 0' "$MANIFEST_FILE")
    if [ "$SERVICE_COUNT" -gt 0 ]; then
        echo ""
        echo "Services:"
        for i in $(seq 0 $((SERVICE_COUNT - 1))); do
            SERVICE_NAME=$(yq -r ".services[$i].name" "$MANIFEST_FILE")
            SERVICE_PORT=$(yq -r ".services[$i].port // \"n/a\"" "$MANIFEST_FILE")
            echo "  $SERVICE_NAME: http://localhost:$SERVICE_PORT"
        done
    fi
fi

echo ""
echo "Session ID: ${SESSION_ID}"
echo "=========================================="
echo ""

# Wait for any process to exit
wait -n

# If we get here, a process exited - clean up
cleanup
