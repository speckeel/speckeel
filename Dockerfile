FROM node:24-bookworm-slim
WORKDIR /app
# curl: Coolify's health check runs it inside the container.
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/* && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
VOLUME /data
EXPOSE 4545
CMD ["node", "packages/cli/src/main.ts", "serve", "--db", "/data/speckeel.db", "--port", "4545"]
