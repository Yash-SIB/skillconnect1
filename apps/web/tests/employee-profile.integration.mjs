import assert from "node:assert/strict";

export async function verifyEmployeeProfile(owner, peer, secondSession, until, choose, fillEditor) {
  const menu = ".employee-menu:popover-open";
  const select = (browser, label, root = menu) => browser.run(
    "Array.from(document.querySelectorAll("+JSON.stringify(root+" button")+")).find(button=>button.textContent.trim().startsWith("+JSON.stringify(label)+"))?.click()");
  const open = async browser => {
    await until(() => browser.run("document.querySelector('.employee-rail-button')?.getAttribute('aria-label').includes('Employee A')"), "authenticated A avatar");
    if (!await browser.run("Boolean(document.querySelector('.employee-menu:popover-open'))")) {
      await browser.run("document.querySelector('.employee-rail-button').click()");
    }
    await until(() => browser.run("Boolean(document.querySelector('.employee-menu:popover-open'))"), "employee menu is open");
  };
  const key = async (browser, key, windowsVirtualKeyCode) => {
    await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key, windowsVirtualKeyCode });
    await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key, windowsVirtualKeyCode });
  };
  const availability = state => browser => browser.run("document.querySelector('.employee-rail-button')?.getAttribute('aria-label').includes("+JSON.stringify(", "+state)+")");
  if (await availability("away")(owner)) {
    await open(owner);
    await select(owner, "Set yourself as active");
    await until(() => availability("active")(owner), "reset fixture availability");
  }

  await owner.call("Page.bringToFront");
  await open(owner);
  await until(() => owner.run("document.activeElement?.textContent.includes('Update your status')"), "menu focuses its first action");
  await key(owner, "ArrowDown", 40);
  await until(() => owner.run("document.activeElement?.textContent.includes('Set yourself as away')"), "arrow key moves through menu items");
  await key(owner, "Escape", 27);
  await until(() => owner.run("!document.querySelector('.employee-menu:popover-open')"), "Escape dismisses the menu");

  await peer.click("Employee A");
  await until(() => peer.run("document.querySelector('.chat-title h1')?.textContent==='Employee A'"), "peer chooses the A–B direct message");
  await peer.run("document.querySelector('.chat-title .employee-author-link').click()");
  await until(() => peer.run("document.querySelector('.employee-profile-panel .employee-identity h3')?.textContent==='Employee A'"), "peer profile loads");
  assert.equal(await peer.run("document.querySelector('.employee-profile-panel').textContent.includes('Work email')"), false);

  await open(owner);
  await select(owner, "Set yourself as away");
  await until(() => availability("away")(owner), "owner changes to away");
  await until(() => availability("away")(secondSession), "second session updates to away");
  await until(() => peer.run("document.querySelector('.employee-profile-panel .employee-availability')?.textContent==='Away'"), "peer's open profile receives the room update");
  await owner.go("/workspace");
  await choose(owner);
  await until(() => availability("away")(owner), "away survives a reload");
  await open(owner);
  await select(owner, "Set yourself as active");
  await until(() => availability("active")(secondSession), "switching back updates the second session");

  await open(owner);
  await select(owner, "Notifications");
  await until(() => owner.shows("Pause for 30 minutes"), "notification submenu options");
  await select(owner, "Pause for 30 minutes");
  await until(() => owner.shows("Paused until"), "pause shows its actual expiry");
  await until(() => secondSession.run("Boolean(document.querySelector('.employee-rail-dnd'))"), "pause synchronizes to the other session");
  await select(owner, "Resume notifications");
  await until(() => secondSession.run("!document.querySelector('.employee-rail-dnd')"), "resume synchronizes to the other session");
  await select(owner, "Back to employee menu");
  await select(owner, "Profile");
  await until(() => owner.run("document.querySelector('.employee-profile-panel')?.innerText.includes('employee-a@example.test')"), "owner sees own contact details");
  assert.equal(await owner.run("Array.from(document.querySelectorAll('.employee-profile-panel dt')).some(label=>label.textContent==='Internal employee identifier')"), true);
  await verifyProfileResize(owner, until, choose, fillEditor, key, async () => {
    await open(owner);
    await select(owner, "Profile");
  });

  await select(owner, "Edit profile", ".employee-profile-panel");
  await until(() => owner.run("document.querySelector('.employee-settings')?.innerText.includes('Local preview')"), "edit opens Contact & Personal");
  const bio = ".employee-contact-form textarea";
  const value = () => owner.run("document.querySelector(" + JSON.stringify(bio) + ").value");
  const expectBio = expected => until(async () => (await value()) === expected, "contact biography is restored");
  const original = await value();
  const saved = "Saved profile verification " + Date.now().toString(36);
  const draft = "Draft after save";
  assert.equal(await owner.run("document.querySelector('.employee-contact-form input[type=email]').readOnly"), true);

  await fillEditor(owner, bio, saved);
  await select(owner, "Save profile", ".employee-settings");
  await until(() => owner.shows("Profile saved."), "profile changes save");
  const countAfterSave = owner.ownProfilePatches();
  await fillEditor(owner, bio, draft);
  await owner.run(`(() => {
    const file = document.querySelector('.employee-photo input[type=file]');
    const transfer = new DataTransfer();
    const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/bLsAAAAASUVORK5CYII='), match => match.charCodeAt(0));
    transfer.items.add(new File([png], 'profile.png', {type:'image/png'}));
    file.files = transfer.files;
    file.dispatchEvent(new Event('change', { bubbles:true }));
  })()`);
  await until(() => owner.run("Boolean(document.querySelector('.employee-photo-preview'))"), "photo is shown as a local preview");
  await select(owner, "Overview", ".employee-settings nav");
  await select(owner, "Contact & Personal", ".employee-settings nav");
  assert.equal(await value(), draft, "switching sections preserves unsaved text");
  assert.equal(await owner.run("Boolean(document.querySelector('.employee-photo-preview'))"), true);
  await select(owner, "Cancel", ".employee-contact-form");
  await expectBio(saved);
  assert.equal(await owner.run("Boolean(document.querySelector('.employee-photo-preview'))"), false);
  assert.equal(owner.ownProfilePatches(), countAfterSave, "Cancel issues no profile mutation");

  await fillEditor(owner, bio, draft);
  await owner.failNextRequest("PATCH", "*/api/v1/me/profile*");
  await select(owner, "Save profile", ".employee-settings");
  await until(() => owner.run("Boolean(document.querySelector('.employee-contact-form [role=alert]'))"), "failed save is visible");
  assert.equal(await value(), draft, "failed save preserves the draft");
  await select(owner, "Cancel", ".employee-contact-form");
  await expectBio(saved);

  if (original) await fillEditor(owner, bio, original);
  else {
    await owner.run("document.querySelector('.employee-settings textarea').select()");
    await key(owner, "Backspace", 8);
  }
  await select(owner, "Save profile", ".employee-settings");
  await until(() => owner.run("document.querySelector('.employee-contact-form [role=status]')?.textContent==='Profile saved.'"), "fixture biography restored");
  await expectBio(original);

  await select(owner, "Notifications", ".employee-settings nav");
  await until(() => owner.run("document.querySelector('.employee-notifications select')?.options.length===5"), "notifications use a compact duration picker");
  await select(owner, "Pause notifications", ".employee-notifications");
  await until(() => owner.run("Boolean(document.querySelector('.employee-notification-status time[datetime]'))"), "settings shows actual pause expiry");
  await select(owner, "Resume notifications", ".employee-notifications");
  await until(() => owner.run("document.querySelector('.employee-notification-status .employee-state')?.textContent==='On'"), "settings resumes notifications");

  await select(owner, "Roles & Permissions", ".employee-settings nav");
  await until(() => owner.shows("Workspace Owner"), "settings lists the effective RBAC assignment");
  assert.equal(await owner.run("document.querySelectorAll('.employee-roles input, .employee-roles select, .employee-roles button').length"), 0);
  assert.equal(await owner.run("document.querySelectorAll('.employee-feature-groups > section').length"), 3);

  await open(owner);
  await select(owner, "Update your status");
  await until(() => owner.run("document.activeElement?.matches('.employee-status-dialog input')"), "custom status opens with focus on its field");
  await key(owner, "Escape", 27);
  await until(() => owner.run("document.activeElement?.matches('.employee-rail-button')"), "custom status restores focus after Escape");

  await owner.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 680, mobile: true, deviceScaleFactor: 1 });
  await until(() => owner.run("innerWidth===390"), "narrow viewport takes effect");
  const fits = selector => owner.run("(()=>{const r=document.querySelector("+JSON.stringify(selector)+").getBoundingClientRect();return r.width>0 && r.left>=0 && r.right<=innerWidth+1})()");
  assert.equal(await fits(".employee-settings"), true);
  await open(owner);
  await until(() => fits(menu), "menu stays inside narrow viewport");
  await select(owner, "Profile");
  await until(() => fits(".employee-profile-panel"), "profile panel fits narrow viewport");
  assert.equal(await owner.run("document.querySelector('.employee-profile-resize').getClientRects().length"), 0);
  await owner.call("Emulation.clearDeviceMetricsOverride");
  await owner.run("document.querySelector('[aria-label=\\\"Close profile\\\"]').click()");
  await peer.run("document.querySelector('[aria-label=\\\"Close profile\\\"]').click()");
  await choose(peer);
  await choose(owner);
  console.log("Employee profile passed authenticated identity, keyboard access, public-field privacy, availability and DND synchronization, profile edits and Cancel, resize, read-only roles, and narrow layout.");
}

