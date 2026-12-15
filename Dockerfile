FROM node:24-bookworm-slim
WORKDIR /app
# curl: Coolify's health check. gosu: drop root after chowning the data volume.
RUN apt-get update && apt-get install -y --no-install-recommends curl gosu && rm -rf /var/lib/apt/lists/* && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
VOLUME /data
EXPOSE 4545
# Existing Coolify volumes may be root-owned; chown then run as the node user (uid 1000).
ENTRYPOINT ["sh", "-c", "chown -R node:node /data && exec gosu node node packages/cli/src/main.ts serve --db /data/speckeel.db --port 4545"]
