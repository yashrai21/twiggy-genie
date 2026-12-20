# Single container: Twiggy commerce API + MCP server (/mcp) + Genie web app.
# NODE_IMAGE can point at a mirror, e.g. public.ecr.aws/docker/library/node:22-slim
ARG NODE_IMAGE=node:22-slim
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/agent/package.json packages/agent/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build -w @twiggy/web

FROM ${NODE_IMAGE}
WORKDIR /app
ENV NODE_ENV=production PORT=8787
COPY --from=build /app /app
RUN useradd --system --uid 10001 twiggy && mkdir -p /app/.pglite && chown -R twiggy /app/.pglite
USER twiggy
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "apps/server/src/main.ts"]
