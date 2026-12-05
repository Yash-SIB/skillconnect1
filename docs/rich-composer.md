# SkillConnect rich composer

The live workspace uses the same editor for new messages, replies, and edits. Formatting is stored in the existing message body and delivered by the existing REST and WebSocket routes. The demo workspace at `/` keeps its local composer. See the [API contract](api-contract.md#messages-and-pagination) for the body format and limits.

A draft keeps its text, formatting, and reply target while switching conversations within the workspace. Drafts are held in memory and clear when the workspace closes or reloads. Failed sends retain the draft and reuse the client message ID when the body and reply target match. Forwarded mentions appear as plain text in the destination.

Files, webcam clips, and voice clips are local previews, with no upload or delivery. To preview a recording, enable the devices, start, stop, and play it back. Recordings are limited to 60 seconds. Discard closes the preview and releases browser resources. Canvas actions and workflows are disabled pending their integrations. A future Firebase Storage integration needs authenticated uploads authorized by Go against workspace membership, conversation membership, and RBAC. Verify sizes and types server-side, scan files, keep objects private, and authorize each download. Store attachment metadata only after upload verification.

## Windows PowerShell verification

Run from the repository root with Node.js 22 and the project's Go toolchain available.

```powershell
npm.cmd --prefix apps/web ci
npm.cmd --prefix apps/web test
npm.cmd --prefix apps/web run lint
npm.cmd --prefix apps/web run build
Push-Location apps/web
npx.cmd tsc --noEmit
Pop-Location
git diff --check
```

For PostgreSQL and browser checks, follow the disposable fixture and startup commands in [Message actions local verification](message-actions.md). Run `SHOW server_encoding;` through psql on the disposable fixture and verify it returns `UTF8`. The database must support Unicode to persist emoji and multilingual content. Windows fixtures initialized with `WIN1252` require a dump and restore into a newly created UTF-8 disposable database. The existing `MVP_TEST_MESSAGE_ACTIONS=true` browser command exercises the composer and message actions together. Use an Owner and a second synthetic employee in the same general channel. Use a third synthetic employee outside the seeded A–B direct message to verify membership isolation.

1. In Chrome, select some composer text and apply bold, italic, underline, and strikethrough. Try a safe HTTP(S) link, lists, a quote, a code snippet, and undo and redo. Send and reload in Edge to check that the formatting persists.
2. Paste styled content. Verify that common formatting is preserved and unsupported elements are dropped. Open the emoji picker, search, and insert an emoji. Type `@` and use the arrow keys and Enter to select a conversation member. Verify the recipient sees the mention and that the third employee cannot access the conversation.
3. Type a channel draft and switch to a DM. Type another draft and return to the channel. Both drafts should remain independent. Reply to a message and edit the reply. Forward an eligible public message and verify formatting remains visible.
4. Use Shift+Enter for a new line. Check the send-with-Enter setting in the composer options and verify the Send button. Simulate a failed send by taking the browser offline, then reconnect and retry the unchanged draft.
5. Attach a local image and remove its preview. Record and discard a video or voice clip, and verify the browser's device-use indicator turns off. Deny permission on a fresh attempt and verify the workspace still supports sending text.
6. On a narrow viewport, tab through the toolbar, open the add menu and emoji picker, and verify the controls remain visible and usable. Press Escape to close a popup.
