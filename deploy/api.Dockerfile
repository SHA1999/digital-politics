FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --omit=dev --workspace @kshetra/api --workspace @kshetra/core
COPY packages/core/src packages/core/src
COPY apps/api/src apps/api/src
COPY db db
# The API reads the same geography bundle as the browser.
COPY apps/web/public/data geodata
ENV GEO_DIR=/app/geodata
USER node
EXPOSE 8080
CMD ["npm", "start", "-w", "@kshetra/api"]
