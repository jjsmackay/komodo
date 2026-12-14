# Fork test image: official Komodo Core 2.4.0 with the UI from this branch.
FROM node:26-alpine AS ui-builder
WORKDIR /builder
COPY ./ui ./ui
COPY ./client/core/ts ./client/core/ts
RUN cd client/core/ts && npm ci && npm run build
RUN cd ui && npm ci && npm run build

FROM ghcr.io/moghtech/komodo-core:2.4.0
RUN rm -rf /app/ui
COPY --from=ui-builder /builder/ui/dist /app/ui
LABEL org.opencontainers.image.source=https://github.com/jjsmackay/komodo
