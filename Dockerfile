# Multi-stage Backend Dockerfile
FROM node:20-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY package*.json ./
COPY src ./src
COPY db ./db
COPY scripts ./scripts
COPY public ./public

EXPOSE 3000
CMD ["node", "src/server.js"]
