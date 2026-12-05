package service

import (
	_ "embed"
	"strings"
)

//go:embed reaction-emoji.txt
var unicodeReactionData string

const maxReactionBytes = 64

// Fully-qualified Unicode forms are stored, keeping older reactions like ❤️
// compatible with pickers that omit the emoji presentation selector.
var reactionEmojiBySequence = func() map[string]string {
	index := make(map[string]string)
	for line := range strings.SplitSeq(unicodeReactionData, "\n") {
		line = strings.TrimSuffix(line, "\r")
		if line == "" || line == "#" || strings.HasPrefix(line, "# ") {
			continue
		}
		index[reactionSequence(line)] = line
	}
	return index
}()

func reactionSequence(emoji string) string {
	return strings.ReplaceAll(emoji, "\ufe0f", "")
}

func canonicalReaction(emoji string) string {
	if len(emoji) == 0 || len(emoji) > maxReactionBytes {
		return ""
	}
	return reactionEmojiBySequence[reactionSequence(emoji)]
}
