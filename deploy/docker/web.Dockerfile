FROM node:24-alpine3.23 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json vite.config.ts ./
COPY scripts/build-production.mjs scripts/check-production-bundle.mjs ./scripts/
COPY public ./public
COPY src ./src
COPY backend/src ./backend/src
RUN npm run build:prod

FROM nginx:stable-alpine
RUN apk upgrade --no-cache
COPY --from=build /app/dist /usr/share/nginx/html
COPY deploy/docker/nginx.conf /etc/nginx/nginx.conf
USER 1000:1000
ENTRYPOINT ["nginx", "-g", "daemon off;"]
