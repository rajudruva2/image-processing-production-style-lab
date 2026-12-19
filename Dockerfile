FROM node:22-bookworm-slim

WORKDIR /app

COPY app/package*.json ./
RUN npm install --omit=dev

COPY app/ ./

ENV PORT=3000
EXPOSE 3000

USER node

CMD ["node", "server.js"]
