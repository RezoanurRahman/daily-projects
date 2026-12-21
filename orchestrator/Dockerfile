FROM node:22-bookworm

ARG CODEX_VERSION=0.154.0
ARG PLAYWRIGHT_VERSION=1.64.1
RUN apt-get update \
    && apt-get install --no-install-recommends -y python3 make g++ git curl \
    && npm install -g @openai/codex@${CODEX_VERSION} \
    && npx --yes playwright@${PLAYWRIGHT_VERSION} install-deps chromium \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /work
