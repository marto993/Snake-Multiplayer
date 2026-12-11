# syntax = docker/dockerfile:1

ARG NODE_VERSION=26.15.0
FROM node:${NODE_VERSION}-slim AS base

LABEL fly_launch_runtime="Node.js"

# Node.js app lives here
WORKDIR /app

# Set production environment
ENV NODE_ENV="production"

# Throw-away build stage to reduce size of final image (keeps npm's cache out of it).
# No compiler needed: no native modules, the database is node:sqlite
FROM base AS build

# Install node modules (only production ones: nothing is built, nodemon is for local dev)
COPY package.json ./
RUN npm install --omit=dev

# Copy application code
COPY . .

# Final stage for app image
FROM base

# Only the sqlite3 CLI, to look into the database from `fly ssh console`
RUN apt-get update -qq && \
    apt-get install --no-install-recommends -y sqlite3 && \
    rm -rf /var/lib/apt/lists/*

# Copy built application
COPY --from=build /app /app

# Create directory for database with proper permissions
RUN mkdir -p /app/data && chown -R node:node /app/data

# Use non-root user for security
USER node

# Start the server by default, this can be overwritten at runtime
EXPOSE 3000
CMD [ "npm", "run", "start" ]