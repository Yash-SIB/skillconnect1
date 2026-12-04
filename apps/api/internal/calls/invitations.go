package calls

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"skillconnect/api/internal/auth"
	"skillconnect/api/internal/authz"
	"skillconnect/api/internal/service"
)

type Invitations struct {
	Pool   *pgxpool.Pool
	Notify func(string, string)
	Media  *Handler
}

type invitation struct {
	ID             string
	ConversationID string
	CallerID       string
	CalleeID       string
	CallerTab      string
	CalleeTab      string
	Kind           string
	Status         string
}

const columns = "id::text, conversation_id::text, caller_id::text, callee_id::text, caller_tab, coalesce(callee_tab,''), kind, status"
const eligible = "SELECT 1 FROM call_dm_members d WHERE d.conversation_id=c.conversation_id AND ((d.low_id=c.caller_id AND d.high_id=c.callee_id) OR (d.high_id=c.caller_id AND d.low_id=c.callee_id)) AND rbac_conversation_can(c.caller_id,c.conversation_id,'call.join') AND rbac_conversation_can(c.callee_id,c.conversation_id,'call.join')"

func scan(row pgx.Row) (invitation, error) {
	var c invitation
	err := row.Scan(&c.ID, &c.ConversationID, &c.CallerID, &c.CalleeID, &c.CallerTab, &c.CalleeTab, &c.Kind, &c.Status)
	return c, err
}

func (s Invitations) Register(router *http.ServeMux, verifier auth.Verifier) {
	router.Handle("POST /api/v1/conversations/{id}/calls", auth.Require(verifier, http.HandlerFunc(s.start)))
	router.Handle("GET /api/v1/calls/active", auth.Require(verifier, http.HandlerFunc(s.current)))
	router.Handle("POST /api/v1/calls/{id}/{action}", auth.Require(verifier, http.HandlerFunc(s.action)))
}

func (s Invitations) Sweep(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			scanCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
			s.expire(scanCtx)
			s.retireUnavailable(scanCtx)
			s.retryRoomClosure(scanCtx)
			cancel()
		}
	}
}

func (s Invitations) expire(ctx context.Context) {
	rows, err := s.Pool.Query(ctx, "UPDATE calls SET status='missed',ended_at=now() WHERE status='ringing' AND expires_at<=now() RETURNING caller_id::text,callee_id::text")
	if err != nil {
		return
	}
	type participants struct{ a, b string }
	var recipients []participants
	for rows.Next() {
		var p participants
		if rows.Scan(&p.a, &p.b) == nil {
			recipients = append(recipients, p)
		}
	}
	rows.Close()
	if rows.Err() != nil {
		return
	}
	for _, p := range recipients {
		s.Notify(p.a, p.b)
	}
}

func (s Invitations) start(w http.ResponseWriter, r *http.Request) {
	p, _ := auth.PrincipalFromContext(r.Context())
	dm, tab := r.PathValue("id"), r.Header.Get("X-Call-Tab")
	var input struct {
		ID   string
		Kind string
	}
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	d.DisallowUnknownFields()
	if d.Decode(&input) != nil || d.Decode(new(any)) != io.EOF || !uuid.MatchString(input.ID) ||
		!uuid.MatchString(dm) || !uuid.MatchString(tab) || (input.Kind != "voice" && input.Kind != "video") {
		fail(w, 400)
		return
	}
	ctx := r.Context()
	s.expire(ctx)
	var c invitation
	status := 503
	changed := false
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		// Serialize issuance across both ends of overlapping invitations.
		if _, err := tx.Exec(ctx, "SELECT pg_advisory_xact_lock(746360811)"); err != nil {
			return err
		}
		if err := authz.ConversationLock(ctx, tx, dm); err != nil {
			if errors.Is(err, service.ErrNotFound) {
				status = 404
				return nil
			}
			return err
		}
		if err := authz.RequireConversation(ctx, tx, p.EmployeeID, dm, "call.start"); err != nil {
			if errors.Is(err, service.ErrNotFound) {
				status = 404
				return nil
			}
			return err
		}
		var peer string
		err := tx.QueryRow(ctx, "SELECT CASE WHEN low_id=$1 THEN high_id ELSE low_id END FROM call_dm_members WHERE conversation_id=$2 AND $1 IN (low_id,high_id) AND rbac_conversation_can(CASE WHEN low_id=$1 THEN high_id ELSE low_id END,$2,'call.accept') AND rbac_conversation_can(CASE WHEN low_id=$1 THEN high_id ELSE low_id END,$2,'call.join')", p.EmployeeID, dm).Scan(&peer)
		if errors.Is(err, pgx.ErrNoRows) {
			status = 404
			return nil
		}
		if err != nil {
			return err
		}
		existing, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM calls WHERE id=$1", input.ID))
		if err == nil {
			if existing.CallerID != p.EmployeeID || existing.ConversationID != dm || existing.CallerTab != tab || existing.Kind != input.Kind {
				status = 409
				return nil
			}
			c, status = existing, 200
			return nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		var busy bool
		if err := tx.QueryRow(ctx, "SELECT EXISTS(SELECT 1 FROM calls WHERE status IN ('ringing','accepted') AND (caller_id IN ($1,$2) OR callee_id IN ($1,$2))) OR EXISTS (SELECT 1 FROM calls WHERE caller_id=$1 AND created_at>now()-interval '5 seconds')", p.EmployeeID, peer).Scan(&busy); err != nil {
			return err
		}
		if busy {
			status = 409
			return nil
		}
		c, err = scan(tx.QueryRow(ctx, "INSERT INTO calls(id,conversation_id,caller_id,callee_id,caller_tab,kind,status,caller_screen_granted,callee_screen_granted) VALUES($1,$2,$3,$4,$5,$6,'ringing',false,false) RETURNING "+columns, input.ID, dm, p.EmployeeID, peer, tab, input.Kind))
		if err == nil {
			changed, status = true, 201
		}
		return err
	})
	if err != nil || status >= 400 {
		if err != nil {
			status = 503
		}
		fail(w, status)
		return
	}
	if changed {
		s.Notify(c.CallerID, c.CalleeID)
	}
	respond(w, status, map[string]string{"id": c.ID})
}

