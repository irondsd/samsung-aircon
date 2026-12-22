FROM oven/bun:1.4.5-debian

# The AC only speaks TLS 1.0, which needs curl built against OpenSSL.
RUN apt-get update \
    && apt-get install -y --no-install-recommends curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production
COPY tsconfig.json server.ts ./
COPY src ./src
COPY web ./web

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4780 \
    AC_CREDENTIALS=/credentials \
    AC_DATA=/data

USER bun
EXPOSE 4780
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD bun -e 'const r = await fetch("http://127.0.0.1:4780/api/health"); process.exit(r.ok ? 0 : 1)'
CMD ["bun", "server.ts"]
