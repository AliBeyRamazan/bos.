FROM node:24-alpine3.23 AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine3.23 AS runtime
RUN apk upgrade --no-cache \
    && apk add --no-cache postgresql18-client \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
        /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production TZ=Asia/Baku HOST=0.0.0.0 PORT=5000
WORKDIR /app/backend
COPY --from=build /app/backend/dist ./dist
COPY --from=build /app/backend/node_modules ./node_modules
COPY backend/package.json ./
COPY backend/scripts ./scripts
COPY deploy/docker/entrypoint.mjs deploy/docker/operations.mjs deploy/docker/operations-schedule.mjs deploy/docker/bootstrap-admin.mjs ./operations/
USER node
ENTRYPOINT ["node", "operations/entrypoint.mjs"]
CMD ["dist/server.js"]
