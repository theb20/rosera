FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
# SERVICES est la liste que le lanceur exécute: une seule source, utilisée pour
# compiler puis pour vérifier. Le garde-fou en fin de bloc fait échouer le build
# s'il manque un binaire, car le lanceur, lui, s'arrête au premier absent — et
# avec lui le conteneur entier, qui répond alors 502 sur toutes ses routes sans
# rien dire de plus. C'est ce qui arrive quand un service est ajouté au lanceur
# sans l'être ici. Un test (cmd/railway/image_test.go) garde les deux en phase.
RUN set -eux; \
    SERVICES="auth catalog orders customers operations admin notifications gateway"; \
    for service in $SERVICES adminuser; do \
      CGO_ENABLED=0 go build -o "/app/${service}" "./cmd/${service}"; \
    done; \
    CGO_ENABLED=0 go build -o /app/launcher ./cmd/railway; \
    for service in $SERVICES; do \
      test -x "/app/${service}" || { echo "binaire manquant: /app/${service}" >&2; exit 1; }; \
    done

FROM alpine:3.21
RUN apk add --no-cache ca-certificates
WORKDIR /app
COPY --from=build /app/ /app/
ENV DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["/app/launcher"]
