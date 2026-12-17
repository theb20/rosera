package main

import (
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"sort"
	"strings"
	"syscall"
	"time"
)

type serviceSpec struct {
	name string
	env  map[string]string
}

type runningService struct {
	name string
	cmd  *exec.Cmd
}

type processExit struct {
	name string
	err  error
}

func main() {
	if err := run(); err != nil {
		log.Printf("backend supervisor stopped: %v", err)
		os.Exit(1)
	}
}

func run() error {
	dataDir := envOr("DATA_DIR", "./data")
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		return fmt.Errorf("create data directory: %w", err)
	}

	authPort := envOr("AUTH_PORT", "8081")
	catalogPort := envOr("CATALOG_PORT", "8082")
	ordersPort := envOr("ORDERS_PORT", "8083")
	customersPort := envOr("CUSTOMERS_PORT", "8084")
	operationsPort := envOr("OPERATIONS_PORT", "8085")
	adminPort := envOr("ADMIN_PORT", "8086")
	notificationsPort := envOr("NOTIFICATIONS_PORT", "8087")
	gatewayPort := envOr("PORT", envOr("GATEWAY_PORT", "8080"))

	localURL := func(port string) string {
		return "http://127.0.0.1:" + port
	}

	specs := []serviceSpec{
		{name: "auth", env: map[string]string{
			"DATA_DIR": dataDir, "AUTH_PORT": authPort,
		}},
		{name: "catalog", env: map[string]string{
			"DATA_DIR": dataDir, "CATALOG_PORT": catalogPort,
			"AUTH_URL": localURL(authPort),
		}},
		{name: "orders", env: map[string]string{
			"DATA_DIR": dataDir, "ORDERS_PORT": ordersPort,
			"AUTH_URL": localURL(authPort),
		}},
		{name: "customers", env: map[string]string{
			"DATA_DIR": dataDir, "CUSTOMERS_PORT": customersPort,
			"AUTH_URL": localURL(authPort),
		}},
		{name: "operations", env: map[string]string{
			"DATA_DIR": dataDir, "OPERATIONS_PORT": operationsPort,
			"AUTH_URL": localURL(authPort),
		}},
		{name: "admin", env: map[string]string{
			"DATA_DIR": dataDir, "ADMIN_PORT": adminPort,
		}},
		{name: "notifications", env: map[string]string{
			"DATA_DIR": dataDir, "NOTIFICATIONS_PORT": notificationsPort,
			"AUTH_URL": localURL(authPort),
		}},
		{name: "gateway", env: map[string]string{
			"GATEWAY_PORT":      gatewayPort,
			"AUTH_URL":          localURL(authPort),
			"CATALOG_URL":       localURL(catalogPort),
			"ORDERS_URL":        localURL(ordersPort),
			"CUSTOMERS_URL":     localURL(customersPort),
			"OPERATIONS_URL":    localURL(operationsPort),
			"ADMIN_URL":         localURL(adminPort),
			"NOTIFICATIONS_URL": localURL(notificationsPort),
		}},
	}

	signals := make(chan os.Signal, 1)
	signal.Notify(signals, syscall.SIGINT, syscall.SIGTERM)
	defer signal.Stop(signals)

	exits := make(chan processExit, len(specs))
	children := make([]*runningService, 0, len(specs))
	for _, spec := range specs {
		cmd := exec.Command("/app/" + spec.name)
		cmd.Env = mergeEnv(spec.env)
		cmd.Stdout = os.Stdout
		cmd.Stderr = os.Stderr
		if err := cmd.Start(); err != nil {
			stopChildren(children, exits, 0)
			return fmt.Errorf("start %s: %w", spec.name, err)
		}

		child := &runningService{name: spec.name, cmd: cmd}
		children = append(children, child)
		go func(service *runningService) {
			exits <- processExit{name: service.name, err: service.cmd.Wait()}
		}(child)
		log.Printf("started %s", spec.name)
	}

	select {
	case sig := <-signals:
		log.Printf("received %s; stopping backend services", sig)
		stopChildren(children, exits, 0)
		return nil
	case exited := <-exits:
		stopChildren(children, exits, 1)
		if exited.err != nil {
			return fmt.Errorf("service %s exited: %w", exited.name, exited.err)
		}
		return fmt.Errorf("service %s exited unexpectedly", exited.name)
	}
}

func stopChildren(children []*runningService, exits <-chan processExit, alreadyExited int) {
	for _, child := range children {
		if child.cmd.Process != nil {
			_ = child.cmd.Process.Signal(syscall.SIGTERM)
		}
	}

	remaining := len(children) - alreadyExited
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()

	for remaining > 0 {
		select {
		case <-exits:
			remaining--
		case <-timer.C:
			log.Print("shutdown timed out; killing remaining backend services")
			for _, child := range children {
				if child.cmd.Process != nil {
					_ = child.cmd.Process.Kill()
				}
			}
			for remaining > 0 {
				<-exits
				remaining--
			}
			return
		}
	}
}

func mergeEnv(overrides map[string]string) []string {
	values := make(map[string]string)
	for _, entry := range os.Environ() {
		key, value, ok := strings.Cut(entry, "=")
		if ok {
			values[key] = value
		}
	}
	for key, value := range overrides {
		values[key] = value
	}

	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)

	env := make([]string, 0, len(values))
	for _, key := range keys {
		env = append(env, key+"="+values[key])
	}
	return env
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}
