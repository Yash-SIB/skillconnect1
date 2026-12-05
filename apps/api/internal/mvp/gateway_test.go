package mvp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"testing"

	"skillconnect/api/internal/auth"
)

const fixtureID = "f0000000-0000-4000-8000-000000000002"

func testGateway(t *testing.T) (*Gateway, string) {
	t.Helper()
	raw := bytes.Repeat([]byte{23}, 32)
	gateway := &Gateway{
		host: "127.0.0.1:8080", origin: "http://127.0.0.1:8080",
		accounts: map[string]account{"employee-a": {id: fixtureID, hash: sha256.Sum256(raw)}},
		sessions: make(map[string]loginSession),
		active: func(_ context.Context, id string) (int64, error) {
			if id == fixtureID {
				return 0, nil
			}
			return -1, nil
		},
	}
	return gateway, base64.RawURLEncoding.EncodeToString(raw)
}

func (g *Gateway) signInRequest(account, key string) *http.Request {
	payload, _ := json.Marshal(map[string]string{"account": account, "key": key})
	request := httptest.NewRequest(http.MethodPost, g.origin+"/api/mvp/login", bytes.NewReader(payload))
	request.Header.Set("Origin", g.origin)
	request.Header.Set("Content-Type", "application/json")
	return request
}

func TestLoginFailureStages(t *testing.T) {
	var logs bytes.Buffer
	previous, flags := log.Writer(), log.Flags()
	log.SetOutput(&logs)
	log.SetFlags(0)
	t.Cleanup(func() {
		log.SetOutput(previous)
		log.SetFlags(flags)
	})

	g, correct := testGateway(t)
	wrong := base64.RawURLEncoding.EncodeToString(bytes.Repeat([]byte{42}, 32))
	for _, test := range []struct {
		stage, account, key string
		lookupError         error
		called              bool
	}{
		{stage: "key_format", account: "employee-a", key: "invalid"},
		{stage: "account_not_configured", account: "employee-c", key: correct},
		{stage: "key_mismatch", account: "employee-a", key: wrong},
		{stage: "membership_inactive", account: "employee-a", key: correct, called: true},
		{stage: "membership_lookup_failed", account: "employee-a", key: correct, lookupError: errors.New("private database detail"), called: true},
	} {
		t.Run(test.stage, func(t *testing.T) {
			logs.Reset()
			lookedUp := false
			g.active = func(_ context.Context, id string) (int64, error) {
				lookedUp = true
				if id != fixtureID {
					t.Fatal("unexpected lookup")
				}
				return -1, test.lookupError
			}
			res := httptest.NewRecorder()
			g.Handler(http.NotFoundHandler()).ServeHTTP(res, g.signInRequest(test.account, test.key))
			if res.Code != 401 || res.Body.String() != "{\"error\":\"Sign-in failed.\"}\n" || len(res.Result().Cookies()) != 0 {
				t.Fatal("denial must keep the generic response and issue no cookie")
			}
			if lookedUp != test.called {
				t.Fatal("lookup occurred at the wrong stage")
			}
			if logs.String() != "mvp login denied stage="+test.stage+"\n" {
				t.Fatal("incorrect or non-minimal server diagnostics")
			}
		})
	}
}

func TestSessionDoesNotSurviveReactivation(t *testing.T) {
	g, key := testGateway(t)
	var epoch int64
	g.active = func(context.Context, string) (int64, error) { return epoch, nil }
	issue := func() *http.Cookie {
		t.Helper()
		r := httptest.NewRecorder()
		g.Handler(http.NotFoundHandler()).ServeHTTP(r, g.signInRequest("employee-a", key))
		if r.Code != 200 {
			t.Fatal("login failed")
		}
		return r.Result().Cookies()[0]
	}
	cookie := issue()
	epoch = -1
	if _, err := g.Verify(context.Background(), cookie.Value); err == nil {
		t.Fatal("suspended session remained valid")
	}
	epoch = 2
	if _, err := g.Verify(context.Background(), cookie.Value); err == nil {
		t.Fatal("suspended session revived")
	}
	if _, err := g.Verify(context.Background(), issue().Value); err != nil {
		t.Fatal("new session unavailable")
	}
}

