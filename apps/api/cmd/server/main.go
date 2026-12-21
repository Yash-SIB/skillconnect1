package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/calls"
	"skillconnect/api/internal/database"
	"skillconnect/api/internal/httpapi"
	"skillconnect/api/internal/mvp"
	"skillconnect/api/internal/realtime"
	"skillconnect/api/internal/repository"
	"skillconnect/api/internal/service"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	media, err := calls.LocalDemoFromEnvironment()
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	addr := os.Getenv("API_ADDR")
	if addr == "" {
		addr = "127.0.0.1:8080"
	}

	var pool *pgxpool.Pool
	var health service.Health
	var messaging service.Messaging
	var authorizer realtime.Authorizer
	if url := strings.TrimSpace(os.Getenv("DATABASE_URL")); url != "" {
		var err error
		pool, err = database.Open(ctx, url)
		if err != nil {
			return err
		}
		defer pool.Close()
		health.Database = repository.PostgresHealth{Pool: pool}
		store := repository.Messaging{Pool: pool}
		messaging.Store = store
		messaging.Actions = store
		authorizer = store
	} else {
		log.Print("DATABASE_URL is unset; serving health without a database check")
	}

	hub := realtime.NewHub()
	origins := os.Getenv("WS_ALLOWED_ORIGINS")
	var gateway *mvp.Gateway
	var verifier auth.Verifier
	if os.Getenv("SKILLCONNECT_MVP_ENABLED") == "true" {
		var err error
		gateway, err = mvp.New(pool, addr)
		if err != nil {
			return err
		}
		verifier = gateway
		origins = gateway.Origin()
	}
	if media != nil {
		if err := verifyLocalMediaDemoFixture(ctx, pool); err != nil {
			return err
		}
	}
	socket, err := realtime.NewEndpoint(hub, authorizer, origins)
	if err != nil {
		return err
	}
	messaging.Publisher = hub
	messaging.NotifyConversation = hub.NotifyConversation
	messaging.NotifyMessage = hub.NotifyMessage
	messaging.NotifyUnread = hub.NotifyUnread
	messaging.NotifyPersonal = hub.NotifyPersonal

	router := httpapi.NewRouter(health, messaging, verifier, socket)
	httpapi.Administration{Store: authz.Admin{Pool: pool, Notify: hub.NotifyPermission}}.Register(router, verifier)
	httpapi.Profiles{Store: repository.Messaging{Pool: pool}, Notify: hub.NotifyProfile}.Register(router, verifier)
	httpapi.WorkspaceNavigation{Store: repository.Messaging{Pool: pool}, NotifyPersonal: hub.NotifyPersonal, NotifyConversation: hub.NotifyConversation}.Register(router, verifier)
	if pool != nil {
		httpapi.Notifications{Store: repository.Messaging{Pool: pool}, NotifyPersonal: hub.NotifyPersonal}.Register(router, verifier)
	}
	var handler http.Handler = router
	channels := httpapi.Channels{Store: repository.Messaging{Pool: pool}, NotifyChannel: hub.NotifyChannel, NotifyMeeting: hub.NotifyMeeting}
	if gateway != nil {
		if media != nil {
			channels.Media = media
			invites := calls.Invitations{Pool: pool, Media: media, Notify: hub.NotifyCall}
			invites.Register(router, verifier)
			go invites.Sweep(ctx)
			go channels.Sweep(ctx)
			log.Print("local synthetic media demo enabled; LiveKit admission revocation remains unresolved")
		}
		handler = gateway.Handler(handler)
	}
	channels.Register(router, verifier)
	server := &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	done := make(chan error, 1)
	go func() {
		log.Printf("SkillConnect API listening on %s", addr)
		done <- server.ListenAndServe()
	}()

	var serveErr error
	select {
	case err := <-done:
		if !errors.Is(err, http.ErrServerClosed) {
			serveErr = err
		}
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	httpDone := make(chan error, 1)
	go func() { httpDone <- server.Shutdown(shutdown) }()
	return errors.Join(serveErr, hub.Shutdown(shutdown), <-httpDone)
}
