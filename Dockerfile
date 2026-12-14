FROM node:24-bookworm-slim
WORKDIR /app
RUN corepack enable
COPY . .
RUN pnpm install --frozen-lockfile && pnpm build
ENV NODE_ENV=production
VOLUME /data
EXPOSE 4545
CMD ["node", "packages/cli/src/main.ts", "serve", "--db", "/data/speckeel.db", "--port", "4545"]
