FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server server
COPY public public
COPY scripts scripts
COPY bots/brain.wasm bots/blueprint.bin.br bots/
RUN mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DB_FILE=/data/poker.db TRUST_PROXY=1
CMD ["node", "--disable-warning=ExperimentalWarning", "server/index.js"]
