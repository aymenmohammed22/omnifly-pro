FROM node:22-slim

# Install system dependencies for SQLite and optional native modules
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ sqlite3 ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package manifest and install dependencies cleanly (handles React 19 peer deps & avoids stale lockfile drift)
COPY package.json ./
RUN npm install --legacy-peer-deps --no-package-lock --no-audit --no-fund

# Copy source code and assets (filtered by .dockerignore)
COPY . .

# Build frontend, backend server bundle (dist/server.cjs), and Electron entrypoints
RUN NODE_OPTIONS="--max-old-space-size=2048" npm run build

# Ensure persistent data and uploads directories exist
RUN mkdir -p /var/data /app/public/uploads

# Expose HTTP port
EXPOSE 3000

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DB_PATH=/var/data/pos.db

CMD ["npm", "start"]
