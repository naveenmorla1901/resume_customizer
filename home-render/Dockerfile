# Build from the repository root:
#   docker build -f home-render/Dockerfile -t resume-render .
FROM node:22-bookworm-slim

# Chromium plus fonts with the same metrics as Arial and Times New Roman
# (Liberation), so page breaks match the Cloudflare render.
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-liberation2 fontconfig ca-certificates dumb-init \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app/home-render
COPY home-render/package.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY home-render/server.mjs ./
COPY worker/render-page.mjs /app/worker/

ENV NODE_ENV=production CHROME_PATH=/usr/bin/chromium PORT=8790
USER node
EXPOSE 8790
HEALTHCHECK --interval=60s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8790/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server.mjs"]
