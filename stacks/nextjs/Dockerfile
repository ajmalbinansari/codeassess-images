# ===========================================
# CodeAssess Next.js Stack
# Extends base with Next.js specific tooling
# ===========================================
ARG BASE_IMAGE=ghcr.io/ajmalbinansari/codeassess-base:latest
FROM ${BASE_IMAGE}

LABEL maintainer="CodeAssess"
LABEL description="Next.js development environment"
LABEL stack="nextjs"

# Install Next.js specific VS Code extensions
RUN code-server --install-extension bradlc.vscode-tailwindcss \
    && code-server --install-extension formulahendry.auto-rename-tag

# Pre-cache Next.js dependencies (optional, speeds up npm install)
RUN npm install -g create-next-app@latest

# Expose common Next.js ports
# 3000 = default Next.js dev server
# 3001 = alternative port
EXPOSE 3000 3001

# Default environment for Next.js
ENV WATCHPACK_POLLING=true
ENV NEXT_TELEMETRY_DISABLED=1
