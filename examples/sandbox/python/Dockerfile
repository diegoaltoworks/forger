# A worker image for a Python project. Copy it, change it, build it yourself.
FROM debian:bookworm-slim

ARG HARNESS_PACKAGE=@anthropic-ai/claude-code
ARG NODE_MAJOR=22

ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ca-certificates curl git gnupg unzip chromium python3 python3-venv python3-pip \
 && mkdir -p -m 755 /etc/apt/keyrings \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /etc/apt/keyrings/githubcli.gpg \
 && echo "deb [signed-by=/etc/apt/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - \
 && apt-get install -y --no-install-recommends gh nodejs \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://bun.sh/install | BUN_INSTALL=/usr/local bash \
 && curl -LsSf https://astral.sh/uv/install.sh | UV_INSTALL_DIR=/usr/local/bin UV_NO_MODIFY_PATH=1 sh \
 && npm install -g "${HARNESS_PACKAGE}"

ENV CHROME_BIN=/usr/bin/chromium

RUN useradd --create-home --shell /bin/bash worker

# Forger clones into /work and mounts a volume on each cache folder. A new volume takes the owner of the folder it covers.
RUN mkdir -p /work /cache/bun /cache/uv /cache/npm \
 && chown worker /work /cache/bun /cache/uv /cache/npm
USER worker
WORKDIR /work
