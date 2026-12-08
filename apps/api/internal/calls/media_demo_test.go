package calls

import (
	"strings"
	"testing"
)

func TestLocalMediaDemoConfiguration(t *testing.T) {
	t.Setenv("SKILLCONNECT_LOCAL_MEDIA_DEMO", "true")
	t.Setenv("SKILLCONNECT_MVP_ENABLED", "true")
	t.Setenv("SKILLCONNECT_MVP_RBAC_TEST", "")
	t.Setenv("LIVEKIT_URL", "ws://127.0.0.1:7880")
	t.Setenv("LIVEKIT_API_KEY", "fixture")
	t.Setenv("LIVEKIT_API_SECRET", strings.Repeat("x", 32))
	media, err := LocalDemoFromEnvironment()
	if localMediaDemoBuild {
		if err != nil || media == nil {
			t.Fatalf("opted-in local fixture rejected: %v", err)
		}
	} else if err == nil || media != nil {
		t.Fatal("normal build accepted media opt-in")
	}

	for _, tc := range []struct{ name, value string }{
		{"SKILLCONNECT_MVP_ENABLED", "false"},
		{"SKILLCONNECT_MVP_RBAC_TEST", "true"},
		{"LIVEKIT_URL", "ws://192.0.2.1:7880"},
		{"LIVEKIT_URL", "wss://127.0.0.1:7880"},
		{"LIVEKIT_URL", "ws://127.0.0.1:65536"},
		{"LIVEKIT_URL", "ws://127.0.0.1:7880/path"},
		{"LIVEKIT_URL", "ws://127.0.0.1:7880?flag=1"},
		{"LIVEKIT_API_SECRET", "short"},
	} {
		t.Run(tc.name+"="+tc.value, func(t *testing.T) {
			t.Setenv(tc.name, tc.value)
			if media, err := LocalDemoFromEnvironment(); err == nil || media != nil {
				t.Fatal("unsafe media configuration accepted")
			}
		})
	}
}
