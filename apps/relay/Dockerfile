FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.json ./
COPY src ./src
RUN npx -y typescript@5.9.3 -p tsconfig.json

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV RELAY_HOST=0.0.0.0
ENV RELAY_PORT=8787
ENV RELAY_DATA_FILE=/data/relay-store.json
COPY package.json ./
COPY --from=builder /app/dist ./dist
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "dist/index.js"]
