package mvp

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"skillconnect/api/internal/auth"
)

const Workspace = "f0000000-0000-4000-8000-000000000001"
const cookieName = "skillconnect-mvp"
const sessionAge = 2 * time.Hour
const sessionsPerEmployee = 5

var errDenied = errors.New("invalid MVP session")

type account struct {
	id   string
	hash [32]byte
}

type loginSession struct {
	principal auth.Principal
	digest    [32]byte
	expires   time.Time
	epoch     int64
	order     uint64
}

type Gateway struct {
	accounts        map[string]account
	active          func(context.Context, string) (int64, error)
	origin          string
	host            string
	proxy           *httputil.ReverseProxy
	mu              sync.Mutex
	sessions        map[string]loginSession
	sessionSequence uint64
	window          time.Time
	attempts        int
}

func loopbackAddress(address string) bool {
	host, port, err := net.SplitHostPort(address)
	number, parseErr := strconv.Atoi(port)
	return err == nil && parseErr == nil && host == "127.0.0.1" && number > 0 && number <= 65535
}

func New(pool *pgxpool.Pool, address string) (*Gateway, error) {
	requiredDatabase := "skillconnect_mvp"
	if os.Getenv("SKILLCONNECT_MVP_RBAC_TEST") == "true" {
		if !rbacTestBuild {
			return nil, errors.New("MVP RBAC test mode requires the skillconnect_rbac_test build tag")
		}
		requiredDatabase = "skillconnect_rbac_test"
	}
	if pool == nil || !loopbackAddress(address) {
		return nil, errors.New("MVP requires a 127.0.0.1 listener and a PostgreSQL connection pool")
	}
	config := pool.Config().ConnConfig
	if (config.Host != "127.0.0.1" && config.Host != "localhost") || len(config.Fallbacks) != 0 {
		return nil, errors.New("MVP requires a loopback PostgreSQL host without connection fallbacks")
	}
	if config.Database != requiredDatabase {
		return nil, errors.New("MVP requires the dedicated local " + requiredDatabase + " database")
	}
	g := &Gateway{
		accounts: make(map[string]account), sessions: make(map[string]loginSession),
		host: address, origin: "http://" + address,
		active: func(ctx context.Context, id string) (int64, error) {
			ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
			defer cancel()
			var epoch int64
			err := pool.QueryRow(ctx, "SELECT coalesce((SELECT w.rbac_auth_epoch FROM public.users u JOIN public.workspace_members w ON w.user_id=u.id WHERE u.id=$1 AND w.workspace_id=$2 AND u.disabled_at IS NULL AND w.removed_at IS NULL AND NOT w.rbac_suspended),-1)", id, Workspace).Scan(&epoch)
			return epoch, err
		},
	}
	hashes := make(map[[32]byte]bool)
	for _, entry := range []struct {
		name, env string
		optional  bool
	}{
		{"employee-a", "MVP_EMPLOYEE_A_KEY_HASH", false},
		{"employee-b", "MVP_EMPLOYEE_B_KEY_HASH", false},
		{"employee-c", "MVP_EMPLOYEE_C_KEY_HASH", true},
	} {
		value := os.Getenv(entry.env)
		if value == "" && entry.optional {
			continue
		}
		decoded, err := hex.DecodeString(value)
		if err != nil || len(decoded) != 32 {
			return nil, errors.New("configure valid MVP access-key hashes")
		}
		hash := [32]byte(decoded)
		if hashes[hash] {
			return nil, errors.New("MVP access keys must be distinct")
		}
		hashes[hash] = true
		// Resolve the local-only account through its provisioned fixture record.
		var id string
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		err = pool.QueryRow(ctx, `SELECT min(u.id::text) FROM public.users u JOIN public.workspace_members w ON w.user_id=u.id
			WHERE w.workspace_id=$1 AND lower(u.email)=$2 AND u.oidc_subject IS NULL GROUP BY w.workspace_id HAVING count(*)=1`,
			Workspace, entry.name+"@example.test").Scan(&id)
		cancel()
		if err != nil {
			return nil, errors.New("provision the configured local MVP accounts before starting the gateway")
		}
		g.accounts[entry.name] = account{id: id, hash: hash}
	}
	webAddr := os.Getenv("MVP_WEB_ADDR")
	if webAddr == "" {
		webAddr = "127.0.0.1:3000"
	}
	if !loopbackAddress(webAddr) || webAddr == address {
		return nil, errors.New("MVP web upstream must use a different 127.0.0.1 address")
	}
	upstream := &url.URL{Scheme: "http", Host: webAddr}
	g.proxy = &httputil.ReverseProxy{Rewrite: func(r *httputil.ProxyRequest) {
		r.SetURL(upstream)
		r.Out.Header.Del("Cookie")
		r.Out.Header.Del("Authorization")
	}}
	return g, nil
}

func (g *Gateway) Origin() string { return g.origin }

func (g *Gateway) Verify(ctx context.Context, token string) (auth.Principal, error) {
	raw, err := base64.RawURLEncoding.Strict().DecodeString(token)
	if err != nil || len(raw) != 32 || len(token) != 43 {
		return auth.Principal{}, errDenied
	}
	digest := sha256.Sum256(raw)
	g.mu.Lock()
	var matched loginSession
	for _, session := range g.sessions {
		if subtle.ConstantTimeCompare(digest[:], session.digest[:]) == 1 {
			matched = session
		}
	}
	g.mu.Unlock()
	if matched.expires.Before(time.Now()) {
		return auth.Principal{}, errDenied
	}
	if epoch, err := g.active(ctx, matched.principal.EmployeeID); err != nil || epoch < 0 || epoch != matched.epoch {
		return auth.Principal{}, errDenied
	}
	g.mu.Lock()
	current, valid := g.sessions[matched.principal.SessionID]
	g.mu.Unlock()
	if !valid || !current.expires.After(time.Now()) {
		return auth.Principal{}, errDenied
	}
	return matched.principal, nil
}

