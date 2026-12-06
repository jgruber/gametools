# syntax=docker/dockerfile:1.6

FROM node:22-alpine
WORKDIR /app

# Sibling package. The ../lan-peer-node repo is brought in as a named
# build context (see docker-compose.yml → build.additional_contexts) so
# the file:../lan-peer-node dep in package.json resolves. The sibling
# stays in the final image because the npm-installed
# node_modules/lan-peer-node is a symlink pointing at it.
COPY --from=lan-peer-node / /app/lan-peer-node/

WORKDIR /app/gametools
ENV NODE_ENV=production \
    PORT=3000

COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi

COPY server.js ./
COPY lib ./lib
COPY public ./public

RUN chown -R node:node /app
USER node
EXPOSE 3000
CMD ["node", "server.js"]
