FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci && npm cache clean --force
COPY . .
RUN DATABASE_URL=postgres://x npx next build
USER node
CMD ["npm","start"]
