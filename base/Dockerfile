# ===========================================
# CodeAssess Base Image
# code-server + activity tracking + injection
# ===========================================
FROM node:20-bookworm

LABEL maintainer="CodeAssess"
LABEL description="Base image with code-server and activity tracking"

# Install system dependencies
RUN apt-get update && apt-get install -y \
    curl \
    git \
    sudo \
    procps \
    jq \
    && rm -rf /var/lib/apt/lists/*

# Install yq for YAML parsing
RUN curl -sL https://github.com/mikefarah/yq/releases/download/v4.40.5/yq_linux_amd64 -o /usr/local/bin/yq \
    && chmod +x /usr/local/bin/yq

# Install code-server
RUN curl -fsSL https://code-server.dev/install.sh | sh

# Install common VS Code extensions
RUN code-server --install-extension dbaeumer.vscode-eslint \
    && code-server --install-extension esbenp.prettier-vscode \
    && code-server --install-extension christian-kohler.path-intellisense \
    && code-server --install-extension pkief.material-icon-theme

# Create directories for activity tracking
RUN mkdir -p /var/log/activity/browser-events \
    /var/log/activity/file-events \
    /var/log/activity/terminal \
    /var/log/activity/heartbeats \
    /codeassess/tracking \
    /codeassess/scripts

# Copy tracking system
COPY tracking/ /codeassess/tracking/
RUN cd /codeassess/tracking && npm install --production

# Copy scripts
COPY scripts/ /codeassess/scripts/
RUN chmod +x /codeassess/scripts/*.sh

# Copy code-server config
COPY config/code-server.yaml /root/.config/code-server/config.yaml

# Create workspace directory
RUN mkdir -p /workspace
WORKDIR /workspace

# Fixed ports (always the same)
# 8282 = code-server
# 3456 = activity receiver (internal)
EXPOSE 8282 3456

# Environment defaults
ENV TRACKING_PORT=3456
ENV CODE_SERVER_PORT=8282

# Entrypoint handles everything
ENTRYPOINT ["/codeassess/scripts/entrypoint.sh"]
