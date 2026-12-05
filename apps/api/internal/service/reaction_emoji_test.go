package service

import "testing"

func TestCanonicalReaction(t *testing.T) {
	cases := map[string]string{
		"👍": "👍", "❤": "❤️", "❤️": "❤️", "🏳‍🌈": "🏳️‍🌈", "🏳️‍🌈": "🏳️‍🌈",
		"🇮🇳": "🇮🇳", "🧑🏽‍🚀": "🧑🏽‍🚀", "1⃣": "1️⃣", "🩷": "🩷", "🫩": "🫩",
		"plain text": "", "👋👋": "", " hello💕": "", "1": "", "\x00": "", "\ufe0f": "", "#️⃣": "#️⃣",
	}
	for input, want := range cases {
		if got := canonicalReaction(input); got != want {
			t.Errorf("canonicalReaction(%q) = %q, want %q", input, got, want)
		}
	}
	for _, emoji := range reactionEmojiBySequence {
		if len(emoji) > maxReactionBytes {
			t.Fatalf("canonical emoji exceeds storage limit: %q", emoji)
		}
	}
}
