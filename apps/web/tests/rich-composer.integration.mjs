import assert from "node:assert/strict";

export async function verifyRichComposer(owner, employee, third, until, choose, fillEditor) {
  const selector = ".rich-composer .tiptap";
  const timestamp = Date.now().toString(36);
  const greeting = "Rich composer " + timestamp;
  const click = (browser, label) => browser.run("document.querySelector('button[aria-label='+" + JSON.stringify(JSON.stringify(label)) + "+']')?.click()");
  const empty = () => owner.run("document.querySelector('.rich-composer .tiptap')?.getAttribute('contenteditable')==='true' && document.querySelector('.rich-composer .tiptap')?.textContent===''");
  const text = (browser, css) => browser.run("document.querySelector(" + JSON.stringify(css) + ")?.textContent");
  const hasFormat = (browser, label, content) => browser.run("Array.from(document.querySelectorAll('.message " + label + "')).some(element=>element.textContent===" + JSON.stringify(content) + ")");
  await until(() => owner.run("document.querySelector('button[aria-label=\"Send message\"]')?.disabled"), "empty editor cannot send");

  await fillEditor(owner, selector, greeting);
  await owner.run("getSelection().selectAllChildren(document.querySelector('.rich-composer .tiptap'))");
  for (const [label, tag] of [["Bold", "strong"], ["Italic", "em"], ["Underline", "u"], ["Strikethrough", "s"]]) {
    await click(owner, label);
    await until(() => owner.run("Boolean(document.querySelector('.rich-composer .tiptap " + tag + "'))"), label + " appears in the draft");
  }
  await click(owner, "Send message");
  await until(() => hasFormat(employee, "strong", greeting), "Edge receives bold and italic formatting");
  assert.equal(await hasFormat(employee, "em", greeting), true);
  assert.equal(await hasFormat(employee, "u", greeting), true);
  assert.equal(await hasFormat(employee, "s", greeting), true);
  await employee.go("/workspace");
  await choose(employee);
  await until(() => hasFormat(employee, "strong", greeting), "formatting persists after browser refresh");

  await until(empty, "sender can type after the first send");
  const sample = "Formatted paste " + timestamp;
  await owner.run("(()=>{const field=document.querySelector('.rich-composer .tiptap');field.focus();const data=new DataTransfer();data.setData('text/html',"+JSON.stringify("<ul><li><strong>"+sample+"</strong></li></ul><blockquote>quoted</blockquote><hr><a href='javascript:alert(1)' onclick='alert(1)'>unsafe link</a><script>hidden script</script>")+");field.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()");
  await until(() => owner.run("Boolean(document.querySelector('.rich-composer .tiptap ul strong'))"), "paste preserves supported formatting");
  assert.equal(await owner.run("Boolean(document.querySelector('.rich-composer .tiptap [onclick], .rich-composer .tiptap a, .rich-composer .tiptap script'))"), false);
  await click(owner, "Send message");
  await until(() => hasFormat(employee, "ul strong", sample), "recipient sees a pasted list");
  assert.equal(await hasFormat(employee, "blockquote", "quoted"), true);
  assert.equal(await employee.run("Array.from(document.querySelectorAll('.message .rich-message')).some(block=>block.textContent.includes("+JSON.stringify(sample)+")&&block.querySelector('hr'))"), true);

  await until(empty, "sender can type after sending pasted formatting");
  await fillEditor(owner, selector, "Link " + timestamp);
  await owner.run("getSelection().selectAllChildren(document.querySelector('.rich-composer .tiptap'))");
  await click(owner, "Insert or edit link");
  await fillEditor(owner, "dialog[open] input", "javascript:alert(1)");
  await owner.click("Save link");
  await until(() => owner.shows("Enter a valid HTTP or HTTPS address."), "unsafe link cannot be inserted");
  await fillEditor(owner, "dialog[open] input", "https://example.com/");
  await owner.click("Save link");
  await until(() => owner.run("document.querySelector('.rich-composer .tiptap a')?.getAttribute('href')==='https://example.com/'"), "safe link applied to selection");
  await click(owner, "Send message");
  await until(() => hasFormat(employee, "a", "Link " + timestamp), "recipient sees safe link");

  await until(empty, "sender can type after sending a link");
  await fillEditor(owner, selector, "Channel draft " + timestamp);
  await owner.click("Employee B");
  await until(() => owner.run("document.querySelector('.chat-title h1')?.innerText==='Employee B'"), "open a direct message");
  await until(async () => await text(owner, selector) === "", "a different conversation starts with its own empty draft");
  await fillEditor(owner, selector, "DM draft " + timestamp);
  await choose(owner);
  await until(async () => await text(owner, selector) === "Channel draft " + timestamp, "channel draft survives navigation");
  await owner.click("Employee B");
  await until(async () => await text(owner, selector) === "DM draft " + timestamp, "direct message has its own draft");
  await choose(owner);

  await fillEditor(owner, selector, "Hello @");
  await until(() => owner.run("Boolean(document.querySelector('.rich-mention-results [role=option]'))"), "typing @ shows eligible members");
  await until(() => owner.run("(()=>{const item=Array.from(document.querySelectorAll('.rich-mention-results button')).find(option=>option.textContent.trim().endsWith('Employee B'));if(!item)return false;const r=item.getBoundingClientRect();return item.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));})()"), "mention suggestions are visible above the composer");
  await owner.run("Array.from(document.querySelectorAll('.rich-mention-results button')).find(item=>item.textContent.trim().endsWith('Employee B')).click()");
  await until(() => owner.run("Boolean(document.querySelector('.rich-composer .rich-mention'))"), "insert a structured mention");
  await click(owner, "Send message");
  await until(() => employee.run("Array.from(document.querySelectorAll('.message .rich-mention')).some(item=>item.textContent==='@Employee B')"), "recipient sees the mention chip");

  await until(empty, "sender can type after sending the mention");
  await fillEditor(owner, selector, "Retry " + timestamp);
  await until(() => owner.run("document.querySelector('.rich-composer .send-button')?.disabled === false"), "retry test draft is ready");
  await owner.failNextRequest("POST", "*/api/v1/conversations/*/messages");
  await click(owner, "Send message");
  await until(() => owner.run("Boolean(document.querySelector('.chat .workspace-state[role=alert]'))"), "failed send is shown");
  assert.equal(await text(owner, selector), "Retry " + timestamp);
  await click(owner, "Send message");
  await until(() => employee.shows("Retry " + timestamp), "retry delivers the same draft");

  await until(empty, "sender can type after retry");
  await fillEditor(owner, selector, "Emoji " + timestamp + " ");
  await click(owner, "Add emoji");
  const emojiSearch = 'dialog[open] input[aria-label="Search emoji to insert"]';
  await until(() => owner.run("Boolean(document.querySelector(" + JSON.stringify(emojiSearch) + "))"), "composer emoji search opens");
  await fillEditor(owner, emojiSearch, "astronaut");
  await until(() => owner.run("Boolean(document.querySelector('dialog[open] [role=gridcell][aria-label=astronaut]'))"), "emoji is searchable");
  await owner.run("document.querySelector('dialog[open] [role=gridcell][aria-label=astronaut]').click()");
  await until(() => owner.run("!document.querySelector('dialog[open]') && document.querySelector('.rich-composer .send-button')?.disabled===false"), "emoji dialog closes and message is ready");
  const emojiDraft = await text(owner, selector);
  assert.equal(emojiDraft.replace(/\s/g, " "), "Emoji " + timestamp + " 🧑‍🚀", "emoji is inserted at the cursor");
  await click(owner, "Send message");
  await until(() => employee.run("Array.from(document.querySelectorAll('.message')).some(item=>item.textContent.includes("+JSON.stringify(emojiDraft)+"))"), "recipient sees emoji in the message");

  await until(empty, "sender can type after sending emoji");
  await click(owner, "Add to message");
  await until(() => owner.run("document.activeElement?.textContent==='File, canvas, or list'"), "add menu focuses its first action");
  await owner.call("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowDown", windowsVirtualKeyCode: 40 });
  await owner.call("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowDown", windowsVirtualKeyCode: 40 });
  await until(() => owner.run("document.activeElement?.textContent==='Text snippet'"), "arrow key selects the next action");
  await owner.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", windowsVirtualKeyCode: 27 });
  await owner.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => owner.run("!document.querySelector('.rich-add-menu:popover-open')"), "Escape dismisses the add menu");
  await click(owner, "Add to message");
  await owner.click("Text snippet");
  await fillEditor(owner, "dialog[open] input", "Snippet " + timestamp);
  await fillEditor(owner, "dialog[open] textarea", "<b>Literal code</b>");
  await owner.click("Insert snippet");
  await until(() => owner.run("Boolean(document.querySelector('.rich-composer .rich-snippet')) && !document.querySelector('.rich-composer .send-button').disabled"), "snippet is ready to send");
  await click(owner, "Send message");
  await until(() => hasFormat(employee, ".rich-snippet code", "<b>Literal code</b>"), "recipient sees inert snippet code");

  await until(empty, "sender can use recording after sending a snippet");
  await owner.run("navigator.mediaDevices.getUserMedia=()=>Promise.reject(new DOMException('Denied by browser test','NotAllowedError'))");
  await click(owner, "Record voice clip");
  await until(() => owner.run("Boolean(document.querySelector('dialog[open] .rich-recording'))"), "voice recording dialog opens");
  await owner.click("Enable devices");
  await until(() => owner.run("document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Access was blocked')"), "microphone permission denial is explained");
  await owner.click("Discard");
  await owner.run("delete navigator.mediaDevices.getUserMedia");
  await click(owner, "Record video clip");
  await until(() => owner.shows("Local preview only."), "recording is explicitly local");
  await owner.click("Enable devices");
  await until(() => owner.run("Boolean(document.querySelector('dialog[open] video')?.srcObject)"), "camera and microphone preview loads");
  await owner.run("window.richTestTracks=document.querySelector('dialog[open] video').srcObject.getTracks();");
  await owner.click("Start recording");
  await until(() => owner.shows("Duration 0:01"), "recording duration advances");
  await owner.click("Stop recording");
  await until(() => owner.run("Boolean(document.querySelector('dialog[open] video[controls]')?.src)"), "local playback is available");
  assert.equal(await owner.run("window.richTestTracks.every(track=>track.readyState==='ended')"), true);
  await owner.click("Discard");
  await until(() => owner.run("!document.querySelector('dialog[open]')"), "discard closes recording");
  await employee.call("Emulation.setDeviceMetricsOverride", { width: 390, height: 620, deviceScaleFactor: 1, mobile: true });
  await until(() => employee.run("innerWidth===390"), "mobile viewport takes effect");
  const bounds = await employee.run("(()=>{const {left,right,width}=document.querySelector('.rich-composer').getBoundingClientRect();return {left,right,width,viewport:innerWidth}})()");
  assert.ok(bounds.width > 0 && bounds.left >= 0 && bounds.right <= bounds.viewport + 1, JSON.stringify(bounds));
  await employee.call("Emulation.clearDeviceMetricsOverride");
  const fixtureDm = "f0000000-0000-4000-8000-000000000005";
  assert.equal(await third.run("fetch('/api/v1/conversations/"+fixtureDm+"/messages').then(response=>[403,404].includes(response.status))"), true, "Brave cannot read the other employees' DM");
  console.log("Rich composer passed formatting persistence, safe paste and links, emoji, scoped mentions, conversation drafts, send retry, snippets, menu keyboard access, recording permissions and cleanup, and narrow layout.");
}