func TestEmployeeSessionsRotateIndependentlyAndRemainBounded(t *testing.T) {
	g, key := testGateway(t)
	handler := g.Handler(http.NotFoundHandler())
	ctx := context.Background()
	login := func(previous *http.Cookie) *http.Cookie {
		t.Helper()
		req := g.signInRequest("employee-a", key)
		if previous != nil {
			req.AddCookie(previous)
		}
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		if res.Code != 200 || len(res.Result().Cookies()) != 1 {
			t.Fatal("login failed")
		}
		return res.Result().Cookies()[0]
	}
	first, second := login(nil), login(nil)
	one, err := g.Verify(ctx, first.Value)
	two, err2 := g.Verify(ctx, second.Value)
	if err != nil || err2 != nil || one.SessionID == two.SessionID || one.EmployeeID != two.EmployeeID {
		t.Fatal("employee sessions were not separately authenticated")
	}
	rotated := login(first)
	if _, err := g.Verify(ctx, first.Value); err == nil {
		t.Fatal("login reused the session presented by that browser")
	}
	logout := httptest.NewRequest(http.MethodPost, g.origin+"/api/mvp/logout", nil)
	logout.Header.Set("Origin", g.origin)
	logout.AddCookie(rotated)
	handler.ServeHTTP(httptest.NewRecorder(), logout)
	if _, err := g.Verify(ctx, rotated.Value); err == nil {
		t.Fatal("logged-out session remained active")
	}
	if _, err := g.Verify(ctx, second.Value); err != nil {
		t.Fatal("logging out one browser signed out another")
	}
	for range sessionsPerEmployee {
		login(nil)
	}
	if len(g.sessions) != sessionsPerEmployee {
		t.Fatalf("session cap was not enforced: %d", len(g.sessions))
	}
	if _, err := g.Verify(ctx, second.Value); err == nil {
		t.Fatal("oldest session survived eviction")
	}
}

func TestLoginGatewaySessionLifecycle(t *testing.T) {
	g, key := testGateway(t)
	const sessionPath = "/api/mvp/session"
	const protectedPath = "/api/v1/protected"
	handler := g.Handler(auth.Require(g, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		principal, _ := auth.PrincipalFromContext(r.Context())
		if principal.EmployeeID != fixtureID {
			t.Fatal("untrusted employee identity")
		}
		w.WriteHeader(http.StatusNoContent)
	})))
	request := func(r *http.Request) *httptest.ResponseRecorder {
		out := httptest.NewRecorder()
		handler.ServeHTTP(out, r)
		return out
	}
	get := func(path string, cookie *http.Cookie) int {
		r := httptest.NewRequest(http.MethodGet, g.origin+path, nil)
		r.Header.Set("Authorization", "Bearer forged")
		if cookie != nil {
			r.AddCookie(cookie)
		}
		return request(r).Code
	}

	wrongOrigin := g.signInRequest("employee-a", key)
	wrongOrigin.Header.Set("Origin", "http://localhost:8080")
	if request(wrongOrigin).Code != 403 {
		t.Fatal("foreign origin reached login")
	}
	wrongType := g.signInRequest("employee-a", key)
	wrongType.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	if request(wrongType).Code != 415 {
		t.Fatal("form body was accepted")
	}
	if get(sessionPath, nil) != 401 || get(protectedPath, nil) != 401 {
		t.Fatal("anonymous request reached protected routes")
	}

	login := request(g.signInRequest("employee-a", key))
	cookies := login.Result().Cookies()
	if login.Code != 200 || len(cookies) != 1 {
		t.Fatal("login without a prior session failed")
	}
	cookie := cookies[0]
	if cookie.Name != cookieName || cookie.Value == "" || !cookie.HttpOnly || cookie.SameSite != http.SameSiteStrictMode ||
		cookie.Path != "/" || cookie.Domain != "" || cookie.MaxAge != int(sessionAge.Seconds()) {
		t.Fatal("session cookie attributes changed")
	}
	if get(sessionPath, cookie) != 200 || get(protectedPath, cookie) != 204 {
		t.Fatal("authenticated requests did not use the cookie")
	}
	logout := httptest.NewRequest(http.MethodPost, g.origin+"/api/mvp/logout", nil)
	logout.Header.Set("Origin", g.origin)
	logout.AddCookie(cookie)
	signedOut := request(logout)
	cleared := signedOut.Result().Cookies()
	if signedOut.Code != 200 || len(cleared) != 1 || cleared[0].Name != cookieName || cleared[0].MaxAge != -1 ||
		get(sessionPath, cookie) != 401 || get(protectedPath, cookie) != 401 {
		t.Fatal("logout did not clear and revoke the session")
	}
}
