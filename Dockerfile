FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-fund --no-audit
COPY studio ./studio
COPY core/check-template.js core/check-coverage.js ./core/
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8
RUN apt-get update && apt-get install -y --no-install-recommends python-is-python3 ca-certificates && rm -rf /var/lib/apt/lists/* && mkdir /data && chown node:node /data
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE ./
COPY bin ./bin
COPY core ./core
COPY sdk ./sdk
COPY spec ./spec
COPY examples ./examples
USER node
WORKDIR /data
ENTRYPOINT ["node","/app/bin/orgkit.js"]
CMD ["--help"]
