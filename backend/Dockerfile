FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod ./
COPY . .
ARG SERVICE
RUN CGO_ENABLED=0 go build -o /app/server ./cmd/${SERVICE}

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=build /app/server /app/server
ENV DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["/app/server"]
