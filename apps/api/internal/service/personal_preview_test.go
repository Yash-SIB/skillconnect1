package service

import (
	"strings"
	"testing"
	"unicode/utf8"
)

func TestPersonalMessagePreview(t *testing.T) {
	rich := richPrefix + `{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First","marks":[{"type":"bold"}]}]},{"type":"paragraph","content":[{"type":"text","text":"Second"}]}]}`
	if got := PersonalMessagePreview(rich); got != "First Second" {
		t.Fatalf("unexpected formatted preview: %q", got)
	}
	if got := PersonalMessagePreview("  line one\n\n  line two  "); got != "line one line two" {
		t.Fatalf("unexpected plain preview: %q", got)
	}
	if got := PersonalMessagePreview(strings.Repeat("🙂", 400)); utf8.RuneCountInString(got) != 320 || !strings.HasSuffix(got, "…") {
		t.Fatal("preview did not respect its Unicode limit")
	}
}
