# AGY Party：零运行时 npm 依赖，Node 24 直接执行 TypeScript 源码并使用内置 node:sqlite
FROM node:24-alpine

ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    DATA_DIR=/app/data

RUN apk add --no-cache tzdata python3 py3-pillow && \
    mkdir -p /app/data /app/sf && \
    chown -R node:node /app/data /app/sf

WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public

USER node
EXPOSE 8320

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8320)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "--disable-warning=ExperimentalWarning", "--max-old-space-size=192", "--max-semi-space-size=2", "src/main.ts"]
