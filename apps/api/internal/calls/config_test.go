package calls

import (
	"strings"
	"testing"
)

func TestMediaConfigurationFailsClosed(t *testing.T) {
	for _, name := range []string{"LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET", "SKILLCONNECT_LOCAL_MEDIA_DEMO"} {
		t.Setenv(name, "")
	}
	if media, err := LocalDemoFromEnvironment(); err != nil || media != nil {
		t.Fatalf("messaging-only mode rejected: %v", err)
	}

	const marker = "fixture-value-do-not-print"
	for _, tc := range []struct {
		name             string
		url, key, secret string
	}{
		{name: "URL only", url: "ws://127.0.0.1:7880"},
		{name: "key only", key: marker},
		{name: "secret only", secret: marker},
		{name: "complete loopback configuration", url: "ws://127.0.0.1:7880", key: marker, secret: marker},
		{name: "complete hosted configuration", url: "wss://media.example.test", key: marker, secret: marker},
	} {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("LIVEKIT_URL", tc.url)
			t.Setenv("LIVEKIT_API_KEY", tc.key)
			t.Setenv("LIVEKIT_API_SECRET", tc.secret)
			media, err := LocalDemoFromEnvironment()
			if media != nil || err == nil || strings.Contains(err.Error(), marker) {
				t.Fatal("media configuration did not fail closed without disclosing secrets")
			}
		})
	}
}
