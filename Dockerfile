FROM node:22-alpine
WORKDIR /app
COPY package.json index.js tools-schema.json server.json glama.json README.md LICENSE SKILL.md ./
ENTRYPOINT ["node", "index.js"]
