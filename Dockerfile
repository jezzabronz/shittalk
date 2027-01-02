FROM node:24-alpine
RUN apk add --no-cache openssl
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY server.js db.js auth.js cluster.js social.js preview.js zip.js LICENSE* THIRD_PARTY* ./
COPY public ./public
COPY sounds ./sounds
COPY licences ./licences
ARG VERSION=dev
ENV APP_VERSION=$VERSION NODE_ENV=production
EXPOSE 8110 8111
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s CMD ["wget", "-qO-", "http://127.0.0.1:8110/health"]
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
