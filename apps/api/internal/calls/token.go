package calls

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/service"
)

const Route = "POST /api/v1/conversations/{id}/calls/token"
const lifetime = 2 * time.Minute

var uuid = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

type Membership interface {
	CallParticipant(context.Context, string, string) (string, error)
	ScreenShareAllowed(context.Context, string, string) (bool, error)
}

type Handler struct {
	members       Membership
	endpoint, key string
	secret        []byte
	now           func() time.Time
}

// LocalDemoFromEnvironment reads configuration before the server binds a port.
func LocalDemoFromEnvironment() (*Handler, error) {
	flag := os.Getenv("SKILLCONNECT_LOCAL_MEDIA_DEMO")
	endpoint, key, secret := os.Getenv("LIVEKIT_URL"), os.Getenv("LIVEKIT_API_KEY"), os.Getenv("LIVEKIT_API_SECRET")
	if (flag == "" || flag == "false") && endpoint == "" && key == "" && secret == "" {
		return nil, nil
	}
	if !localMediaDemoBuild || flag != "true" || os.Getenv("SKILLCONNECT_MVP_ENABLED") != "true" || os.Getenv("SKILLCONNECT_MVP_RBAC_TEST") == "true" {
		return nil, errors.New("LiveKit media requires the local demo build, explicit opt-in and synthetic MVP gateway; clear media settings to start messaging")
	}

	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "ws" || u.Hostname() != "127.0.0.1" || u.User != nil ||
		u.Path != "" || u.RawQuery != "" || u.ForceQuery || strings.Contains(endpoint, "#") {
		return nil, errors.New("local media demo requires a bare loopback ws URL")
	}
	port, err := strconv.ParseUint(u.Port(), 10, 16)
	if err != nil || port == 0 || strings.TrimSpace(key) == "" || len(strings.TrimSpace(secret)) < 32 {
		return nil, errors.New("local media demo requires a loopback port and dedicated LiveKit credentials with a secret of at least 32 bytes")
	}

	return &Handler{endpoint: u.String(), key: key, secret: []byte(secret), now: time.Now}, nil
}

func respond(w http.ResponseWriter, status int, body map[string]string) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	principal, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		respond(w, 401, map[string]string{"error": "Sign-in required."})
		return
	}
	if r.ContentLength != 0 || !uuid.MatchString(r.PathValue("id")) {
		respond(w, 400, map[string]string{"error": "Expected a DM ID and an empty body."})
		return
	}
	id := r.PathValue("id")
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	name, err := h.members.CallParticipant(ctx, principal.EmployeeID, id)
	if errors.Is(err, service.ErrNotFound) || errors.Is(err, service.ErrForbidden) {
		respond(w, 404, map[string]string{"error": "Direct conversation not available."})
		return
	}
	if err != nil {
		respond(w, 503, map[string]string{"error": "Calling is unavailable."})
		return
	}
	screen, err := h.members.ScreenShareAllowed(ctx, principal.EmployeeID, id)
	if err != nil {
		respond(w, 503, nil)
		return
	}
	h.issueRoom(w, principal.EmployeeID, name, "skillconnect-dm-"+id, 2, true, screen)
}

const meetingCapacity = 24

func (h *Handler) IssueMeeting(w http.ResponseWriter, employee, name, id string, camera, screen bool) {
	h.issueRoom(w, employee, name, "skillconnect-meeting-"+id, meetingCapacity, camera, screen)
}

func (h *Handler) issueRoom(w http.ResponseWriter, employee, name, room string, capacity int, camera, screen bool) {
	sources := []string{"microphone"}
	if screen {
		sources = append(sources, "screen_share")
	}
	if camera {
		sources = append(sources, "camera")
	}
	now := h.now().UTC()
	claims := jwt.MapClaims{
		"iss": h.key, "sub": employee, "name": name, "nbf": now.Unix(), "exp": now.Add(lifetime).Unix(),
		"video": map[string]any{
			"roomJoin": true, "room": room, "canPublish": true, "canSubscribe": true,
			"canPublishData": false, "canUpdateOwnMetadata": false, "canPublishSources": sources,
		},
		"roomConfig": map[string]int{"maxParticipants": capacity},
	}
	token, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(h.secret)
	if err != nil {
		respond(w, 503, map[string]string{"error": "Calling is unavailable."})
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_ = json.NewEncoder(w).Encode(map[string]any{"url": h.endpoint, "token": token, "can_share_screen": screen})
}

func (h *Handler) roomCommand(ctx context.Context, action, id string) error {
	return h.manageRoom(ctx, action, "skillconnect-call-"+id, 2)
}

func (h *Handler) PrepareMeeting(ctx context.Context, id string) error {
	return h.manageRoom(ctx, "CreateRoom", "skillconnect-meeting-"+id, meetingCapacity)
}

func (h *Handler) CloseMeeting(ctx context.Context, id string) error {
	return h.manageRoom(ctx, "DeleteRoom", "skillconnect-meeting-"+id, meetingCapacity)
}

func (h *Handler) manageRoom(ctx context.Context, action, room string, capacity int) error {
	ctx, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	args := map[string]any{"room": room}
	if action == "CreateRoom" {
		args = map[string]any{"name": room, "maxParticipants": capacity, "emptyTimeout": 90, "departureTimeout": 30}
	}
	raw, err := json.Marshal(args)
	if err != nil {
		return err
	}
	claims := jwt.MapClaims{"iss": h.key, "exp": h.now().Add(time.Minute).Unix(), "video": map[string]bool{"roomCreate": true}}
	proof, err := jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString(h.secret)
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, "POST", "http"+strings.TrimPrefix(h.endpoint, "ws")+"/twirp/livekit.RoomService/"+action, bytes.NewReader(raw))
	if err != nil {
		return err
	}
	request.Header.Set("Authorization", "Bearer "+proof)
	request.Header.Set("Content-Type", "application/json")
	client := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	if response.StatusCode == 200 || (action == "DeleteRoom" && response.StatusCode == 404) {
		return nil
	}
	return errors.New("LiveKit room operation failed")
}