func fail(w http.ResponseWriter, status int) {
	respond(w, status, map[string]string{"error": http.StatusText(status)})
}

func (s Invitations) current(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, _ := auth.PrincipalFromContext(ctx)
	s.expire(ctx)
	tab := r.Header.Get("X-Call-Tab")
	var id, dm, kind, state, peer, role, owner string
	err := s.Pool.QueryRow(ctx, "SELECT c.id::text,c.conversation_id::text,c.kind,c.status, CASE WHEN c.caller_id=$1 THEN b.display_name ELSE a.display_name END, CASE WHEN c.caller_id=$1 THEN 'caller' ELSE 'callee' END, CASE WHEN c.caller_id=$1 THEN c.caller_tab ELSE coalesce(c.callee_tab,'') END FROM calls c JOIN users a ON a.id=c.caller_id JOIN users b ON b.id=c.callee_id WHERE $1 IN(c.caller_id,c.callee_id) AND (c.status IN('ringing','accepted') OR c.ended_at>now()-interval '1 minute') AND EXISTS("+eligible+") ORDER BY (c.status IN('ringing','accepted')) DESC, c.created_at DESC LIMIT 1", p.EmployeeID).Scan(&id, &dm, &kind, &state, &peer, &role, &owner)
	if errors.Is(err, pgx.ErrNoRows) {
		respond(w, 200, map[string]string{})
		return
	}
	if err != nil {
		fail(w, 503)
		return
	}
	owned := "no"
	if owner != "" && owner == tab {
		owned = "yes"
	}
	respond(w, 200, map[string]string{"id": id, "conversationId": dm, "kind": kind, "status": state, "peer": peer, "role": role, "owned": owned})
}

func (s Invitations) action(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	p, _ := auth.PrincipalFromContext(ctx)
	id, action, tab := r.PathValue("id"), r.PathValue("action"), r.Header.Get("X-Call-Tab")
	if !uuid.MatchString(id) || !uuid.MatchString(tab) || r.ContentLength != 0 {
		fail(w, 400)
		return
	}
	if action == "token" {
		s.token(w, r, p.EmployeeID, id, tab)
		return
	}
	s.expire(ctx)
	var c invitation
	status := 503
	changed := false
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if err := lockCallWorkspace(ctx, tx, id, p.EmployeeID); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				status = 404
				return nil
			}
			return err
		}
		row, err := scan(tx.QueryRow(ctx, "SELECT "+columns+" FROM calls c WHERE id=$1 AND $2 IN(caller_id,callee_id) AND EXISTS("+eligible+") FOR UPDATE", id, p.EmployeeID))
		if errors.Is(err, pgx.ErrNoRows) {
			status = 404
			return nil
		}
		if err != nil {
			return err
		}
		c = row
		permission := "call.end"
		if action == "accept" {
			permission = "call.accept"
		}
		if err := authz.RequireConversation(ctx, tx, p.EmployeeID, c.ConversationID, permission); err != nil {
			if errors.Is(err, service.ErrNotFound) {
				status = 404
				return nil
			}
			return err
		}
		next, expected, allowed := "", "", false
		switch action {
		case "accept":
			next, expected, allowed = "accepted", "ringing", p.EmployeeID == c.CalleeID && (c.CalleeTab == "" || c.CalleeTab == tab)
		case "decline":
			next, expected, allowed = "declined", "ringing", p.EmployeeID == c.CalleeID
		case "cancel":
			next, expected, allowed = "cancelled", "ringing", p.EmployeeID == c.CallerID
		case "end":
			next, expected, allowed = "ended", "accepted", true
		}
		if !allowed {
			status = 403
			return nil
		}
		if c.Status == next {
			status = 200
			return nil
		}
		if c.Status != expected {
			status = 409
			return nil
		}
		if next == "accepted" {
			tag, err := tx.Exec(ctx, "UPDATE calls SET status=$2,callee_tab=$3,answered_at=now() WHERE id=$1 AND expires_at>clock_timestamp()", id, next, tab)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				status = 409
				return nil
			}
			if err := s.Media.roomCommand(ctx, "CreateRoom", id); err != nil {
				return err
			}
		} else {
			if _, err := tx.Exec(ctx, "UPDATE calls SET status=$2,ended_at=now() WHERE id=$1", id, next); err != nil {
				return err
			}
		}
		status, changed = 200, true
		return nil
	})
	if err != nil || status >= 400 {
		if err != nil {
			status = 503
		}
		fail(w, status)
		return
	}
	if changed {
		s.Notify(c.CallerID, c.CalleeID)
	}
	if action == "end" {
		if err := s.closeRoom(ctx, id); err != nil {
			fail(w, 503)
			return
		}
	}
	respond(w, 200, map[string]string{"id": id})
}

