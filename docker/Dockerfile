FROM node:20-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json server/scrcpy-server.json ./server/
COPY server/scripts ./server/scripts
COPY relay/package.json ./relay/
RUN npm ci

COPY tsconfig.base.json ./
COPY client/ ./client/
COPY server/src ./server/src
COPY server/tsconfig.json ./server/
RUN npm run build

FROM node:20-alpine
RUN apk add --no-cache android-tools openssl
WORKDIR /app

COPY package.json package-lock.json ./
COPY client/package.json ./client/
COPY server/package.json server/scrcpy-server.json ./server/
COPY server/scripts ./server/scripts
COPY relay/package.json ./relay/
RUN npm ci --omit=dev --workspace server --include-workspace-root=false
COPY server/licenses ./server/licenses
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

RUN addgroup -S adbmaster && adduser -S adbmaster -G adbmaster \
    && mkdir -p /home/adbmaster/.android /home/adbmaster/.adb-master \
    && chown -R adbmaster:adbmaster /home/adbmaster
USER adbmaster
ENV NODE_ENV=production PORT=3000 CORS_ORIGIN=* HOME=/home/adbmaster
EXPOSE 3000
CMD ["node", "server/dist/index.js"]
