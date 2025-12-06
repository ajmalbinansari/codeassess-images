#!/bin/bash
# terminal-logger.sh - Set up terminal command logging via PROMPT_COMMAND
set -e

SESSION_ID="${SESSION_ID:-unknown}"
LOG_DIR="/var/log/activity/terminal"

echo "=========================================="
echo "[TerminalLogger] Setting up terminal logging"
echo "[TerminalLogger] Session: ${SESSION_ID}"
echo "=========================================="

# Create log directory
mkdir -p "$LOG_DIR"
chmod 755 "$LOG_DIR"

# Create the profile.d script for PROMPT_COMMAND logging
# This will be sourced by bash for all interactive shells
cat > /etc/profile.d/activity-tracking.sh << 'PROFILE_EOF'
# CodeAssess Activity Tracking - Terminal Command Logging
# This script logs every command executed in the terminal

# Get session ID from environment (set at container start)
export ACTIVITY_SESSION_ID="${SESSION_ID:-unknown}"
export ACTIVITY_LOG_DIR="/var/log/activity/terminal"
export ACTIVITY_COMMAND_LOG="${ACTIVITY_LOG_DIR}/commands_${ACTIVITY_SESSION_ID}.log"

# Ensure log directory exists
mkdir -p "${ACTIVITY_LOG_DIR}" 2>/dev/null || true

# Function to log commands
__activity_log_command() {
    local exit_code=$?
    local cmd

    # Get the last command from history
    cmd=$(HISTTIMEFORMAT='' history 1 | sed 's/^[ ]*[0-9]\+[ ]*//')

    # Skip empty commands and the logging function itself
    if [ -n "$cmd" ] && [ "$cmd" != "__activity_log_command" ]; then
        # Format: timestamp|session_id|working_directory|exit_code|command
        printf '%s|%s|%s|%d|%s\n' \
            "$(date '+%Y-%m-%dT%H:%M:%S.%3N')" \
            "${ACTIVITY_SESSION_ID}" \
            "$(pwd)" \
            "${exit_code}" \
            "${cmd}" >> "${ACTIVITY_COMMAND_LOG}" 2>/dev/null || true
    fi

    return $exit_code
}

# Add our logging function to PROMPT_COMMAND
# PROMPT_COMMAND runs before each prompt is displayed
if [[ -z "$PROMPT_COMMAND" ]]; then
    PROMPT_COMMAND="__activity_log_command"
elif [[ "$PROMPT_COMMAND" != *"__activity_log_command"* ]]; then
    PROMPT_COMMAND="__activity_log_command; ${PROMPT_COMMAND}"
fi

# Initialize the log file with a session start marker
if [ ! -f "${ACTIVITY_COMMAND_LOG}" ]; then
    echo "$(date '+%Y-%m-%dT%H:%M:%S.%3N')|${ACTIVITY_SESSION_ID}|session_start|0|# Session started" > "${ACTIVITY_COMMAND_LOG}" 2>/dev/null || true
fi
PROFILE_EOF

chmod 644 /etc/profile.d/activity-tracking.sh

echo "[TerminalLogger] Created /etc/profile.d/activity-tracking.sh"

# Also add to .bashrc for the default user (covers more cases)
BASHRC_MARKER="# CodeAssess Activity Tracking"

# Add to root's .bashrc if exists
if [ -f /root/.bashrc ]; then
    if ! grep -q "$BASHRC_MARKER" /root/.bashrc; then
        echo "" >> /root/.bashrc
        echo "$BASHRC_MARKER" >> /root/.bashrc
        echo "source /etc/profile.d/activity-tracking.sh" >> /root/.bashrc
        echo "[TerminalLogger] Added to /root/.bashrc"
    fi
fi

# Create a command log file with header
COMMAND_LOG="${LOG_DIR}/commands_${SESSION_ID}.log"
if [ ! -f "$COMMAND_LOG" ]; then
    echo "$(date '+%Y-%m-%dT%H:%M:%S.%3N')|${SESSION_ID}|${PWD}|0|# Terminal logging initialized" > "$COMMAND_LOG"
    chmod 644 "$COMMAND_LOG"
    echo "[TerminalLogger] Created log file: $COMMAND_LOG"
fi

echo "=========================================="
echo "[TerminalLogger] Setup complete"
echo "[TerminalLogger] Commands will be logged to: $COMMAND_LOG"
echo "=========================================="
