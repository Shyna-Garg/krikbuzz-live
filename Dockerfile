FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libgomp1 gosu && rm -rf /var/lib/apt/lists/*
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY model.sh ./
ARG BUNDLE_MODEL=yes
RUN if [ "$BUNDLE_MODEL" = yes ]; then sh model.sh; fi
COPY *.js ./
COPY public ./public
COPY entrypoint.sh ./
ENV DATA_DIR=/data PORT=3000
EXPOSE 3000
ENTRYPOINT ["sh","entrypoint.sh"]
CMD ["node","server.js"]
