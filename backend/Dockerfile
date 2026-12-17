FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN set -eux; \
    for service in auth catalog orders customers operations admin notifications; do \
      CGO_ENABLED=0 go build -o "/app/${service}" "./cmd/${service}"; \
    done; \
    CGO_ENABLED=0 go build -o /app/launcher ./cmd/railway

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=build /app/ /app/
ENV DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["/app/launcher"]
