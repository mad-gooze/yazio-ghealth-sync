FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json ./
COPY src/ ./src/
USER 1000:1000
ENTRYPOINT ["node", "src/cli.mjs"]
