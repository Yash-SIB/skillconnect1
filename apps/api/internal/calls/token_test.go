package calls

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/service"
)

const employee = "f0000000-0000-4000-8000-000000000002"
const conversation = "f0000000-0000-4000-8000-000000000005"

type verifier struct{}

func (verifier) Verify(_ context.Context, value string) (auth.Principal, error) {
	if value != "valid" {
		return auth.Principal{}, errors.New("expired")
	}
	return auth.Principal{EmployeeID: employee, SessionID: "current"}, nil
}

type lookup func(context.Context, string, string) (string, error)

func (l lookup) CallParticipant(ctx context.Context, id, dm string) (string, error) {
	return l(ctx, id, dm)
}

func (l lookup) ScreenShareAllowed(context.Context, string, string) (bool, error) { return true, nil }

func TestVoiceGrantCanExcludeScreen(t *testing.T) {
	h := &Handler{endpoint: "ws://127.0.0.1:7880", key: "fixture", secret: []byte("fixture-signing-key"), now: time.Now}
	w := httptest.NewRecorder()
	h.IssueMeeting(w, employee, "Employee A", conversation, false, false)
	var response struct {
		Token  string `json:"token"`
		Screen bool   `json:"can_share_screen"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil || response.Screen {
		t.Fatal("unexpected connection response")
	}
	token, err := jwt.Parse(response.Token, func(*jwt.Token) (any, error) { return h.secret, nil }, jwt.WithValidMethods([]string{"HS256"}))
	if err != nil || !token.Valid {
		t.Fatal("invalid test grant")
	}
	video := token.Claims.(jwt.MapClaims)["video"].(map[string]any)
	sources := video["canPublishSources"].([]any)
	if len(sources) != 1 || sources[0] != "microphone" {
		t.Fatal("unauthorized track source in voice grant")
	}
}

func TestTokenAuthorization(t *testing.T) {
	now := time.Now().UTC().Truncate(time.Second)
	for _, tc := range []struct {
		label, credential, body string
		memberError             error
		status                  int
	}{
		{"no session", "", "", nil, 401},
		{"expired session", "expired", "", nil, 401},
		{"channel", "valid", "", service.ErrNotFound, 404},
		{"nonmember", "valid", "", service.ErrForbidden, 404},
		{"forged body", "valid", "{\"identity\":\"other\",\"room\":\"chosen\"}", nil, 400},
		{"approved", "valid", "", nil, 200},
	} {
		t.Run(tc.label, func(t *testing.T) {
			lookups := 0
			secret := []byte("test-key-held-by-server")
			handler := &Handler{endpoint: "ws://127.0.0.1:7880", key: "test-key", secret: secret, now: func() time.Time { return now },
				members: lookup(func(_ context.Context, id, dm string) (string, error) {
					lookups++
					if id != employee || dm != conversation {
						t.Fatal("unexpected identity or room")
					}
					return "Employee A", tc.memberError
				}),
			}
			mux := http.NewServeMux()
			mux.Handle(Route, auth.Require(verifier{}, handler))
			r := httptest.NewRequest("POST", "/api/v1/conversations/"+conversation+"/calls/token", strings.NewReader(tc.body))
			r.Header.Set("X-Employee-ID", "forged")
			if tc.credential != "" {
				r.Header.Set("Authorization", "Bearer "+tc.credential)
			}
			w := httptest.NewRecorder()
			mux.ServeHTTP(w, r)
			if w.Code != tc.status || !strings.Contains(w.Header().Get("Cache-Control"), "no-store") {
				t.Fatalf("unexpected response %d", w.Code)
			}
			if tc.status != 200 {
				if (tc.status == 400 || tc.status == 401) && lookups != 0 {
					t.Fatal("untrusted request reached authorization lookup")
				}
				return
			}
			var response struct {
				URL    string `json:"url"`
				Token  string `json:"token"`
				Screen bool   `json:"can_share_screen"`
			}
			if json.Unmarshal(w.Body.Bytes(), &response) != nil || response.URL != handler.endpoint || !response.Screen {
				t.Fatal("invalid connection response")
			}
			if strings.Contains(w.Body.String(), string(secret)) {
				t.Fatal("signing secret exposed")
			}
			parse := func(at time.Time) (*jwt.Token, error) {
				return jwt.Parse(response.Token, func(*jwt.Token) (any, error) { return secret, nil },
					jwt.WithValidMethods([]string{"HS256"}), jwt.WithTimeFunc(func() time.Time { return at }), jwt.WithIssuer(handler.key), jwt.WithSubject(employee), jwt.WithExpirationRequired())
			}
			token, err := parse(now)
			if err != nil || !token.Valid {
				t.Fatal("invalid signed participant token")
			}
			claims := token.Claims.(jwt.MapClaims)
			video := claims["video"].(map[string]any)
			if video["room"] != "skillconnect-dm-"+conversation || video["roomJoin"] != true || video["canPublishData"] != false || len(video["canPublishSources"].([]any)) != 3 || video["canPublishSources"].([]any)[1] != "screen_share" || video["canPublishSources"].([]any)[2] != "camera" {
				t.Fatal("invalid media scope")
			}
			if _, err := parse(now.Add(lifetime)); !errors.Is(err, jwt.ErrTokenExpired) {
				t.Fatal("token did not expire")
			}
		})
	}
}
