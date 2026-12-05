"use client";

import EmojiPicker from "emoji-picker-react";

export default function MessageActionEmojiPicker({ choose, searchLabel = "Search emoji for a reaction" }: { choose: (emoji: string) => void; searchLabel?: string }) {
  return <EmojiPicker theme="dark" emojiStyle="native" width="100%" height="100%"
    keepSearchFocus previewConfig={{ showPreview: false }}
    labels={{ searchLabel, searchPlaceholder: "Search emoji" }}
    onEmojiClick={({ emoji, isCustom }) => { if (!isCustom) choose(emoji); }} />;
}