async function verifyProfileResize(browser, until, choose, fillEditor, key, openProfile) {
  const handle = ".employee-profile-resize";
  const width = () => browser.run("Math.round(document.querySelector('.employee-profile-panel')?.getBoundingClientRect().width)");
  const expectWidth = wanted => until(async () => Math.abs((await width()) - wanted) <= 1, "profile width is " + wanted);
  const point = () => browser.run("(()=>{const rect=document.querySelector('.employee-profile-resize').getBoundingClientRect();return {x:Math.round(rect.left+rect.width/2),y:Math.round(rect.top+rect.height/2)}})()");
  const mouse = (type, x, y, flags = {}) => browser.call("Input.dispatchMouseEvent", { type, x, y, ...flags });
  const drag = async delta => {
    const { x, y } = await point();
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y, { button:"left", buttons:1, clickCount:1 });
    await until(() => browser.run("Boolean(document.querySelector('[data-profile-resizing]'))"), "drag activates the profile resize handle");
    await mouse("mouseMoved", x + delta, y, { button:"left", buttons:1 });
    await mouse("mouseReleased", x + delta, y, { button:"left", clickCount:1 });
  };
  const setDesktop = width => browser.call("Emulation.setDeviceMetricsOverride", { width, height: 840, mobile: false, deviceScaleFactor: 1 });
  const close = () => browser.run("document.querySelector('.employee-profile-panel header button').click()");

  await setDesktop(1680);
  await until(() => browser.run("innerWidth===1680"), "wide workspace resize test");
  await expectWidth(400);
  await drag(-80);
  await expectWidth(480);
  await drag(32);
  await expectWidth(448);
  await drag(240);
  await expectWidth(320);
  await drag(-500);
  const max = await browser.run("Number(document.querySelector('.employee-profile-resize').getAttribute('aria-valuemax'))");
  assert.equal(max, 700);
  await expectWidth(max);

  await browser.run("document.querySelector(" + JSON.stringify(handle) + ").focus()");
  await key(browser, "Home", 36);
  await expectWidth(320);
  await key(browser, "ArrowLeft", 37);
  await expectWidth(336);
  const { x, y } = await point();
  await mouse("mousePressed", x, y, { button:"left", buttons:1, clickCount:1 });
  await mouse("mouseReleased", x, y, { button:"left", clickCount:1 });
  await mouse("mousePressed", x, y, { button:"left", buttons:1, clickCount:2 });
  await mouse("mouseReleased", x, y, { button:"left", clickCount:2 });
  await expectWidth(400);
  await drag(-72);
  await expectWidth(472);
  await close();
  await until(() => browser.run("!document.querySelector('.employee-profile-panel')"), "profile closes after resizing");
  await openProfile();
  await expectWidth(472);
  await browser.go("/workspace");
  await choose(browser);
  await openProfile();
  await expectWidth(472);
  await setDesktop(1024);
  await until(() => browser.run("innerWidth===1024"), "tablet width takes effect");
  const limit = await browser.run("Math.floor(document.querySelector('.employee-profile-layout').clientWidth * 0.55)");
  await expectWidth(Math.min(limit, 472));
  await setDesktop(1680);
  await expectWidth(472);

  const composer = ".employee-conversation .rich-composer .tiptap";
  const timeline = await browser.run("(()=>{const element=document.querySelector('.timeline');element.scrollTop=element.scrollHeight;return {current:element.scrollTop,scrollable:element.scrollHeight>element.clientHeight};})()");
  if (timeline.scrollable) {
    const chat = await browser.run("(()=>{const r=document.querySelector('.timeline').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
    await mouse("mouseWheel", chat.x, chat.y, { deltaX:0, deltaY:-200 });
    await until(async () => await browser.run("document.querySelector('.timeline').scrollTop") < timeline.current, "chat history still scrolls beside the profile");
  }
  await fillEditor(browser, composer, "Composer works beside profile");
  assert.equal(await browser.run("document.querySelector(" + JSON.stringify(composer) + ").textContent"), "Composer works beside profile");
  await browser.run("getSelection().selectAllChildren(document.querySelector(" + JSON.stringify(composer) + "))");
  await key(browser, "Backspace", 8);
  await browser.call("Emulation.clearDeviceMetricsOverride");
}
