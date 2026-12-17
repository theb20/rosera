SERVICES := gateway auth catalog orders customers operations admin notifications

.PHONY: build run test fmt docker-up docker-down

fmt:
	gofmt -w ./cmd ./internal

build:
	@for service in $(SERVICES); do \
		echo "Building $$service"; \
		go build -o bin/$$service ./cmd/$$service || exit 1; \
	done

run:
	go run ./cmd/gateway

test:
	go test ./...

docker-up:
	docker compose up --build

docker-down:
	docker compose down
