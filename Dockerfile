FROM node:24-alpine
# FFmpeg turns the Bambu cameras' video into pictures. Alpine's own build is used, so the one from npm is not downloaded.
RUN apk add --no-cache ffmpeg tzdata
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js THIRD-PARTY.md ./
COPY lib ./lib
COPY desktop ./desktop
COPY public ./public
RUN mkdir /data /link && chown node:node /data /link
ENV NODE_ENV=production PRINT_BENCH_SERVER=1 PRINT_BENCH_DATA=/data PORT=8484
USER node
VOLUME /data
EXPOSE 8484
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/me`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
