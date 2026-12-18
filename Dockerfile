FROM node:24-alpine
# FFmpeg turns the Bambu cameras' video into pictures.
RUN apk add --no-cache ffmpeg tzdata
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
# The cameras use FFmpeg 6.1, the version the app is tested with: newer builds, such as Alpine's, can't open the Bambu cameras' encrypted video.
# Only this one package may run its install step, which downloads that build from the ffmpeg-static project. Alpine's stays as a fallback.
RUN npm rebuild ffmpeg-static && node -e "const f = require('ffmpeg-static'); require('node:fs').accessSync(f); console.log('Camera video tool:', f)"
COPY server.js THIRD-PARTY.md ./
COPY lib ./lib
COPY desktop ./desktop
COPY public ./public
COPY apps/ready ./apps/ready
RUN mkdir /data /link && chown node:node /data /link
ENV NODE_ENV=production PRINT_BENCH_SERVER=1 PRINT_BENCH_DATA=/data PORT=8484
USER node
VOLUME /data
EXPOSE 8484
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT}/api/me`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.js"]
