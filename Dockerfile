# Build the published CLI bundle, then ship only that bundle and its production dependencies.
# The previous single-stage image kept the workspace install, so the scan saw pnpm, npm, and old esbuild binaries.
FROM node:24-trixie-slim AS build
WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm build \
 && pnpm --filter @speckeel/cli deploy --legacy /out

FROM node:24-trixie-slim
RUN apt-get update \
 && apt-get upgrade -y --no-install-recommends \
 && apt-get install -y --no-install-recommends curl \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app
# dist/main.js resolves the site at ../../site/dist and the UI at ./ui.
# Drop esbuild: it is a dev tool and its Go binary is what the image scan flags.
COPY --from=build /out /app/packages/cli
COPY --from=build /app/packages/site/dist /app/packages/site/dist
RUN find /app -type d \( -name esbuild -o -name '@esbuild' \) -print0 | xargs -0 -r rm -rf \
 && find /app -xdev -type f -size +64k -exec grep -l -a -F 'Go buildinf:' {} + | xargs -r rm -f || true
ENV NODE_ENV=production
VOLUME /data
EXPOSE 4545
ENTRYPOINT ["sh", "-c", "chown -R node:node /data && exec su -s /bin/sh node -c 'exec node packages/cli/dist/main.js serve --db /data/speckeel.db --port 4545'"]