func (s Invitations) token(w http.ResponseWriter, r *http.Request, id, callID, tab string) {
	ctx := r.Context()
	var name, kind string
	var screen bool
	err := pgx.BeginFunc(ctx, s.Pool, func(tx pgx.Tx) error {
		if err := lockCallWorkspace(ctx, tx, callID, id); err != nil {
			return err
		}
		err := tx.QueryRow(ctx, "SELECT u.display_name,c.kind,rbac_conversation_can($2,c.conversation_id,'call.screen_share') FROM calls c JOIN users u ON u.id=$2 WHERE c.id=$1 AND c.status='accepted' AND ((c.caller_id=$2 AND c.caller_tab=$3) OR (c.callee_id=$2 AND c.callee_tab=$3)) AND EXISTS("+eligible+") FOR UPDATE OF c", callID, id, tab).Scan(&name, &kind, &screen)
		if err != nil {
			return err
		}
		if screen {
			_, err = tx.Exec(ctx, "UPDATE calls SET caller_screen_granted=caller_screen_granted OR caller_id=$2,callee_screen_granted=callee_screen_granted OR callee_id=$2 WHERE id=$1", callID, id)
		}
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) {
		fail(w, 404)
		return
	}
	if err != nil {
		fail(w, 503)
		return
	}
	s.Media.issueRoom(w, id, name, "skillconnect-call-"+callID, 2, kind == "video", screen)
}

func lockCallWorkspace(ctx context.Context, tx pgx.Tx, id, actor string) error {
	var workspace string
	err := tx.QueryRow(ctx, "SELECT d.workspace_id::text FROM calls c JOIN conversations d ON d.id=c.conversation_id WHERE c.id=$1 AND $2 IN(c.caller_id,c.callee_id)", id, actor).Scan(&workspace)
	if err != nil {
		return err
	}
	return authz.Lock(ctx, tx, workspace, false)
}

func (s Invitations) retireUnavailable(ctx context.Context) {
	rows, err := s.Pool.Query(ctx, "UPDATE calls c SET status='ended',ended_at=now() WHERE c.status='accepted' AND (c.answered_at<now()-interval '2 hours' OR NOT EXISTS("+eligible+") OR (c.caller_screen_granted AND NOT rbac_conversation_can(c.caller_id,c.conversation_id,'call.screen_share')) OR (c.callee_screen_granted AND NOT rbac_conversation_can(c.callee_id,c.conversation_id,'call.screen_share'))) RETURNING caller_id::text,callee_id::text")
	if err != nil {
		return
	}
	var changed [][2]string
	for rows.Next() {
		var pair [2]string
		if rows.Scan(&pair[0], &pair[1]) == nil {
			changed = append(changed, pair)
		}
	}
	rows.Close()
	if rows.Err() != nil {
		return
	}
	for _, pair := range changed {
		s.Notify(pair[0], pair[1])
	}
}

func (s Invitations) closeRoom(ctx context.Context, id string) error {
	if err := s.Media.roomCommand(ctx, "DeleteRoom", id); err != nil {
		return err
	}
	_, err := s.Pool.Exec(ctx, "UPDATE calls SET room_closed_at=now() WHERE id=$1 AND status='ended'", id)
	return err
}

func (s Invitations) retryRoomClosure(ctx context.Context) {
	rows, err := s.Pool.Query(ctx, "SELECT id::text FROM calls WHERE status='ended' AND answered_at IS NOT NULL AND room_closed_at IS NULL ORDER BY ended_at LIMIT 10")
	if err != nil {
		return
	}
	var ids []string
	for rows.Next() {
		var id string
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	if rows.Err() != nil {
		return
	}
	for _, id := range ids {
		if s.closeRoom(ctx, id) != nil {
			return
		}
	}
}
