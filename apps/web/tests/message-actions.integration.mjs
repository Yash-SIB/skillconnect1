import assert from "node:assert/strict";

export async function verifyMessageActions(owner, employee, third, until, send, fillEditor) {
  const suffix = Date.now().toString(36);
  const original = "Message actions " + suffix;
  const reply = "Reply to " + suffix;
  const edited = "Edited " + suffix;
  const row = (browser, text) => browser.run("Array.from(document.querySelectorAll('.message')).find(row=>row.innerText.includes(" + JSON.stringify(text) + "))?.id");
  const inRow = (browser, id, expression) => browser.run("((row)=>row && (" + expression + "))(document.getElementById(" + JSON.stringify(id) + "))");
  const clickLabel = (browser, id, label) => inRow(browser, id, "(() => { const button=Array.from(row.querySelectorAll('button')).find(item=>item.getAttribute('aria-label')===" + JSON.stringify(label) + "); if (!button) return false; button.click(); return true; })()");
  const item = (browser, id, name) => inRow(browser, id, "(() => { const button=Array.from(row.querySelectorAll('.message-menu:popover-open button')).find(item=>item.textContent===" + JSON.stringify(name) + "); if (!button || button.disabled) return false; button.click(); return true; })()");
  const open = (browser, id) => until(() => clickLabel(browser, id, "More message actions"), "message menu");
  const put = (browser, selector, value) => browser.run("(" + ((selector, value) => {
    const field = document.querySelector(selector);
    if (!field) return false;
    const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }).toString() + ")(" + JSON.stringify(selector) + "," + JSON.stringify(value) + ")");

  await send(owner, original);
  await until(() => row(owner, original), "owner message sent");
  await until(() => row(employee, original), "employee received message");
  const id = await row(owner, original);
  await owner.call("Page.bringToFront");
  await inRow(owner, id, "row.scrollIntoView({block:'center'})");
  const pointer = await inRow(owner, id, "(() => {const r=row.getBoundingClientRect();return {x:Math.round(r.left+8),y:Math.round(r.top+8)};})()");
  await owner.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...pointer });
  await until(() => inRow(owner, id, "getComputedStyle(row.querySelector('.message-tools')).opacity==='1'"), "hover reveals the toolbar");
  assert.equal(await inRow(owner, id, "Array.from(row.querySelectorAll('.message-tools button')).every(button=>button.querySelector('svg[aria-hidden=true]'))"), true);
  await owner.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: 6, y: 9 });
  await until(() => inRow(owner, id, "getComputedStyle(row.querySelector('.message-tools')).opacity==='0'"), "pointer exit hides the toolbar");
  await inRow(owner, id, "row.querySelector('.message-tools button').focus()");
  await until(() => inRow(owner, id, "getComputedStyle(row.querySelector('.message-tools')).opacity==='1'"), "keyboard access reveals the toolbar");
  await open(owner, id);
  await until(() => inRow(owner, id, "Boolean(row.querySelector('.message-menu:popover-open[data-positioned]'))"), "one open menu");
  assert.equal(await inRow(owner, id, "Array.from(row.querySelectorAll('.message-menu button')).every(button=>button.querySelector('svg[aria-hidden=true]'))"), true);
  const key = async (browser, key, windowsVirtualKeyCode, modifiers = 0) => {
    await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode, modifiers });
    await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode, modifiers });
  };
  await until(() => owner.run("document.activeElement?.textContent==='Add reaction'"), "first menu action receives focus");
  await key(owner, "ArrowDown", 40);
  await until(() => owner.run("document.activeElement?.textContent==='Reply'"), "arrow key moves focus");
  await owner.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await owner.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => inRow(owner, id, "!row.querySelector('.message-menu:popover-open')"), "Escape closes message menu");

  await open(owner, id);
  await until(() => inRow(owner, id, "Boolean(row.querySelector('.message-menu:popover-open'))"), "menu reopened");
  await owner.call("Input.dispatchMouseEvent", { type: "mousePressed", x: 6, y: 9, button: "left", clickCount: 1 });
  await owner.call("Input.dispatchMouseEvent", { type: "mouseReleased", x: 6, y: 9, button: "left", clickCount: 1 });
  await until(() => inRow(owner, id, "!row.querySelector('.message-menu:popover-open')"), "outside click dismisses the menu");

  const searchSelector = '.reaction-picker:popover-open input[aria-label="Search emoji for a reaction"]';
  const searchAstronaut = async (useKeyboard = true) => {
    await until(() => inRow(owner, id, "Boolean(row.querySelector('.message-tools button[aria-label=\"Add reaction\"]:not(:disabled)')) && !row.querySelector('.reaction-picker:popover-open, .reaction-picker .EmojiPickerReact')"), "reaction picker is ready to reopen");
    if (useKeyboard) {
      await inRow(owner, id, 'row.querySelector(\'.message-tools button[aria-label="Add reaction"]\').focus()');
      await owner.call("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
      await owner.call("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
    } else {
      await clickLabel(owner, id, "Add reaction");
    }
    try {
      await until(() => inRow(owner, id, "Boolean(row.querySelector('.reaction-picker:popover-open[data-positioned] input'))"), "lazy picker opens with search");
      const searchHasFocus = () => owner.run("document.activeElement?.getAttribute('aria-label')==='Search emoji for a reaction'");
      if (useKeyboard) {
        await until(searchHasFocus, "reaction search receives initial keyboard focus");
        if (!await searchHasFocus() && !await owner.run("Boolean(document.activeElement.closest('.reaction-picker'))")) await key(owner, "Tab", 9);
        for (let tabs = 0; tabs < 16 && !await searchHasFocus(); tabs++) await key(owner, "Tab", 9, 8);
      } else {
        const hit = "(() => { const field=document.querySelector(" + JSON.stringify(searchSelector) + "); const r=field.getBoundingClientRect(); const x=r.x+r.width/2;const y=r.y+r.height/2; return document.elementFromPoint(x,y)===field ? {x,y} : null; })()";
        await until(() => owner.run(hit), "picker search is visible and can be clicked");
        const point = await owner.run(hit);
        await owner.call("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
        await owner.call("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
        await owner.call("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
      }
      assert.equal(await searchHasFocus(), true, "search can receive focus");
    } catch (error) {
      const state = await inRow(owner, id, "(() => {const panel=row.querySelector('.reaction-picker');const field=panel?.querySelector('input[aria-label]');const r=field?.getBoundingClientRect();return {open:panel?.matches(':popover-open'), positioned:panel?.dataset.positioned, panel:panel?.getBoundingClientRect().toJSON(), input:r?.toJSON(), target:r && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.className, width:innerWidth,height:innerHeight,focus:document.activeElement?.getAttribute('aria-label')};})()");
      throw new Error("Picker focus state " + JSON.stringify(state), { cause: error });
    }
    await until(() => put(owner, searchSelector, "astronaut"), "search full emoji catalogue");
    await until(() => inRow(owner, id, "Boolean(row.querySelector('.reaction-picker:popover-open [role=gridcell][aria-label=astronaut]'))"), "astronaut is searchable");
  };
  await searchAstronaut();
  await key(owner, "Escape", 27);
  await until(() => inRow(owner, id, "!row.querySelector('.reaction-picker:popover-open')"), "Escape dismisses a picker with an active search");
  assert.equal(await inRow(owner, id, 'document.activeElement===row.querySelector(\'.message-tools button[aria-label="Add reaction"]\')'), true);
  await clickLabel(owner, id, "Add reaction");
  await until(() => owner.run("document.activeElement?.getAttribute('aria-label')==='Search emoji for a reaction'"), "rapid reopen restores search focus");
  await key(owner, "Escape", 27);
  await searchAstronaut();
  await key(owner, "ArrowDown", 40);
  await key(owner, "Enter", 13);
  const astronaut = "row.querySelector('.message-reactions button[aria-label=\"🧑‍🚀, 1\"]')";
  await until(() => inRow(employee, id, "Boolean(" + astronaut + ")"), "extended reaction arrived in Edge");
  await until(() => inRow(owner, id, astronaut + "?.getAttribute('aria-pressed')==='true'"), "owner reaction is highlighted");
  await searchAstronaut(false);
  await inRow(owner, id, "row.querySelector('.reaction-picker:popover-open [role=gridcell][aria-label=astronaut]').click()");
  await until(() => inRow(owner, id, "!row.querySelector('.reaction-picker:popover-open')"), "successful duplicate selection closes picker");
  assert.equal(await inRow(owner, id, "Boolean(" + astronaut + ")"), true);
  await inRow(owner, id, astronaut + ".click()");
  await until(() => inRow(employee, id, "!row.querySelector('.message-reactions button')"), "reaction chip removes the reaction across browsers");
  await open(employee, id);
  assert.equal(await inRow(employee, id, "!Array.from(row.querySelectorAll('.message-menu button')).some(item=>item.textContent==='Edit message' || item.textContent==='Delete message')"), true);
  await until(() => item(employee, id, "Reply"), "open reply composer");
  await until(() => employee.shows("Replying to"), "reply context");
  await send(employee, reply);
  await until(() => row(owner, reply), "reply received in Chrome");
  const replyId = await row(owner, reply);
  await until(() => inRow(owner, replyId, "Boolean(row.querySelector('.message-reference'))"), "reply parent preview");

  await open(owner, id);
  await until(() => item(owner, id, "Edit message"), "open inline editor");
  await until(() => inRow(owner, id, "document.activeElement===row.querySelector('.message-edit .tiptap')"), "edit textarea receives focus");
  await fillEditor(owner, "#" + id + " .message-edit .tiptap", "Discard this draft");
  await key(owner, "Escape", 27);
  await until(() => inRow(owner, id, "!row.querySelector('.message-edit') && row.innerText.includes(" + JSON.stringify(original) + ")"), "Escape restores original text");
  await until(() => inRow(owner, id, "document.activeElement===row.querySelector('.message-tools button[aria-label=\"More message actions\"]')"), "Cancel returns focus to More");
  await open(owner, id);
  await until(() => item(owner, id, "Edit message"), "reopen editor");
  await until(() => inRow(owner, id, "Boolean(row.querySelector('.message-edit .tiptap'))"), "edit field is ready");
  await fillEditor(owner, "#" + id + " .message-edit .tiptap", edited);
  await owner.failNextRequest("PATCH", "*/api/v1/conversations/*/messages/" + id.slice("message-".length));
  await owner.click("Save edit");
  await until(() => inRow(owner, id, "Boolean(row.querySelector('.message-edit [role=alert]')) && row.querySelector('.message-edit .tiptap').textContent===" + JSON.stringify(edited)), "failed edit preserves draft");
  await owner.click("Save edit");
  await until(() => inRow(employee, id, "row.innerText.includes(" + JSON.stringify(edited) + ") && row.innerText.includes('Edited')"), "edit arrived in Edge");
  await owner.call("Page.bringToFront");
  const origin = await owner.run("location.origin");
  await owner.call("Browser.grantPermissions", { origin, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] });
  await open(owner, id);
  await until(() => item(owner, id, "Copy message"), "copy edited message");
  await until(() => inRow(owner, id, "row.innerText.includes('Message copied.')"), "copy confirmed");
  assert.equal(await owner.run("navigator.clipboard.readText()"), edited);
  await open(owner, id);
  await until(() => item(owner, id, "Copy link"), "copy stable message link");
  await until(() => inRow(owner, id, "row.innerText.includes('Link copied.')"), "copy link confirmed");
  const copied = new URL(await owner.run("navigator.clipboard.readText()"));
  assert.equal(copied.pathname, "/workspace");
  assert.equal(copied.searchParams.get("message"), id.slice("message-".length));
  await open(owner, id);
  await until(() => item(owner, id, "Add to saved"), "save private message");
  await until(() => inRow(owner, id, "row.innerText.includes('Message saved.')"), "save confirmed");
  const dialogClick = (browser, label) => until(() => browser.run(
    "(() => {const button=Array.from(document.querySelectorAll('dialog[open] button')).find(node=>node.textContent.trim()==="+JSON.stringify(label)+");if(!button||button.disabled)return false;button.click();return true;})()"), label+" in personal dialog");
  const openPersonal = browser => browser.run("document.querySelector('.live-account button[aria-label^=\"My messages\"]').click()");
  await openPersonal(owner);
  await until(() => owner.shows("Saved message"), "saved message center");
  await openPersonal(third);
  await until(() => third.shows("No saved yet."), "Brave cannot see the owner's saved messages");
  await dialogClick(owner, "Open message");
  await until(() => inRow(owner, id, "row.classList.contains('message-target')"), "saved link highlights the message");
  await open(owner, id);
  await until(() => item(owner, id, "Add to-do"), "open to-do form");
  await until(() => put(owner, "dialog[open] input:not([type])", "Browser follow-up"), "personal to-do title");
  await dialogClick(owner, "Save");
  await until(() => inRow(owner, id, "row.innerText.includes('To-do saved.')"), "to-do persisted");
  await open(owner, id);
  await until(() => item(owner, id, "Add a reminder"), "open reminder form");
  await owner.click("In 20 minutes");
  await dialogClick(owner, "Save");
  await until(() => inRow(owner, id, "row.innerText.includes('Reminder saved.')"), "reminder persisted");
  await owner.run("document.querySelector('[data-section=work]').click()");
  await until(() => owner.run("Boolean(document.querySelector('.section-subnav'))"), "Work navigation opens the message library");
  await owner.run("Array.from(document.querySelectorAll('.section-subnav button')).find(button=>button.textContent==='Reminders').click()");
  await until(() => owner.run("document.querySelector('.workspace-page-heading h1')?.textContent==='Reminders' && Boolean(document.querySelector('.personal-card-list li time[datetime]'))"), "Work lists persisted reminder and due time");
  await owner.run("Array.from(document.querySelectorAll('.personal-card-list button')).find(button=>button.textContent.trim()==='Open message').click()");
  await until(() => inRow(owner, id, "row.classList.contains('message-target')"), "Work reminder returns to its source message");
  assert.equal(await owner.run("document.querySelector('.live-workspace').dataset.activeSection"), "chat");
  await openPersonal(owner);
  await dialogClick(owner, "To-dos");
  await until(() => owner.shows("Browser follow-up"), "list private to-do");
  await dialogClick(owner, "Complete");
  await until(() => owner.shows("To-do completed."), "complete personal to-do");
  await dialogClick(owner, "Reminders");
  await until(() => owner.shows("Message reminder"), "list private reminder");
  await dialogClick(owner, "Dismiss");
  await until(() => owner.shows("Item removed."), "dismiss reminder");
  await owner.run("document.querySelector('dialog[open] [aria-label=\"Close dialog\"]').click()");
  await open(owner, id);
  await until(() => item(owner, id, "Mark unread"), "mark unread");
  await until(() => owner.run("Boolean(document.querySelector('.side-unread'))"), "sidebar unread marker");
  await owner.click("Mark conversation read");
  await until(() => owner.run("!document.querySelector('.side-unread')"), "clear sidebar unread marker");

  await employee.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 330, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 330 });
  await employee.call("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await until(() => inRow(employee, id, "getComputedStyle(row.querySelector('.message-tools')).opacity==='1' && getComputedStyle(row.querySelector('.message-toolbar-extra')).display==='none'"), "narrow layout keeps More accessible");
  await inRow(employee, id, "row.querySelector('.message-tools button[aria-label=\"More message actions\"]').scrollIntoView({block:'center'})");
  const tap = await inRow(employee, id, "(() => {const r=row.querySelector('.message-tools button[aria-label=\"More message actions\"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
  await employee.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [tap] });
  await employee.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await until(() => inRow(employee, id, "Boolean(row.querySelector('.message-menu:popover-open[data-positioned]'))"), "touch opens the More menu");
  assert.equal(await inRow(employee, id, "(() => {const menu=row.querySelector('.message-menu'); const r=menu.getBoundingClientRect(); return r.top>=0 && r.right<=innerWidth && r.bottom<=innerHeight && getComputedStyle(menu).scrollbarWidth==='none'&&menu.scrollHeight>menu.clientHeight;})()"), true);
  assert.equal(await inRow(employee, id, "(() => {const menu=row.querySelector('.message-menu');menu.scrollTop=menu.scrollHeight;return menu.scrollTop>0;})()"), true);
  await employee.call("Emulation.setTouchEmulationEnabled", { enabled: false });
  await employee.call("Emulation.clearDeviceMetricsOverride");
  const spacing = Array.from({ length: 30 }, (_, line) => "Positioning test line " + (line + 1)).join("\n");
  const positionText = "Positioning anchor " + suffix;
  for (const [label, body] of [
    ["Positioning above " + suffix, spacing], [positionText, ""], ["Positioning below " + suffix, spacing],
  ]) {
    await send(owner, body ? label + "\n" + body : label);
    await until(() => row(owner, label), label + " arrives");
  }
  const positionID = await row(owner, positionText);
  const triggerSelector = '.message-tools button[aria-label="More message actions"]';
  const moveTrigger = offset => inRow(owner, positionID, "(() => {const timeline=row.closest('.timeline');const trigger=row.querySelector(" + JSON.stringify(triggerSelector) + ").getBoundingClientRect();const bounds=timeline.getBoundingClientRect();timeline.scrollTop+=trigger.top-bounds.top-(" + offset + ");})()");
  const geometry = (kind, triggerLabel) => inRow(owner, positionID, "(" + ((row, kind, triggerLabel) => {
    const panel = row.querySelector("." + kind + ":popover-open[data-positioned]");
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    const history = row.closest(".timeline").getBoundingClientRect();
    const header = row.closest(".chat").querySelector(".chat-header").getBoundingClientRect();
    const trigger = Array.from(row.querySelectorAll(".message-tools button"))
      .find(button => button.getAttribute("aria-label") === triggerLabel).getBoundingClientRect();
    return {
      top: rect.top, bottom: rect.bottom, triggerTop: trigger.top, triggerBottom: trigger.bottom,
      historyTop: history.top, historyBottom: history.bottom,
      bounded: rect.top >= Math.max(history.top, header.bottom) - 1 && rect.bottom <= history.bottom + 1 &&
        rect.left >= Math.max(8, history.left) - 1 && rect.right <= Math.min(innerWidth - 8, history.right) + 1,
      hasScroll: panel.scrollHeight > panel.clientHeight && getComputedStyle(panel).scrollbarWidth === "none",
    };
  }).toString() + ")(row," + JSON.stringify(kind) + "," + JSON.stringify(triggerLabel) + ")");
  const more = () => geometry("message-menu", "More message actions");
  const closePositioned = async () => {
    await key(owner, "Escape", 27);
    await until(async () => !await inRow(owner, positionID, "Boolean(row.querySelector('.message-popover:popover-open'))"), "positioned popover closes");
  };

  await owner.call("Page.bringToFront");
  await moveTrigger("18");
  await owner.run("window.scrollBeforeSectionSwitch=document.querySelector('.timeline').scrollTop; document.querySelector('[data-section=home]').click()");
  await until(() => owner.run("document.querySelector('.live-workspace').dataset.activeSection==='home'"), "Home hides the populated timeline");
  await owner.run("document.querySelector('[data-section=chat]').click()");
  await until(() => owner.run("document.querySelector('.live-workspace').dataset.activeSection==='chat'"), "Chat is restored");
  const positions = await owner.run("[window.scrollBeforeSectionSwitch,document.querySelector('.timeline').scrollTop]");
  assert.ok(Math.abs(positions[0]-positions[1])<=1, "Chat restores the scrolled timeline: " + JSON.stringify(positions));
  await inRow(owner, positionID, "row.querySelector(" + JSON.stringify(triggerSelector) + ").focus({preventScroll:true})");
  await open(owner, positionID);
  await until(async () => {
    const panel = await more();
    return panel?.bounded && Math.abs(panel.top - panel.triggerBottom - 7) < 1;
  }, "near the header the menu opens below with a seven-pixel gap and fits the right edge");
  const initialTop = (await more()).top;
  await inRow(owner, positionID, "row.closest('.timeline').scrollTop-=24");
  await until(async () => {
    const panel = await more();
    return panel?.bounded && panel.top > initialTop + 15 && Math.abs(panel.top - panel.triggerBottom - 7) < 1;
  }, "an open dropdown follows scrolling in the message list");
  await closePositioned();
  await until(() => inRow(owner, positionID, "document.activeElement===row.querySelector('.message-tools button[aria-label=\"More message actions\"]')"), "closing the positioned menu restores trigger focus");

  await moveTrigger("timeline.clientHeight-trigger.height-14");
  await open(owner, positionID);
  await until(async () => {
    const panel = await more();
    return panel?.bounded && Math.abs(panel.triggerTop - panel.bottom - 7) < 1;
  }, "near the composer the menu flips above and stays below the header");
  await closePositioned();
  await clickLabel(owner, positionID, "Add reaction");
  await until(async () => {
    const panel = await geometry("reaction-picker", "Add reaction");
    return panel?.bounded && Math.abs(panel.triggerTop - panel.bottom - 7) < 1 &&
      await inRow(owner, positionID, "Boolean(row.querySelector('.reaction-picker:popover-open input[aria-label]'))");
  }, "the emoji picker flips above and keeps its search inside the usable history");
  await closePositioned();

  await owner.call("Emulation.setDeviceMetricsOverride", { width: 950, height: 355, deviceScaleFactor: 1, mobile: false });
  await moveTrigger("16");
  await open(owner, positionID);
  await until(async () => (await more())?.hasScroll, "short window uses a scrollable menu with no visible scrollbar");
  const wheelPoint = await inRow(owner, positionID, "(() => {const r=row.querySelector('.message-menu:popover-open').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
  await owner.call("Input.dispatchMouseEvent", { type: "mouseWheel", ...wheelPoint, deltaX: 0, deltaY: 130 });
  await until(() => inRow(owner, positionID, "row.querySelector('.message-menu:popover-open')?.scrollTop>0"), "mouse wheel scrolls the menu internally");
  await key(owner, "End", 35);
  await until(() => inRow(owner, positionID, "(() => {const menu=row.querySelector('.message-menu:popover-open'); const focus=document.activeElement; return menu?.contains(focus) && focus.textContent==='Delete message' && focus.getBoundingClientRect().bottom<=menu.getBoundingClientRect().bottom+1;})()"), "keyboard scrolling reaches Delete message");
  await closePositioned();
  await owner.call("Emulation.clearDeviceMetricsOverride");
  await inRow(owner, id, "row.scrollIntoView({block:'center'})");
  await owner.run("window.confirm=()=>true");
  await open(owner, id);
  await until(() => item(owner, id, "Delete message"), "delete own message");
  await until(() => inRow(employee, id, "row.innerText.includes('Message deleted') && !row.innerText.includes(" + JSON.stringify(edited) + ")"), "deletion placeholder in Edge");
  const general = copied.searchParams.get("conversation");
  const channel = "actions-" + suffix;
  const created = await owner.run("(" + (async name => {
    const { workspaceId } = await fetch("/api/mvp/session").then(response => response.json());
    const response = await fetch("/api/v1/conversations", { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspace_id: workspaceId, kind: "channel", name, visibility: "public" }) });
    return { status: response.status, id: (await response.json()).id };
  }).toString() + ")(" + JSON.stringify(channel) + ")");
  assert.equal(created.status, 201);
  await owner.go("/workspace");
  await until(() => owner.run("Array.from(document.querySelectorAll('.conversation-row')).some(row=>row.innerText.trim()===" + JSON.stringify(channel) + ")"), "new public channel in sidebar");
  await owner.click(channel);
  await until(() => owner.run("document.querySelector('.chat-title h1')?.innerText.trim()===" + JSON.stringify(channel)), "select public forward source");
  const forwardText = "Forwarded test " + suffix;
  await send(owner, forwardText);
  await until(() => row(owner, forwardText), "forward source sent");
  const source = await row(owner, forwardText);
  await open(owner, source);
  await until(() => item(owner, source, "Forward message"), "open authorized destination picker");
  await until(() => owner.run("(() => { const field=document.querySelector('dialog[open] select'); if(!field) return false; field.value=" + JSON.stringify(general) + "; field.dispatchEvent(new Event('change',{bubbles:true})); return field.value!==''; })()"), "select general as authorized destination");
  await owner.run("document.querySelector('dialog[open] button[type=submit], dialog[open] form button.primary-button').click()");
  await until(() => employee.shows(forwardText), "forward received in Edge");
  const forwarded = await row(employee, forwardText);
  assert.equal(await inRow(employee, forwarded, "Boolean(row.querySelector('.message-forwarded'))"), true);
  await third.go("/workspace?" + new URLSearchParams({ conversation: created.id, message: source.slice("message-".length) }));
  await until(() => third.shows("You cannot open this message in the current workspace."), "unauthorized source link stays private");
  assert.equal(await third.shows(forwardText), false);
  assert.equal(owner.duplicateKeyWarnings(), 0);
  assert.equal(owner.clientErrors(), 0);
  assert.equal(employee.clientErrors(), 0);
  assert.equal(third.clientErrors(), 0);
  console.log("Message actions passed Chrome, Edge and Brave checks for reactions, replies, edits, deletion, private saves, to-dos, reminders, clipboard, forwarding, unread markers and narrow-screen controls.");
}