func (g *Gateway) revokeCookie(request *http.Request) {
	cookie, err := request.Cookie(cookieName)
	if err != nil {
		return
	}
	raw, err := base64.RawURLEncoding.Strict().DecodeString(cookie.Value)
	if err != nil || len(raw) != 32 || len(cookie.Value) != 43 {
		return
	}
	digest := sha256.Sum256(raw)
	g.mu.Lock()
	defer g.mu.Unlock()
	for id, session := range g.sessions {
		if subtle.ConstantTimeCompare(digest[:], session.digest[:]) == 1 {
			delete(g.sessions, id)
		}
	}
}

func (g *Gateway) addSession(session loginSession, now time.Time) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var oldest loginSession
	count := 0
	for id, existing := range g.sessions {
		if !existing.expires.After(now) {
			delete(g.sessions, id)
		} else if existing.principal.EmployeeID == session.principal.EmployeeID {
			count++
			if oldest.order == 0 || existing.order < oldest.order {
				oldest = existing
			}
		}
	}
	if count >= sessionsPerEmployee {
		delete(g.sessions, oldest.principal.SessionID)
	}
	g.sessionSequence++
	session.order = g.sessionSequence
	g.sessions[session.principal.SessionID] = session
}

func (g *Gateway) allowAttempt() bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if time.Since(g.window) >= time.Minute {
		g.window = time.Now()
		g.attempts = 0
	}
	g.attempts++
	return g.attempts <= 12
}

func jsonResponse(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (g *Gateway) login(w http.ResponseWriter, r *http.Request) {
	if !g.allowAttempt() {
		jsonResponse(w, 429, map[string]string{"error": "Try again in one minute."})
		return
	}
	if r.Header.Get("Content-Type") != "application/json" {
		jsonResponse(w, 415, nil)
		return
	}
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	decoder.DisallowUnknownFields()
	var body struct {
		Account string
		Key     string
	}
	if decoder.Decode(&body) != nil || decoder.Decode(new(any)) != io.EOF {
		jsonResponse(w, 400, map[string]string{"error": "Invalid sign-in request."})
		return
	}
	entry, known := g.accounts[body.Account]
	raw, err := base64.RawURLEncoding.Strict().DecodeString(body.Key)
	digest := sha256.Sum256(raw)
	match := subtle.ConstantTimeCompare(digest[:], entry.hash[:])
	var stage string
	var epoch int64
	switch {
	case err != nil || len(raw) != 32 || len(body.Key) != 43:
		stage = "key_format"
	case !known:
		stage = "account_not_configured"
	case match != 1:
		stage = "key_mismatch"
	default:
		var lookupErr error
		epoch, lookupErr = g.active(r.Context(), entry.id)
		if lookupErr != nil {
			stage = "membership_lookup_failed"
		} else if epoch < 0 {
			stage = "membership_inactive"
		}
	}
	if stage != "" {
		log.Printf("mvp login denied stage=%s", stage)
		jsonResponse(w, 401, map[string]string{"error": "Sign-in failed."})
		return
	}
	var token, sessionID [32]byte
	if _, err = rand.Read(token[:]); err != nil {
		jsonResponse(w, 503, nil)
		return
	}
	if _, err = rand.Read(sessionID[:]); err != nil {
		jsonResponse(w, 503, nil)
		return
	}
	g.revokeCookie(r)
	now := time.Now()
	g.addSession(loginSession{
		principal: auth.Principal{EmployeeID: entry.id, SessionID: hex.EncodeToString(sessionID[:])},
		digest:    sha256.Sum256(token[:]), expires: now.Add(sessionAge), epoch: epoch,
	}, now)
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: base64.RawURLEncoding.EncodeToString(token[:]), Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: int(sessionAge.Seconds())})
	jsonResponse(w, 200, map[string]bool{"ok": true})
}

func (g *Gateway) Handler(api http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != g.host {
			jsonResponse(w, 403, nil)
			return
		}
		path := r.URL.Path
		if strings.HasPrefix(path, "/api/") || path == "/health" {
			r.Header.Del("Authorization")
			if r.Method != http.MethodGet && r.Method != http.MethodHead {
				origins := r.Header.Values("Origin")
				if len(origins) != 1 || origins[0] != g.origin {
					jsonResponse(w, 403, nil)
					return
				}
			}
			cookie, _ := r.Cookie(cookieName)
			if cookie != nil {
				r.Header.Set("Authorization", "Bearer "+cookie.Value)
			}
			switch {
			case path == "/api/mvp/login" && r.Method == http.MethodPost:
				g.login(w, r)
			case path == "/api/mvp/session" && r.Method == http.MethodGet:
				if cookie == nil {
					jsonResponse(w, 401, nil)
					return
				}
				if _, err := g.Verify(r.Context(), cookie.Value); err != nil {
					jsonResponse(w, 401, nil)
					return
				}
				jsonResponse(w, 200, map[string]string{"workspaceId": Workspace})
			case path == "/api/mvp/logout" && r.Method == http.MethodPost:
				g.revokeCookie(r)
				http.SetCookie(w, &http.Cookie{Name: cookieName, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: -1})
				jsonResponse(w, 200, map[string]bool{"ok": true})
			default:
				api.ServeHTTP(w, r)
			}
			return
		}
		g.proxy.ServeHTTP(w, r)
	})
}
