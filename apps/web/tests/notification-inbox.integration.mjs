import assert from "node:assert/strict";

const workspace = "f0000000-0000-4000-8000-000000000001";
const inbox = "/api/v1/me/notification-inbox?workspace_id=" + workspace;
const openPanel = ".notification-inbox:popover-open";

export async function verifyNotificationInbox({ owner, peer, channel, employee, until, screenshot }) {
  const messages = "/api/v1/conversations/" + channel + "/messages";
  const pause = "/api/v1/me/notifications/pause?workspace_id=" + workspace;
  const run = (browser, action, ...args) => browser.run("(" + action.toString() + ")(..." + JSON.stringify(args) + ")");
  const request = (browser, url, method, input) => run(browser, async (path, verb, body) => {
    const result = await fetch(path, { method: verb, ...(body && {
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }) });
    return { code: result.status, data: result.status === 204 ? null : await result.json() };
  }, url, method, input ?? null);
  const requireButton = (selector, text) => run(peer, (root, label) => {
    const node = [...document.querySelectorAll(root + " button")].find(button =>
      button.textContent.trim() === label || button.getAttribute("aria-label") === label);
    if (!node) return false;
    node.click();
    return true;
  }, selector, text);
  const toggle = () => peer.run("document.querySelector('.notification-trigger button').click()");
  const visible = () => peer.run("Boolean(document.querySelector('.notification-inbox:popover-open'))");
  const waitOpen = () => until(visible, "notification inbox opens");
  const waitClosed = () => until(async () => !await visible(), "notification inbox closes");
  const badge = () => peer.run("document.querySelector('.notification-count')?.textContent ?? ''");
  const send = (browser, body, parent) => request(browser, messages, "POST", {
    client_id: crypto.randomUUID(), body, ...(parent ? { parent_message_id: parent } : {}),
  });
  const mentionBody = "~skillconnect.rich.v1~\n" + JSON.stringify({
    type: "doc", content: [{ type: "paragraph", content: [
      { type: "mention", attrs: { id: employee, label: "Employee B" } },
      { type: "text", text: " browser inbox acceptance" },
    ] }],
  });

  await toggle();
  await waitOpen();
  await until(() => peer.shows("No notifications to show right now."), "empty inbox");
  await until(() => peer.run("document.activeElement?.getAttribute('role') === 'tab'"), "focus enters the inbox");
  await peer.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await waitClosed();
  assert.equal(await peer.run("document.activeElement === document.querySelector('.notification-trigger button')"), true);

  await peer.run("window.inboxSignals=0; window.workspaceTestSockets.at(-1).addEventListener('message', event=>{if(event.data.includes('message.personal_changed'))window.inboxSignals++})");
  assert.equal((await send(owner, mentionBody)).code, 201);
  await until(() => peer.run("window.inboxSignals > 0"), "personal WebSocket invalidation arrives");
  await until(async () => await badge() === "1", "mention increments badge");

  const parent = await send(peer, "Browser reply parent");
  assert.equal(parent.code, 201);
  assert.equal((await send(owner, "Browser inbox reply", parent.data.id)).code, 201);
  const due = new Date(Date.now() + 4000).toISOString();
  assert.equal((await request(peer, messages + "/" + parent.data.id + "/personal/reminder", "PUT", { due_at: due })).code, 204);
  await toggle();
  await waitOpen();
  await until(() => peer.run("document.querySelectorAll('.notification-item[data-unread=true]').length===3"), "mention, reply and due reminder appear");
  assert.deepEqual(await peer.run("Array.from(document.querySelectorAll('.notification-item'), row=>row.dataset.kind).sort()"), ["mention", "reminder", "reply"]);

  for (const [width, height] of [[1680, 900], [1024, 760], [768, 720], [390, 720]]) {
    await peer.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width === 390 });
    await until(() => peer.run("(() => { const panel=document.querySelector('.notification-inbox:popover-open'); const p=panel.getBoundingClientRect(); const t=document.querySelector('.notification-trigger button').getBoundingClientRect(); return innerWidth===" + width +
      " && p.left>=0 && p.right<=innerWidth && p.top>=t.bottom && p.bottom<=innerHeight && panel.scrollWidth<=panel.clientWidth && [...panel.querySelectorAll('header button, .notification-toolbar button, .notification-actions button')].every(b=>b.getBoundingClientRect().right<=p.right); })()"),
    "inbox fits " + width + " px viewport");
    if (width === 1680 || width === 390) await screenshot(peer, "notification-inbox-" + width + ".png", { width, height, mobile: width === 390 });
  }
  await peer.call("Emulation.clearDeviceMetricsOverride");

  assert.equal(await requireButton(openPanel, "Mark as read: Someone replied to your message"), true);
  await until(async () => await badge() === "2", "single read decrements badge");
  assert.equal(await requireButton(openPanel, "Unread"), true);
  await until(() => peer.run("document.querySelectorAll('.notification-item').length===2 && !document.querySelector('.notification-item[data-kind=reply]')"), "Unread filter hides read reply");
  assert.equal((await request(peer, inbox, "GET")).data.unread, 2, "changing tabs never marks items read");
  assert.equal(await requireButton(openPanel + " [data-kind=mention].notification-item", "Open message"), true);
  await waitClosed();
  await until(() => peer.run("document.querySelector('.message-target')?.textContent.includes('browser inbox acceptance')"), "inbox opens the authorized source");

  const more = await Promise.all(Array.from({ length: 10 }, () => send(owner, mentionBody)));
  assert.ok(more.every(result => result.code === 201));
  await until(async () => await badge() === "9+", "badge caps at 9+");
  await toggle();
  await waitOpen();
  await until(() => peer.run("document.querySelector('.notification-total')?.firstChild?.textContent==='11'"), "heading keeps exact count");
  assert.equal(await peer.run("(() => {const p=document.querySelector('.notification-panel'); const header=document.querySelector('.notification-header'); const y=header.getBoundingClientRect().top; p.scrollTop=p.scrollHeight; return p.scrollTop>0 && header.getBoundingClientRect().top===y;})()"), true);
  await toggle();
  await waitClosed();

  const untilAt = new Date(Date.now() + 30 * 60_000).toISOString();
  assert.equal((await request(peer, pause, "PUT", { paused_until: untilAt })).code, 200);
  await until(() => peer.run("document.querySelector('.notification-trigger button').getAttribute('aria-label')==='Notifications paused'"), "pause reflected in bell");
  assert.equal(await badge(), "");
  await toggle();
  await waitOpen();
  await until(() => peer.shows("Alerts paused. Your inbox remains available."), "paused inbox stays accessible");
  assert.equal((await request(peer, pause, "DELETE")).code, 200);
  await until(async () => await badge() === "9+", "resume restores unread badge");

  assert.equal(await requireButton(openPanel, "Mark all as read"), true);
  await until(async () => await badge() === "", "mark all clears badge");
  await peer.run("document.querySelector('.notification-tabs [aria-selected=true]').focus()");
  await peer.call("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
  await until(() => peer.shows("You have no unread notifications."), "keyboard switches to empty Unread tab");
  assert.equal(await requireButton(openPanel, "Close notifications"), true);
  await waitClosed();
  await peer.go("/workspace");
  await until(() => peer.shows("Realtime connected"), "workspace reconnects after reload");
  await toggle();
  await waitOpen();
  await until(() => peer.run("document.querySelectorAll('.notification-item[data-unread=false]').length===13"), "read state persists after reload");
  assert.equal(await badge(), "");

  await peer.failNextRequest("GET", "*/api/v1/me/notification-inbox?*");
  await toggle();
  await waitClosed();
  await toggle();
  await waitOpen();
  await until(() => peer.shows("Couldn't load notifications"), "inbox has a recoverable error state");
  // Pause the actual HTTP request so the skeleton can be verified deterministically.
  await peer.holdRequests("*/api/v1/me/notification-inbox?*");
  assert.equal(await requireButton(openPanel, "Retry"), true);
  await until(() => peer.run("Boolean(document.querySelector('.notification-loading [role=status]'))"), "Retry shows loading state");
  await until(peer.hasHeldRequest, "real inbox fetch is held");
  await peer.resumeRequests();
  await until(() => peer.run("document.querySelectorAll('.notification-item').length===13"), "Retry reloads authorized notices");
  assert.equal(await requireButton(openPanel, "Close notifications"), true);
  await waitClosed();
  console.log("Notification inbox passed all four viewport checks, real-time and read flows, filters, focus, pause, and error recovery.");
}
