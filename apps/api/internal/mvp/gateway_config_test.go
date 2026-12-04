package mvp

import (
	"context"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func TestGatewayDatabaseConfiguration(t *testing.T) {
	// An intentionally empty hash marks successful validation before New
	// attempts any database lookup. These tests need no running database.
	const accepted = "configure valid MVP access-key hashes"
	const standardOnly = "dedicated local skillconnect_mvp database"
	const testOnly = "dedicated local skillconnect_rbac_test database"
	const buildRequired = "requires the skillconnect_rbac_test build tag"
	testDatabase, originalInTestMode := buildRequired, buildRequired
	testListener, testHost := buildRequired, buildRequired
	if rbacTestBuild {
		testDatabase, originalInTestMode = accepted, testOnly
		testListener, testHost = "127.0.0.1 listener", "loopback PostgreSQL host without connection fallbacks"
	}
	t.Setenv("MVP_EMPLOYEE_A_KEY_HASH", "")
	for _, tt := range []struct {
		name, database, host, tls, listener, flag, want string
	}{
		{name: "standard", database: "skillconnect_mvp", want: accepted},
		{name: "localhost", database: "skillconnect_mvp", host: "localhost", want: accepted},
		{name: "test database without opt-in", database: "skillconnect_rbac_test", want: standardOnly},
		{name: "test database with false opt-in", database: "skillconnect_rbac_test", flag: "false", want: standardOnly},
		{name: "test database with explicit opt-in", database: "skillconnect_rbac_test", flag: "true", want: testDatabase},
		{name: "original database protected from test mode", database: "skillconnect_mvp", flag: "true", want: originalInTestMode},
		{name: "arbitrary database", database: "unrelated", want: standardOnly},
		{name: "arbitrary database with opt-in", database: "unrelated", flag: "true", want: originalInTestMode},
		{name: "prefix is insufficient", database: "skillconnect_rbac_test_extra", flag: "true", want: originalInTestMode},
		{name: "wildcard listener", database: "skillconnect_mvp", listener: "0.0.0.0:8080", want: "127.0.0.1 listener"},
		{name: "remote PostgreSQL host", database: "skillconnect_mvp", host: "db.example.test", want: "loopback PostgreSQL host"},
		{name: "secondary PostgreSQL host", database: "skillconnect_mvp", host: "127.0.0.1,localhost", want: "without connection fallbacks"},
		{name: "TLS fallback", database: "skillconnect_mvp", tls: "prefer", want: "without connection fallbacks"},
		{name: "test mode rejects wildcard listener", database: "skillconnect_rbac_test", listener: "0.0.0.0:8080", flag: "true", want: testListener},
		{name: "test mode rejects remote PostgreSQL host", database: "skillconnect_rbac_test", host: "db.example.test", flag: "true", want: testHost},
		{name: "test mode rejects fallback", database: "skillconnect_rbac_test", host: "127.0.0.1,localhost", flag: "true", want: testHost},
	} {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("SKILLCONNECT_MVP_RBAC_TEST", tt.flag)
			if tt.host == "" {
				tt.host = "127.0.0.1"
			}
			if tt.tls == "" {
				tt.tls = "disable"
			}
			if tt.listener == "" {
				tt.listener = "127.0.0.1:8080"
			}
			cfg, err := pgxpool.ParseConfig("host=" + tt.host + " port=5432 dbname=" + tt.database + " user=fixture password=fixture sslmode=" + tt.tls +
				" pool_min_conns=0 pool_min_idle_conns=0")
			if err != nil {
				t.Fatal(err)
			}
			pool, err := pgxpool.NewWithConfig(context.Background(), cfg)
			if err != nil {
				t.Fatal(err)
			}
			defer pool.Close()
			if _, err := New(pool, tt.listener); err == nil || !strings.Contains(err.Error(), tt.want) {
				t.Fatalf("New error = %v, want %q", err, tt.want)
			}
		})
	}
}
