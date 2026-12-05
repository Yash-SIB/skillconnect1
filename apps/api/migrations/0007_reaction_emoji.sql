-- Existing keys and reactions stay intact. The service validates the full Unicode
-- sequence before writing. This database constraint bounds storage independently.
ALTER TABLE message_reactions DROP CONSTRAINT message_reactions_emoji_check;
ALTER TABLE message_reactions ADD CONSTRAINT message_reactions_emoji_size
    CHECK (octet_length(emoji) BETWEEN 1 AND 64);
