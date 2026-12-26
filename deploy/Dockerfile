# Builds the web app and the server into one image.
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine
WORKDIR /app/backend
ENV NODE_ENV=production
COPY backend/package*.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY --from=web /web/dist /app/frontend/dist
EXPOSE 4000
# Tables are created or updated automatically every time the server starts.
CMD ["sh", "-c", "node scripts/migrate.js && node src/server.js"]
