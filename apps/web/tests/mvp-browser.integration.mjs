
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openAdministration, verifyAdministration, verifyAdminRevocation, verifyNoAdmin } from "./admin-ui.integration.mjs";
import { verifyMessageActions } from "./message-actions.integration.mjs";
import { verifyEmployeeProfile } from "./employee-profile.integration.mjs";
import { verifySidebarDirectories } from "./sidebar-directories.integration.mjs";
import { verifyRichComposer } from "./rich-composer.integration.mjs";
import { verifyNotificationInbox } from "./notification-inbox.integration.mjs";
import { verifyOrganization } from "./organization.integration.mjs";

const origin = process.env.MVP_TEST_ORIGIN ?? "http://127.0.0.1:8080";
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const channel = "f0000000-0000-4000-8000-000000000004";
const employeeB = "f0000000-0000-4000-8000-000000000003";
const keys = [process.env.MVP_TEST_EMPLOYEE_A_KEY, process.env.MVP_TEST_EMPLOYEE_B_KEY];
const binary = process.env.MVP_TEST_CHROME;
const edgeBinary = process.env.MVP_TEST_EDGE;
const thirdKey = process.env.MVP_TEST_EMPLOYEE_C_KEY;
if (thirdKey) assert.match(thirdKey, /^[A-Za-z0-9_-]{43}$/);
const db = new URL(process.env.TEST_DATABASE_URL ?? "invalid:");
assert.ok(binary && keys.every((key) => /^[A-Za-z0-9_-]{43}$/.test(key)));
assert.equal(db.hostname, "127.0.0.1");
const adminOnly = process.env.MVP_TEST_ADMIN_UI === "true";
const profileOnly = process.env.MVP_TEST_EMPLOYEE_PROFILE === "true";
const sidebarOnly = process.env.MVP_TEST_SIDEBAR_DIRECTORIES === "true";
const messageActionsOnly = process.env.MVP_TEST_MESSAGE_ACTIONS === "true";
const organizationOnly = process.env.MVP_TEST_ORGANIZATION === "true";
const messagingOnly = process.env.MVP_TEST_MESSAGING_ONLY === "true";
assert.equal(db.pathname, adminOnly || messageActionsOnly || profileOnly || sidebarOnly || organizationOnly || messagingOnly ? "/skillconnect_rbac_test" : "/skillconnect_mvp");
if (adminOnly || messageActionsOnly || profileOnly || sidebarOnly || organizationOnly || messagingOnly) assert.ok(process.env.MVP_TEST_ORIGIN && new URL(origin).port !== "8080", "use a separate test gateway port");

const children = [];
async function until(check, label) {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await delay(150);
  }
  throw new Error("Timed out waiting for " + label);
}

async function browser(executable) {
  const profile = await mkdtemp(join(tmpdir(), "skillconnect-browser-"));
  const loopbackCandidate = process.env.MVP_TEST_LOOPBACK_MEDIA === "true" ? ["--allow-loopback-in-peer-connection"] : [];
  const child = spawn(executable, ["--headless=new", ...loopbackCandidate, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--window-size=1440,960", "--disable-gpu", "--remote-debugging-port=0",
    "--user-data-dir=" + profile, "about:blank"], { stdio: "ignore" });
  children.push(child);
  let port;
  await until(async () => {
    try { port = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split(/\r?\n/)[0]; return Boolean(port); }
    catch { return false; }
  }, "browser");
  const [tab] = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).filter((item) => item.type === "page");
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0;
  const pending = new Map();
  let callSignals = 0;
  let meetingSignals = 0;
  let duplicateKeyWarnings = 0;
  let intentionalAbortErrors = 0;
  let publisherCloseErrors = 0;
  let clientErrors = 0;
  let failingMethod;
  let holdingRequest = false;
  const heldRequests = new Set();
  let ownProfilePatches = 0;
  socket.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
    const request = response.method === "Network.requestWillBeSent" ? response.params.request : undefined;
    if (request?.method === "PATCH" && new URL(request.url).pathname === "/api/v1/me/profile") ownProfilePatches++;
    if (response.method === "Fetch.requestPaused") {
      const { requestId, request } = response.params;
      if (holdingRequest && request.method === "GET") {
        heldRequests.add(requestId);
      } else if (request.method !== failingMethod) {
        void call("Fetch.continueRequest", { requestId });
      } else {
        failingMethod = undefined;
        void call("Fetch.fulfillRequest", { requestId, responseCode: 503 }).then(() => call("Fetch.disable"));
      }
    }
    if (response.method === "Runtime.consoleAPICalled" && response.params.type === "error" &&
        response.params.args.some(arg => typeof arg.value === "string" && /DataChannel error on .*User-Initiated Abort/.test(arg.value))) intentionalAbortErrors++;
    if (response.method === "Runtime.consoleAPICalled" && response.params.type === "error" &&
        response.params.args.some(arg => typeof arg.value === "string" && /publisher data channel '[A-Z_]+' closed unexpectedly/.test(arg.value))) publisherCloseErrors++;
    if (response.method === "Runtime.exceptionThrown" || (response.method === "Runtime.consoleAPICalled" && response.params.type === "error")) clientErrors++;
    if (response.method === "Runtime.consoleAPICalled" && response.params.args.some(arg => typeof arg.value === "string" && arg.value.includes("two children with the same key"))) duplicateKeyWarnings++;
    if (response.method === "Network.webSocketFrameReceived" &&
        response.params.response.payloadData.includes('"type":"meeting.changed"')) meetingSignals++;
    if (response.method === "Network.webSocketFrameReceived" &&
        response.params.response.payloadData.trim() === JSON.stringify({ version: 1, type: "call.changed" })) callSignals++;
  };
  function call(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => { pending.delete(id); reject(Error(method + " timed out")); }, 12000);
      pending.set(id, (response) => {
        clearTimeout(timer);
        pending.delete(id);
        if (response.error) reject(Error(response.error.message));
        else resolve(response.result);
      });
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function run(expression) {
    const result = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw Error("Browser operation failed: " + (result.exceptionDetails.exception?.description ?? result.exceptionDetails.text));
    return result.result.value;
  }
  const go = (path) => call("Page.navigate", { url: origin + path });
  const shows = (text) => run("document.body?.innerText.includes(" + JSON.stringify(text) + ")");
  const click = (text) => run("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().includes(" +
    JSON.stringify(text) + "))?.click(); true");
  await call("Page.enable");
  await call("Runtime.enable");
  await call("Network.enable");
  await call("Page.addScriptToEvaluateOnNewDocument", { source: "(" + (() => {
    if (window.workspaceTestSockets) return;
    window.workspaceTestSockets = [];
    window.workspaceTestMediaSockets = [];
    window.workspaceTestPublisherChannels = [];
    window.workspaceTestPeerConnections = new Set();
    const createDataChannel = RTCPeerConnection.prototype.createDataChannel;
    RTCPeerConnection.prototype.createDataChannel = function (...args) {
      const channel = createDataChannel.apply(this, args);
      window.workspaceTestPeerConnections.add(this);
      window.workspaceTestPublisherChannels.push(channel);
      return channel;
    };
    window.WebSocket = class extends WebSocket {
      constructor(url, ...protocols) {
        const path = new URL(url, location.href).pathname;
        if (window.workspaceTestOffline && path === "/api/v1/ws") throw new Error("Test socket offline");
        super(url, ...protocols);
        if (path === "/api/v1/ws") {
          this.commands = [];
          window.workspaceTestSockets.push(this);
        } else if (path.startsWith("/rtc")) window.workspaceTestMediaSockets.push(this);
      }
      send(data) {
        if (this.commands && typeof data === "string") this.commands.push(JSON.parse(data));
        return super.send(data);
      }
    };
  }).toString() + ")()", runImmediately: true });
  async function failNextRequest(method, urlPattern) {
    failingMethod = method;
    await call("Fetch.enable", { patterns: [{ urlPattern, requestStage: "Request" }] });
  }
  async function holdRequests(urlPattern) {
    holdingRequest = true;
    await call("Fetch.enable", { patterns: [{ urlPattern, requestStage: "Request" }] });
  }
  async function resumeRequests() {
    holdingRequest = false;
    await Promise.allSettled([...heldRequests].map(requestId => call("Fetch.continueRequest", { requestId })));
    heldRequests.clear();
    await call("Fetch.disable");
  }
  return { run, go, shows, click, call, failNextRequest, holdRequests, resumeRequests,
    hasHeldRequest: () => heldRequests.size > 0, ownProfilePatches: () => ownProfilePatches, intentionalAbortErrors: () => intentionalAbortErrors, publisherCloseErrors: () => publisherCloseErrors, callSignals: () => callSignals, meetingSignals: () => meetingSignals, duplicateKeyWarnings: () => duplicateKeyWarnings, clientErrors: () => clientErrors, close: () => socket.close() };
}

async function choose(browser) {
  const needsRetry = () => browser.run("document.querySelector('.workspace-state[role=alert] button')?.click()");
  try {
    await until(async () => {
      if (await browser.run("Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim().includes('general'))")) return true;
      await needsRetry();
      return false;
    }, "channel navigation");
    await browser.click("general");
    await until(async () => {
      if (await browser.run("Boolean(document.querySelector('.composer .tiptap'))")) return true;
      await needsRetry();
      return false;
    }, "message composer");
  } catch (error) {
    const detail = await browser.run("document.body?.innerText.slice(0, 400)");
    throw new Error("Channel navigation did not load. Browser displayed " + JSON.stringify(detail), { cause: error });
  }
}
async function login(browser, account, key, retry = true, selectGeneral = true) {
  await browser.go("/login");
  await until(() => browser.run("Boolean(document.querySelector('input[name=account]'))"), "login form");
  // Wait for React to hydrate before submitting the actual form.
  await until(() => browser.run("Boolean(document.querySelector('form') && Object.keys(document.querySelector('input[name=account]')?.form ?? {}).some(k => k.startsWith('__reactProps')))"), "login hydration");
  await browser.run("(() => { document.querySelector('input[name=account]').value=" + JSON.stringify(account) +
    ";document.querySelector('input[name=key]').value=" + JSON.stringify(key) + ";document.querySelector('form').requestSubmit(); return true; })()");
  try {
    await until(() => browser.run("document.querySelector('.workspace-connection')?.dataset.connected === 'true'"), account + " authenticated socket");
  } catch (error) {
    const view = await browser.run("({ page: location.pathname, text: document.body?.innerText.slice(0, 260), sockets: window.workspaceTestSockets?.length })");
    if (retry && view.page === "/workspace" && view.text.includes("A current employee session is required.")) {
      await login(browser, account, key, false, selectGeneral);
      return;
    }
    throw new Error(account + " could not connect: " + JSON.stringify(view), { cause: error });
  }
  if (selectGeneral) await choose(browser);
}
async function fillEditor(browser, selector, body) {
  await browser.call("Page.bringToFront");
  await until(() => browser.run("(() => {const field=document.querySelector(" + JSON.stringify(selector) + "); if(!field||!field.getClientRects().length||field.matches(':disabled,[contenteditable=false]'))return false; field.focus();if(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement)field.select();else getSelection().selectAllChildren(field);return document.activeElement===field;})()"), "editable field " + selector);
  await browser.call("Input.insertText", { text: body });
}
async function send(browser, body, enter = false) {
  await until(() => browser.run("Boolean(document.querySelector('.composer .tiptap'))"), "authorized message composer");
  await fillEditor(browser, ".composer .tiptap", body);
  await until(() => browser.run("Array.from(document.querySelectorAll('button')).some(b=>b.getAttribute('aria-label')==='Send message' && !b.disabled)"), "send enabled");
  if (enter) await browser.run("document.querySelector('.composer .tiptap').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))");
  else await browser.run("document.querySelector('button[aria-label=\"Send message\"]').click(); true");
}
async function retiredMeetingAdmission(browser, socketField) {
  // LiveKit may open the transport before returning its admission decision.
  // Inspect the signal response without returning the socket URL or token.
  return browser.run("(" + (field => new Promise(resolve => {
    const ws = new WebSocket(window[field]);
    ws.binaryType = "arraybuffer";
    const finish = result => { clearTimeout(timer); resolve(result); ws.close(); };
    const timer = setTimeout(() => finish("unresolved"), 4000);
    ws.onerror = () => finish("denied");
    ws.onclose = () => finish("denied");
    ws.onmessage = ({ data }) => {
      if (typeof data === "string") {
        const response = JSON.parse(data);
        if (response.join) finish("admitted");
        else if (response.leave) finish("denied");
      } else {
        // LiveKit SignalResponse encodes JoinResponse as field 1 and LeaveRequest as field 8.
        const tag = new Uint8Array(data)[0];
        if (tag === 0x0a) finish("admitted");
        else if (tag === 0x42) finish("denied");
      }
    };
  })).toString() + ")(" + JSON.stringify(socketField) + ")");
}

async function installScreenCapture(client, cancelFirst) {
  await client.run("(" + ((cancelFirst) => {
    window.testScreenTracks = [];
    window.testCancelShare = cancelFirst;
    navigator.mediaDevices.getDisplayMedia = async () => {
      if (window.testCancelShare) throw new DOMException("Cancelled", "NotAllowedError");
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const stream = canvas.captureStream(12);
      const track = stream.getVideoTracks()[0];
      window.testScreenTracks.push(track);
      const ctx = canvas.getContext("2d");
      let frame = 0;
      const tick = setInterval(() => {
        if (track.readyState === "ended") return clearInterval(tick);
        // Both test frames must be distinguishable from the presentation's dark letterbox.
        ctx.fillStyle = frame++ % 2 === 0 ? "#29bce5" : "#ffba35";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }, 70);
      return stream;
    };
  }).toString() + ")(" + JSON.stringify(cancelFirst) + ")");
}

const screenVisible = client => client.run("[...document.querySelectorAll('.screen-presentations video')].some(video => video.videoWidth > 0 && video.currentTime > 0)");
const isExpanded = client => client.run("document.querySelector('.presentation-toggle')?.getAttribute('aria-expanded') === 'true'");
const togglePresentation = client => client.run("document.querySelector('.presentation-toggle').click()");

async function waitForPresentationFrame(viewer, label) {
  const previousFrames = await viewer.run("document.querySelector('.presentation-feeds video')?.getVideoPlaybackQuality().totalVideoFrames ?? 0");
  await until(() => viewer.run("(" + ((previous) => {
    const video = document.querySelector(".presentation-feeds video");
    const track = video?.srcObject?.getVideoTracks()[0];
    if (!video?.videoWidth || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || track?.readyState !== "live" || track.muted ||
      !video.getClientRects().length || video.getVideoPlaybackQuality().totalVideoFrames <= previous) return false;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d");
    context.drawImage(video, Math.floor(video.videoWidth / 2), Math.floor(video.videoHeight / 2), 1, 1, 0, 0, 1, 1);
    const [red, green, blue] = context.getImageData(0, 0, 1, 1).data;
    // Allow for WebRTC color conversion and compression of the cyan or yellow test source.
    return (red < 130 && green > 130 && blue > 130) || (red > 160 && green > 100 && blue < 130);
  }).toString() + ")(" + previousFrames + ")"), label);
}

async function verifyPresentationLayout(viewer, otherViewer) {
  await until(() => screenVisible(viewer), "presentation plays");
  await until(() => viewer.run("[...document.querySelectorAll('.call-overlay audio')].some(audio => audio.currentTime > 0)"), "remote audio plays through presentation");
  const before = await viewer.run("(" + (() => {
    const screen = document.querySelector(".presentation-feeds");
    const gallery = document.querySelector(".meeting-participants");
    const video = screen.querySelector("video");
    const audio = [...document.querySelectorAll(".call-overlay audio")].find(audio => audio.currentTime > 0);
    const bound = screen.getBoundingClientRect();
    const cameras = [...gallery.querySelectorAll("video")].map(element => [element, element.srcObject]);
    window.presentationFixture = { video, stream: video.srcObject, track: video.srcObject.getVideoTracks()[0], audio, audioStream: audio.srcObject, cameras };
    return { area: bound.width * bound.height, sockets: window.workspaceTestMediaSockets.length, time: video.currentTime, audioTime: audio.currentTime };
  }).toString() + ")()");
  assert.equal(await isExpanded(viewer), false);
  assert.equal(await isExpanded(otherViewer), false);
  await viewer.call("Page.bringToFront");
  assert.equal(await viewer.run("document.querySelector('.presentation-toggle').focus(); document.activeElement === document.querySelector('.presentation-toggle')"), true);
  await viewer.call("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " });
  await viewer.call("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  await until(() => isExpanded(viewer), "keyboard expands the local presentation");
  assert.equal(await isExpanded(otherViewer), false, "expansion does not change another employee's layout");
  await until(() => viewer.run("(" + ((baseline) => {
    const screen = document.querySelector(".presentation-feeds").getBoundingClientRect();
    const gallery = document.querySelector(".meeting-participants");
    const { video, stream, track, audio, audioStream, cameras } = window.presentationFixture;
    const dock = document.querySelector(".call-dock").getBoundingClientRect();
    return screen.width * screen.height > baseline.area && getComputedStyle(gallery).display === "none" &&
      dock.top >= screen.bottom && dock.bottom <= innerHeight &&
      video.srcObject === stream && video.srcObject.getVideoTracks()[0] === track && video.currentTime > baseline.time &&
      audio.srcObject === audioStream && audio.currentTime > baseline.audioTime &&
      cameras.every(([element, media]) => element.isConnected && element.srcObject === media);
  }).toString() + ")(" + JSON.stringify(before) + ")"), "expanded stage retains audio, camera streams, and screen playback");
  await waitForPresentationFrame(viewer, "expanded presentation decodes a fresh synthetic frame");
  await viewer.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await viewer.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(async () => !await isExpanded(viewer), "Escape restores the participant layout");
  assert.equal(await viewer.run("document.activeElement === document.querySelector('.presentation-toggle')"), true);
  assert.equal(await viewer.run("window.workspaceTestMediaSockets.length"), before.sockets);
  assert.equal(await viewer.run("window.presentationFixture.video === document.querySelector('.presentation-feeds video')"), true);
  assert.equal(await viewer.run("getComputedStyle(document.querySelector('.meeting-participants')).display !== 'none'"), true);
  await waitForPresentationFrame(viewer, "restored presentation decodes a fresh synthetic frame");
  assert.equal(await viewer.run("(() => { const {video,stream,track,audio,audioStream,cameras}=window.presentationFixture; return video.srcObject===stream && video.srcObject.getVideoTracks()[0]===track && audio.isConnected && audio.srcObject===audioStream && cameras.every(([element,media])=>element.isConnected && element.srcObject===media); })()"), true,
    "restoring the participant layout preserves screen, audio, and camera streams");
}

async function takeScreenshot(browser, name, viewport = { width: 1440, height: 960, mobile: false }, beforeCapture) {
  const folder = process.env.MVP_TEST_SCREENSHOTS;
  if (!folder) return;
  await mkdir(folder, { recursive: true });
  await browser.call("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1 });
  try {
    await beforeCapture?.();
    const screenshot = await browser.call("Page.captureScreenshot", { format: "png" });
    await writeFile(join(folder, name), Buffer.from(screenshot.data, "base64"));
  } finally {
    await browser.call("Emulation.clearDeviceMetricsOverride");
  }
}

async function renderedConversation(browser, name) {
  await until(() => browser.run("document.querySelector('[aria-current=page].conversation-row > span:last-child')?.textContent.trim() === " + JSON.stringify(name)), name + " selected in sidebar");
  await until(() => browser.run("document.querySelector('.chat-title h1')?.textContent === " + JSON.stringify(name)), name + " in conversation header");
}

async function selectSection(browser, section) {
  await browser.run("document.querySelector('[data-section=" + section + "]').click()");
  await until(() => browser.run("document.querySelector('.live-workspace').dataset.activeSection===" + JSON.stringify(section) + " && document.querySelectorAll('.unified-rail [aria-current=page]').length===1 && document.querySelector('.unified-rail [aria-current=page]').dataset.section===" + JSON.stringify(section)), section + " selected");
}

async function verifyUnifiedNavigation(browser) {
  await until(() => browser.run("document.querySelector('.composer .tiptap') && window.workspaceTestSockets.at(-1)?.commands.some(cmd=>cmd.type==='conversation.subscribe')"), "conversation ready before navigating");
  await fillEditor(browser, ".composer .tiptap", "Draft retained across workspace sections");
  await browser.run("window.shellBefore = { root: document.querySelector('.live-workspace'), timeline: document.querySelector('.timeline'), editor: document.querySelector('.composer .tiptap'), scroll: document.querySelector('.timeline').scrollTop, socket: window.workspaceTestSockets.at(-1), commands: window.workspaceTestSockets.at(-1).commands.filter(cmd=>['conversation.subscribe','conversation.unsubscribe'].includes(cmd.type)).length, socketCount: window.workspaceTestSockets.length }; true");
  await selectSection(browser, "home");
  await until(() => browser.shows("Welcome, Employee A"), "authenticated Home greeting");
  await until(() => browser.run("document.querySelector('.section-home').innerText.includes('Notifications') && document.querySelector('.section-home').innerText.includes('Reminders')"), "Home activity uses existing data");
  await takeScreenshot(browser, "shell-home-1440.png", { width: 1440, height: 960, mobile: false });
  await browser.run("Array.from(document.querySelectorAll('.section-home button')).find(button=>button.textContent==='Open inbox').click()");
  await until(() => browser.run("Boolean(document.querySelector('.notification-inbox:popover-open'))"), "Home opens the persistent notification inbox");
  await browser.run("document.querySelector('.notification-inbox:popover-open').hidePopover()");
  await selectSection(browser, "work");
  await until(() => browser.run("document.querySelector('.workspace-page-heading h1')?.textContent==='Saved'"), "Work opens Saved");
  await browser.run("Array.from(document.querySelectorAll('.section-subnav button')).find(button=>button.textContent==='Reminders').click()");
  await until(() => browser.run("document.querySelector('.workspace-page-heading h1')?.textContent==='Reminders'"), "Work opens reminders");
  await takeScreenshot(browser, "shell-work-1440.png", { width: 1440, height: 960, mobile: false });
  await selectSection(browser, "people");
  await until(() => browser.run("Boolean(document.querySelector('.directory-person'))"), "People shows directory");
  await takeScreenshot(browser, "shell-people-1440.png", { width: 1440, height: 960, mobile: false });
  await selectSection(browser, "me");
  await until(() => browser.run("document.querySelector('.section-me')?.innerText.includes('Employee A')"), "Me uses own account");
  await takeScreenshot(browser, "shell-me-1440.png", { width: 1440, height: 960, mobile: false });
  await browser.run("Array.from(document.querySelectorAll('.section-me button')).find(button=>button.textContent==='View my profile').click()");
  await until(() => browser.run("document.querySelector('.employee-profile-panel')?.innerText.includes('employee-a@example.test')"), "Me opens authenticated own profile");
  await browser.run("document.querySelector('[aria-label=\"Close profile\"]').click()");
  await until(() => browser.run("document.activeElement?.textContent==='View my profile'"), "Me profile restores opener focus");
  await browser.run("Array.from(document.querySelectorAll('.section-me button')).find(button=>button.textContent==='Open account settings').click()");
  await until(() => browser.run("Boolean(document.querySelector('.employee-settings'))"), "Me opens existing account settings");
  await browser.run("document.querySelector('[aria-label=\"Close account settings\"]').click()");
  await until(() => browser.run("document.activeElement?.textContent==='Open account settings'"), "Me settings restore opener focus");
  await selectSection(browser, "more");
  await until(() => browser.run("Boolean(document.querySelector('button[aria-label=\"Workspace Administration\"]'))"), "owner has administration in More");
  await takeScreenshot(browser, "shell-more-1440.png", { width: 1440, height: 960, mobile: false });
  for (const [width,height] of [[320,800],[375,800],[640,800],[768,960],[920,960],[1024,960],[1440,960],[320,420]]) {
    await browser.call("Emulation.setDeviceMetricsOverride", {width,height,deviceScaleFactor:1,mobile:false});
    await until(() => browser.run("innerWidth==="+width+"&&innerHeight==="+height), "shell viewport applied");
    for (const section of ["home", "work", "people", "me", "more"]) {
      await selectSection(browser, section);
      const bounds = await browser.run("(() => {const page=[...document.querySelectorAll('.workspace-page')].find(element=>element.getClientRects().length);const rail=document.querySelector('.unified-rail');return {pageRight:page?.getBoundingClientRect().right,pageWidth:page?.clientWidth,pageScroll:page?.scrollWidth,documentWidth:document.documentElement.scrollWidth,targets:Array.from(rail.querySelectorAll('[data-section]'),button=>{const rect=button.getBoundingClientRect();return [rect.width,rect.height]})};})()");
      assert.ok(bounds.pageRight<=width && bounds.pageScroll<=bounds.pageWidth+1 && bounds.documentWidth<=width && bounds.targets.every(([w,h])=>w>=44&&h>=44), section+" fits "+width+"×"+height+": "+JSON.stringify(bounds));
    }
    await selectSection(browser, "home");
    await takeScreenshot(browser, `shell-home-${width}-${height}.png`, {width,height,mobile:false});
  }
  await browser.call("Emulation.clearDeviceMetricsOverride");
  await selectSection(browser, "chat");
  await renderedConversation(browser, "general");
  assert.equal(await browser.run("(() => { const before=window.shellBefore; return before.root===document.querySelector('.live-workspace') && before.timeline===document.querySelector('.timeline') && before.editor===document.querySelector('.composer .tiptap') && before.editor.textContent==='Draft retained across workspace sections' && Math.abs(before.timeline.scrollTop-before.scroll)<=1 && before.socket===window.workspaceTestSockets.at(-1) && before.socket.readyState===WebSocket.OPEN && window.workspaceTestSockets.length===before.socketCount && before.socket.commands.filter(cmd=>['conversation.subscribe','conversation.unsubscribe'].includes(cmd.type)).length===before.commands; })()"), true, "section changes retain workspace, timeline, draft, socket and subscription");
  await browser.run("document.querySelector('.composer .tiptap').focus(); getSelection().selectAllChildren(document.querySelector('.composer .tiptap'))");
  await browser.call("Input.dispatchKeyEvent", {type:"keyDown", key:"Backspace", windowsVirtualKeyCode:8});
  await browser.call("Input.dispatchKeyEvent", {type:"keyUp", key:"Backspace", windowsVirtualKeyCode:8});
  await until(() => browser.run("document.querySelector('[aria-label=\"Send message\"]')?.disabled"), "test draft cleared");
  await browser.call("Page.bringToFront");
  await selectSection(browser, "home");
  await browser.run("document.querySelector('[data-section=home]').focus()");
  await browser.call("Input.dispatchKeyEvent", {type:"keyDown", key:"Tab", code:"Tab", windowsVirtualKeyCode:9});
  await browser.call("Input.dispatchKeyEvent", {type:"keyUp", key:"Tab", code:"Tab", windowsVirtualKeyCode:9});
  assert.equal(await browser.run("document.activeElement.dataset.section==='chat' && document.activeElement.matches(':focus-visible')"), true, "primary navigation keyboard order and focus");
  await browser.call("Input.dispatchKeyEvent", {type:"keyDown", key:" ", code:"Space", windowsVirtualKeyCode:32});
  await browser.call("Input.dispatchKeyEvent", {type:"keyUp", key:" ", code:"Space", windowsVirtualKeyCode:32});
  await until(() => browser.run("document.querySelector('.live-workspace').dataset.activeSection==='chat' && document.activeElement===document.querySelector('.chat-title h1')"), "keyboard activates Chat and restores heading focus");
  console.log("Unified navigation passed all six sections, authorized data, draft, workspace element, subscription, socket and keyboard focus continuity.");
}

async function verifyMediaSectionContinuity(browser, kind) {
  const overlay = kind === "call" ? ".call-overlay:not(.meeting-overlay)" : ".meeting-overlay";
  await browser.run("(" + ((selector) => {
    const room = document.querySelector(selector);
    const media = [...room.querySelectorAll('audio,video')].filter(element => element.srcObject?.getTracks().length);
    const senders = [...window.workspaceTestPeerConnections].filter(peer => peer.connectionState !== 'closed').flatMap(peer => peer.getSenders()).filter(sender => sender.track?.readyState === 'live');
    window.sectionMediaBefore = { room, root: document.querySelector('.live-workspace'), socket: window.workspaceTestSockets.at(-1), socketCount: window.workspaceTestSockets.length,
      mediaSockets: window.workspaceTestMediaSockets.slice(), openMedia: window.workspaceTestMediaSockets.filter(ws=>ws.readyState===WebSocket.OPEN),
      media: media.map(element => ({ element, stream: element.srcObject, tracks: element.srcObject.getTracks(), time: element.currentTime })),
      senders: senders.map(sender=>({sender,track:sender.track})), screens: (window.testScreenTracks ?? []).filter(track => track.readyState === 'live') };
    return media.length;
  }).toString() + ")(" + JSON.stringify(overlay) + ")");
  assert.ok(await browser.run("window.sectionMediaBefore.media.length>0 && window.sectionMediaBefore.senders.length>0 && window.sectionMediaBefore.openMedia.length===1"), "active local and remote media and signaling attached before switching");
  const diagnostics = [browser.intentionalAbortErrors(), browser.publisherCloseErrors()];
  await browser.click("Back to messages");
  await until(() => browser.shows(kind === "call" ? "Return to call" : "Return to meeting"), "media minimized");
  for (const section of ["work", "people", "me", "home", "chat"]) {
    await selectSection(browser, section);
    const continuity = await browser.run("(" + (() => {
      const before = window.sectionMediaBefore;
      return {
        workspace: before.root === document.querySelector('.live-workspace'),
        room: before.room.isConnected,
        workspaceSocket: before.socket === window.workspaceTestSockets.at(-1) && before.socket.readyState === WebSocket.OPEN && window.workspaceTestSockets.length === before.socketCount,
        mediaSockets: before.mediaSockets.length === window.workspaceTestMediaSockets.length && before.mediaSockets.every((ws,index)=>ws===window.workspaceTestMediaSockets[index]) && before.openMedia.every(ws=>ws.readyState===WebSocket.OPEN),
        attachedMedia: before.media.every(({element,stream,tracks})=>element.isConnected && element.srcObject===stream && tracks.every(track=>track.readyState==='live' && stream.getTracks().includes(track))),
        publishedTracks: before.senders.every(({sender,track})=>sender.track===track && track.readyState==='live'),
        screenCapture: before.screens.every(track=>track.readyState==='live' && window.testScreenTracks.includes(track)),
      };
    }).toString()+")()");
    assert.ok(Object.values(continuity).every(Boolean), kind + " retains room, media and sockets in " + section + ": " + JSON.stringify(continuity));
  }
  await browser.click(kind === "call" ? "Return to call" : "Return to meeting");
  await until(() => browser.run("window.sectionMediaBefore.room.isConnected && !window.sectionMediaBefore.room.hidden"), "original room restored");
  await until(() => browser.run("window.sectionMediaBefore.media.some(({element,time})=>element.currentTime>time)"), "media playback continues after restoration");
  assert.deepEqual([browser.intentionalAbortErrors(), browser.publisherCloseErrors()], diagnostics, "section changes cause no media diagnostics");
  console.log("Active " + kind + " preserved room, media tracks and workspace/signaling sockets across all primary sections.");
}

async function verifySharedFoundation(browser) {
  if (process.env.MVP_TEST_LOOPBACK_MEDIA === "true") {
    await until(() => browser.run("Boolean(document.querySelector('.meeting-actions [aria-label=\"Start voice meeting\"]'))"), "authorized meeting header controls");
  }
  try {
    for (const [width, height] of [[320,800],[375,800],[640,800],[768,960],[920,960],[1024,960],[1440,960],[320,420]]) {
      const viewport = { width, height, mobile: false };
      await browser.call("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1 });
      await until(() => browser.run("innerWidth === " + width + " && innerHeight === " + height), "responsive viewport applied");
      assert.equal(await browser.run("(" + (() => {
        const title = document.querySelector(".chat-title h1");
        const composer = document.querySelector(".rich-composer").getBoundingClientRect();
        const header = document.querySelector(".chat-header").getBoundingClientRect();
        const controls = [...document.querySelectorAll(".chat-titlebar button, .chat-titlebar input")];
        return title.textContent === "general" && title.title === "general" && title.scrollWidth <= title.clientWidth + 1 &&
          document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth &&
          composer.bottom <= innerHeight && header.bottom <= composer.top && controls.every(control => {
            const bounds = control.getBoundingClientRect();
            return bounds.width > 0 && bounds.height > 0 && bounds.left >= 0 && bounds.right <= innerWidth && bounds.bottom <= header.bottom;
          });
      }).toString() + ")()"), true, `channel title, controls and composer fit ${width}×${height}`);
      await takeScreenshot(browser, `foundation-channel-${width}-${height}.png`, viewport);
    }
    await browser.call("Page.bringToFront");
    await browser.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await browser.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    assert.equal(await browser.run("(() => { const button=document.querySelector('.global-search'); button.focus(); const style=getComputedStyle(button); return document.activeElement===button && button.matches(':focus-visible') && parseFloat(style.outlineWidth)>=2 && style.outlineStyle==='solid'; })()"), true, "search has visible keyboard focus");
    await browser.call("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    assert.equal(await browser.run("matchMedia('(prefers-reduced-motion: reduce)').matches && getComputedStyle(document.querySelector('.global-search')).transitionDuration.split(',').every(duration=>parseFloat(duration)===0)"), true, "shared transitions honor reduced motion");
  } finally {
    await browser.call("Emulation.clearDeviceMetricsOverride");
    await browser.call("Emulation.setEmulatedMedia", { features: [] });
  }
  console.log("Shared foundation passed seven viewport widths, short viewport, visible keyboard focus and reduced motion.");
}

function membership(value) {
  const command = "UPDATE conversation_members SET left_at=" + value + " WHERE user_id='" + employeeB + "' AND conversation_id='" + channel + "'";
  const run = spawnSync("psql.exe", ["--no-password", "--dbname", db.href, "--set", "ON_ERROR_STOP=1", "--command", command], { stdio: "ignore" });
  assert.equal(run.status, 0, "fixture membership change");
}

let a, b, c, secondSession;
async function runScenarios() {
  if (organizationOnly) {
    assert.ok(thirdKey, "configure the third fixture employee");
    a = await browser(binary);
    b = await browser(edgeBinary ?? binary);
    c = await browser(process.env.MVP_TEST_BRAVE ?? binary);
    await login(a, "employee-a", keys[0]);
    await login(b, "employee-b", keys[1]);
    await login(c, "employee-c", thirdKey, true, false);
    await verifyOrganization(a,b,c,until,fillEditor,selectSection,takeScreenshot);
    return;
  }
  if (messageActionsOnly || profileOnly || sidebarOnly) {
    assert.ok(thirdKey, "configure the third fixture employee");
    a = await browser(binary);
    b = await browser(edgeBinary ?? binary);
    c = await browser(process.env.MVP_TEST_BRAVE ?? binary);
    await login(a, "employee-a", keys[0]);
    await login(b, "employee-b", keys[1]);
    await login(c, "employee-c", thirdKey, true, false);
    if (sidebarOnly) await verifySidebarDirectories(a, b, until, choose, send, fillEditor);
    if (profileOnly) {
      secondSession = await browser(binary);
      await login(secondSession, "employee-a", keys[0]);
      await verifyEmployeeProfile(a, b, secondSession, until, choose, fillEditor);
      await secondSession.run("document.querySelector('.employee-rail-button').click()");
      await until(() => secondSession.run("Boolean(document.querySelector('.employee-menu:popover-open'))"), "logout menu opens");
      await secondSession.click("Sign out of SkillConnect");
      await until(() => secondSession.shows("individually provisioned access key"), "profile menu logout");
      const profilePath = "/api/v1/me/profile?workspace_id=f0000000-0000-4000-8000-000000000001";
      assert.equal(await secondSession.run("fetch("+JSON.stringify(profilePath)+").then(r=>r.status)"), 401);
      assert.equal(await a.run("fetch("+JSON.stringify(profilePath)+").then(r=>r.status)"), 200);
    }
    if (messageActionsOnly) {
      await verifyRichComposer(a, b, c, until, choose, fillEditor);
      await verifyMessageActions(a, b, c, until, send, fillEditor);
    }
    return;
  }
  if (adminOnly) {
    assert.ok(thirdKey, "configure the third fixture employee");
    a = await browser(binary);
    b = await browser(edgeBinary ?? binary);
    c = await browser(process.env.MVP_TEST_BRAVE ?? binary);
    await login(a, "employee-a", keys[0]);
    await login(b, "employee-b", keys[1]);
    await verifyAdminRevocation(a, b, until, employeeB);
    await verifyAdministration(a, until);
    await verifyAdminRevocation(a, b, until, employeeB, true);
    await login(c, "employee-c", thirdKey, true, false);
    await verifyNoAdmin(c);
    console.log("Role revocation closed the open administration panel and the Intern role was denied by Go.");
    return;
  }
  const forged = await fetch(origin + "/api/v1/conversations/" + channel + "/messages", {
    headers: { Authorization: "Bearer caller-selected-identity" },
  });
  assert.equal(forged.status, 401);
  const crossOrigin = await fetch(origin + "/api/mvp/login", {
    method: "POST", headers: { Origin: "https://different-origin.example", "Content-Type": "application/json" }, body: "{}",
  });
  assert.equal(crossOrigin.status, 403);
  a = await browser(binary);
  await login(a, "employee-a", keys[0]);
  b = await browser(edgeBinary ?? binary);
  await login(b, "employee-b", keys[1]);
  await renderedConversation(a, "general");
  await verifySharedFoundation(a);
  await verifyUnifiedNavigation(a);
  await until(() => a.run("Array.from(document.querySelectorAll('.conversation-row > span:last-child')).some(row => row.textContent.trim() === 'Employee B')"), "real DM peer while channel is selected");
  assert.deepEqual(await a.run("Array.from(document.querySelectorAll('.conversation-row > span:last-child'), row => row.textContent.trim())"), ["general", "Employee B"]);
  await a.click("Sidebar");
  assert.equal(await a.run("document.querySelector('#workspace-sidebar').hidden"), true);
  await a.click("Sidebar");
  assert.equal(await a.run("document.querySelector('#workspace-sidebar').hidden"), false);
  await a.run("document.querySelector('.side-group summary').click()");
  assert.equal(await a.run("document.querySelector('.side-group').open"), false);
  await a.run("document.querySelector('.side-group summary').click()");
  await a.click("Find a conversation");
  await until(() => a.run("Boolean(document.querySelector('dialog[open] input[type=search]'))"), "conversation directory");
  await a.run("Array.from(document.querySelectorAll('dialog[open] .search-results button')).find(row => row.textContent.includes('Employee B')).click()");
  await renderedConversation(a, "Employee B");
  await selectSection(a, "home");
  await until(() => a.shows("Welcome, Employee A"), "Home opens the authenticated landing view");
  await selectSection(a, "chat");
  await renderedConversation(a, "Employee B");
  await choose(a);
  await renderedConversation(a, "general");
  await until(() => a.run("document.querySelector('[aria-label=\"Send message\"]')?.disabled === true"), "empty composer disabled");
  await a.call("Emulation.setDeviceMetricsOverride", { width: 800, height: 720, deviceScaleFactor: 1, mobile: false });
  await a.run("document.querySelector('[aria-label=\"Toggle workspace navigation\"]').click()");
  await until(() => a.run("document.querySelector('#workspace-sidebar').getBoundingClientRect().width > 0"), "narrow sidebar opens");
  await choose(a);
  await until(() => a.run("getComputedStyle(document.querySelector('#workspace-sidebar')).display === 'none'"), "narrow sidebar closes after selection");
  await a.call("Emulation.clearDeviceMetricsOverride");
  await a.run("document.querySelector('.composer .tiptap').focus()");
  await a.call("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8, text: "\r" });
  await a.call("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
  assert.equal(await a.run("Boolean(document.querySelector('.composer .tiptap br'))"), true);
  const messageA = "Hello from Employee A";
  const messageB = "Hello from Employee B";
  assert.equal(await b.shows(messageA), false, "use a fresh fixture database");
  assert.equal(await a.shows(messageB), false, "use a fresh fixture database");
  await send(a, messageA, true);
  await until(() => b.shows(messageA), "B receives A without refreshing");
  await send(b,messageB);
  await until(() => a.shows(messageB), "A receives B without refreshing");
  for (const account of [a,b]) {
    const previousPage = await account.run("performance.timeOrigin");
    await account.go("/workspace");
    await until(async () => await account.run("performance.timeOrigin") !== previousPage, "fresh document after reload");
    await choose(account);
    await until(async () => await account.shows(messageA) && await account.shows(messageB), "database history after reload");
  }

  assert.equal(await a.run("Array.from(document.querySelectorAll('.message')).find(row=>row.innerText.includes('Hello from Employee B')).querySelector('strong').textContent"), "Employee B");
  assert.equal(await a.run("Boolean(document.querySelector('.message time[datetime]'))"), true);
  await takeScreenshot(a, "workspace-channel.png");
  const missed = "Recovered after a temporary disconnect";
  await until(() => b.run("window.workspaceTestSockets?.some(ws => ws.readyState === WebSocket.OPEN)"), "instrumented workspace socket");
  await b.run("window.workspaceTestOffline=true; window.workspaceTestSockets.find(ws => ws.readyState === WebSocket.OPEN).close(1000)");
  await until(() => b.shows("Realtime reconnecting"), "realtime transport reconnecting");
  await send(a, missed);
  await until(() => a.shows(missed), "message persisted during B disconnect");
  assert.equal(await b.shows(missed), false);
  await b.run("window.workspaceTestOffline=false");
  await until(() => b.shows("Realtime connected"), "realtime transport recovered");
  await until(() => b.shows(missed), "missed message recovered into the current timeline");
  assert.equal(await b.run("Array.from(document.querySelectorAll('.message')).filter(row=>row.innerText.includes('Recovered after a temporary disconnect')).length"), 1);
  assert.equal(await b.run("window.workspaceTestSockets.filter(ws=>ws.readyState===WebSocket.OPEN).length"), 1);
  assert.deepEqual(await b.run("window.workspaceTestSockets.at(-1).commands.filter(cmd=>cmd.type==='conversation.subscribe').map(cmd=>cmd.conversation_id)"), [channel]);
  console.log("Unified live navigation, keyboard sending, history, and one-socket reconnect passed.");

  await verifyNotificationInbox({ owner: a, peer: b, channel, employee: employeeB, until, screenshot: takeScreenshot });
  await takeScreenshot(a, "workspace-channel.png");
  if (messagingOnly) return;

  if (edgeBinary) {
    const dm = "f0000000-0000-4000-8000-000000000005";
    const path = "/api/v1/conversations/" + dm + "/calls";
    assert.equal((await fetch(origin + path, { method: "POST", headers: { Origin: origin } })).status, 401);
    const action = (browser, label) => browser.run("document.querySelector('[aria-label=\"" + label + "\"]')?.click(); true");
    const pickDM = () => a.run("Array.from(document.querySelectorAll('.conversation-row')).find(row=>/Direct message|Employee B/.test(row.textContent))?.click(); true");
    await pickDM();
    await renderedConversation(a, "Employee B");
    await until(() => a.run("Boolean(document.querySelector('.composer .tiptap'))"), "DM composer");
    await choose(b);
    await renderedConversation(b, "general");
    await send(a, "Direct message from Employee A");
    await until(() => a.shows("Direct message from Employee A"), "real DM message rendered");
    assert.equal(await b.run("[...document.querySelectorAll('.live-conversation-slot:not([hidden]) .message')].some(row => row.innerText.includes('Direct message from Employee A'))"), false, "DM stayed out of the active channel timeline");
    await takeScreenshot(a, "workspace-direct-message.png");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Start voice call\"]'))"), "DM controls");
    const invite = async (kind) => {
      const signals = b.callSignals();
      await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Start " + kind + " call\"]:not(:disabled)'))"), "caller DM controls");
      await action(a,"Start "+kind+" call");
      await until(() => b.callSignals() > signals, "recipient WebSocket invalidation");
      await until(() => b.shows("Incoming "+kind+" call"),"incoming invitation while recipient is in another conversation");
      await until(() => a.shows("Cancel call"), "caller ringing controls");
    };
    const connected = (browser) => until(() => browser.run("Array.from(document.querySelectorAll('.call-caption [role=status]')).some(x=>x.textContent.startsWith('Connected'))"), "both participants connected");
    const audio = (browser) => until(() => browser.run("Array.from(document.querySelectorAll('audio')).some(x=>x.currentTime>0 && x.srcObject?.getAudioTracks().some(t=>t.readyState==='live'))"), "remote audio");
    const end = async () => {
      await until(() => a.run("Boolean(document.querySelector('.call-overlay:not([hidden]) [aria-label=\"End call\"]:not(:disabled)'))"), "the caller can end the call");
      await action(a,"End call");
      for (const browser of [a,b]) await until(() => browser.shows("Call ended"),"call ended");
      assert.equal(await a.run("Boolean(document.querySelector('.call-overlay'))"),false);
      assert.equal(await b.run("Boolean(document.querySelector('.call-overlay'))"),false);
    };
    const waitLimit = () => delay(5200);
    await invite("voice");
    await b.click("Decline");
    await until(() => a.shows("Call declined"),"decline reached caller");
    await waitLimit();
    await invite("voice");
    await a.click("Cancel call");
    await until(() => b.shows("Call cancelled"),"cancellation reached recipient");
    await waitLimit();
    await invite("voice");
    const expire = spawnSync("psql.exe",["--no-password","--dbname",db.href,"--set","ON_ERROR_STOP=1","--command",
      "UPDATE calls SET expires_at=now() WHERE status='ringing' AND conversation_id='"+dm+"'"],{stdio:"ignore"});
    assert.equal(expire.status,0);
    await until(async () => await a.shows("Missed call") && await b.shows("Missed call"),"timeout reached both participants");
    await waitLimit();
    await invite("voice");
    await b.click("Accept");
    await Promise.all([connected(a),connected(b),audio(a),audio(b)]);
    assert.equal(await a.run("window.workspaceTestMediaSockets.filter(ws=>ws.readyState===WebSocket.OPEN).length"), 1);
    assert.equal(await b.run("window.workspaceTestMediaSockets.filter(ws=>ws.readyState===WebSocket.OPEN).length"), 1);
    await verifyMediaSectionContinuity(a, "call");
    await action(a,"Mute microphone");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Unmute microphone\"]'))"),"microphone muted");
    await action(a,"Unmute microphone");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Mute microphone\"]'))"),"microphone restored");
    await installScreenCapture(a, false);
    await a.click("Share screen");
    await verifyPresentationLayout(b, a);
    assert.equal(await b.run("document.querySelector('.call-self figcaption')?.textContent"), "You");
    assert.equal(await b.shows("Stop sharing"), false, "remote participant cannot stop the presenter");
    await togglePresentation(a);
    await until(() => isExpanded(a), "voice presenter can expand");
    assert.equal(await isExpanded(b), false);
    assert.equal(await a.run("window.testScreenTracks.length"), 1);
    await a.click("Stop sharing");
    await until(() => b.run("document.querySelector('.meeting-body').dataset.presenting === 'false'"), "voice call restores the avatar stage");
    await a.click("Back to messages");
    await until(() => a.shows("Return to call"),"minimized call");
    await choose(a);
    await renderedConversation(a, "general");
    assert.equal(await a.run("window.workspaceTestMediaSockets.filter(ws=>ws.readyState===WebSocket.OPEN).length"), 1);
    assert.equal(await a.run("window.workspaceTestSockets.filter(ws=>ws.readyState===WebSocket.OPEN).length"), 1);
    await pickDM();
    await renderedConversation(a, "Employee B");
    await audio(a);
    await a.click("Return to call");
    await end();
    console.log("Real voice invitation, decline, cancel, expiry, acceptance, mute, and end passed.");
    await waitLimit();
    // Fail only Edge's local inputs. Chrome publishes normally over the real room.
    await b.run("(" + (() => {
      const devices = navigator.mediaDevices;
      const acquire = devices.getUserMedia.bind(devices);
      window.callTestInputErrors = { audio: "NotAllowedError", video: "NotReadableError" };
      window.callTestInputTracks = [];
      devices.getUserMedia = async (constraints) => {
        const name = (constraints.audio && window.callTestInputErrors.audio) ||
          (constraints.video && window.callTestInputErrors.video);
        if (name === "SystemDenied") throw new DOMException("Permission denied by system", "NotAllowedError");
        if (name) throw new DOMException("Injected browser capture failure", name);
        const stream = await acquire(constraints);
        window.callTestInputTracks.push(...stream.getTracks());
        return stream;
      };
    }).toString() + ")()");
    await invite("video");
    await until(() => a.run("Boolean(document.querySelector('.call-camera-choice input'))"), "caller camera choice");
    await a.run("document.querySelector('.call-camera-choice input').click()");
    await b.click("Accept");
    await Promise.all([connected(a), connected(b), audio(b)]);
    assert.equal(await a.run("document.querySelector('.call-self video') === null"), true);
    assert.equal(await a.run("document.querySelector('[aria-label=\"Turn camera on\"]').ariaPressed"), "false");
    await action(a, "Turn camera on");
    await until(() => b.shows("Your camera may be in use by another application"), "camera busy warning");
    await until(() => b.shows("Microphone access is blocked."), "microphone permission warning");
    assert.equal(await b.shows("Others can't hear you."), true);
    assert.equal(await b.shows("Unable to connect to the call."), false);
    assert.equal(await b.run("document.querySelector('.call-self video') === null"), true);
    assert.equal(await b.run("document.querySelector('[aria-label=\"Turn camera on\"]').ariaPressed"), "false");
    assert.equal(await b.run("document.querySelector('[aria-label=\"Unmute microphone\"]').ariaPressed"), "false");
    await until(() => b.run("Boolean(document.querySelector('.call-stage > video')?.videoWidth)"), "remote video plays with both local inputs unavailable");

    await b.run("delete window.callTestInputErrors.video");
    await b.click("Retry camera");
    await until(() => b.run("Boolean(document.querySelector('.call-self video')?.videoWidth)"), "retry camera succeeds");
    assert.equal(await b.shows("Your camera may be in use"), false);
    assert.equal(await b.shows("Microphone access is blocked."), true);

    await b.run("window.callTestInputErrors.audio = 'SystemDenied'");
    await b.click("Retry microphone");
    await until(() => b.shows("Microphone access is blocked by your operating system."), "system privacy warning");
    await connected(b);
    await b.run("delete window.callTestInputErrors.audio");
    await b.click("Retry microphone");
    await audio(a);
    await until(async () => !await b.shows("Microphone access is blocked."), "microphone warning clears");

    await b.run("(" + (() => {
      window.callTestInputErrors.video = "NotFoundError";
      const camera = window.callTestInputTracks.find(track => track.kind === "video" && track.readyState === "live");
      camera.stop();
      camera.dispatchEvent(new Event("ended"));
    }).toString() + ")()");
    await until(() => b.shows("Your camera was disconnected."), "camera unplug warning");
    await b.click("Retry camera");
    await until(() => b.shows("No camera was found."), "camera missing warning after retry");
    await b.run("delete window.callTestInputErrors.video");
    await b.click("Retry camera");
    for (const browser of [a,b]) {
      await until(() => browser.run("Array.from(document.querySelectorAll('.call-stage video')).filter(x=>x.currentTime>0 && x.videoWidth>0).length===2"), "local and remote video");
    }
    for (const [width, height] of [[1440, 900], [1024, 620], [768, 580], [390, 640], [360, 400]]) {
      await a.call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
      await until(() => a.run("(" + (() => {
        const overlay = document.querySelector(".call-overlay");
        const dock = overlay.querySelector(".call-dock").getBoundingClientRect();
        const stage = overlay.querySelector(".call-stage").getBoundingClientRect();
        const self = overlay.querySelector(".call-self video");
        const remote = overlay.querySelector(".call-stage > video");
        return overlay.scrollWidth <= innerWidth && overlay.scrollHeight <= innerHeight &&
          dock.bottom <= innerHeight && dock.left >= 0 && dock.right <= innerWidth && stage.bottom <= dock.top &&
          getComputedStyle(self).transform === "matrix(-1, 0, 0, 1, 0, 0)" &&
          getComputedStyle(remote).transform === "none" && getComputedStyle(remote).objectFit === "contain";
      }).toString() + ")()"), "call stage and controls fit " + width + "×" + height);
    }
    await a.call("Emulation.clearDeviceMetricsOverride");
    await takeScreenshot(a, "direct-video-call.png", { width: 1440, height: 900, mobile: false });
    await action(a,"Turn camera off");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Turn camera on\"]'))"),"camera muted");
    await action(a,"Turn camera on");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Turn camera off\"]'))"),"camera restored");
    await a.run("window.callTestLocalTracks=document.querySelector('.call-self video').srcObject.getVideoTracks(); true");
    await end();
    await until(() => a.run("window.callTestLocalTracks.every(t=>t.readyState==='ended')"),"local camera tracks stopped");
    await choose(a);
    await until(() => b.run("window.callTestInputTracks.every(track => track.readyState === 'ended')"), "all captured Edge tracks stopped");
    console.log("Real LiveKit video, independent capture errors and retries, device removal, remote media, controls, and cleanup passed.");

    await waitLimit();
    await pickDM();
    // Keep the authenticated token request and make the SDK dial an unreachable loopback endpoint.
    await b.run("(" + (() => {
      const fetchOriginal = window.fetch.bind(window);
      window.fetch = async (input, options) => {
        const response = await fetchOriginal(input, options);
        if (typeof input !== "string" || !/\/calls\/[^/]+\/token$/.test(input) || !response.ok) return response;
        const value = await response.json();
        return Response.json({ ...value, url: "ws://127.0.0.1:1" });
      };
    }).toString() + ")()");
    await invite("voice");
    await b.click("Accept");
    await until(() => b.shows("Unable to connect to the call."), "genuine LiveKit connection failure");
    assert.equal(await b.run("document.querySelector('.call-caption [role=status]').textContent.startsWith('Connected')"), false);
    await until(async () => !await b.shows("Microphone access is blocked."), "microphone warning clears");
    await end();
    await choose(a);
  }

  if (thirdKey) {
    c = await browser(process.env.MVP_TEST_BRAVE ?? binary);
    await login(c, "employee-c", thirdKey, true, false);
    await openAdministration(a, until);
    await until(() => a.run("Boolean(document.querySelector('#workspace-administration button[aria-label=\"View Workspace Owner\"]'))"), "owner reads role definitions");
    await a.click("Back to workspace");
    await selectSection(c, "more");
    assert.equal(await c.run("Boolean(document.querySelector('button[aria-label=\"Workspace Administration\"]'))"),false);
    assert.equal(await c.run("fetch('/api/v1/roles?workspace_id=f0000000-0000-4000-8000-000000000001').then(response=>response.status)"),403);
    console.log("Owner administration and Intern denial passed.");
    const chooseDM = (browser, name) => browser.run("Array.from(document.querySelectorAll('.conversation-row')).find(row => row.textContent.includes(" + JSON.stringify(name) + "))?.click()");
    const hasDM = (browser, name) => browser.run("Array.from(document.querySelectorAll('.conversation-row')).filter(row => row.textContent.includes(" + JSON.stringify(name) + ")).length");
    const pickC = async () => {
      await until(() => a.run("Boolean(document.querySelector('[aria-label=\"New direct message\"]'))"), "authorized DM picker");
      await a.run("document.querySelector('[aria-label=\"New direct message\"]').click()");
      await until(() => a.run("Boolean(document.querySelector('dialog[open] input'))"), "DM finder opens");
      await a.run("const input = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Employee C'); input.dispatchEvent(new Event('input',{bubbles:true}))");
      await until(() => a.run("Array.from(document.querySelectorAll('dialog[open] button')).some(button=>button.textContent.includes('Employee C'))"), "display name search");
      await a.run("Array.from(document.querySelectorAll('dialog[open] button')).find(button=>button.textContent.includes('Employee C')).click()");
      await until(() => a.run("document.querySelector('.chat-title h1')?.textContent === 'Employee C' && !document.querySelector('dialog[open]')"), "new DM selected");
    };
    await pickC();
    await until(async () => await hasDM(c, "Employee A") === 1, "DM appears for the other employee");
    await chooseDM(c, "Employee A");
    await renderedConversation(c, "Employee A");
    const toC = "A to C after directory discovery";
    const toA = "C to A after directory discovery";
    await send(a, toC, true);
    await until(() => c.shows(toC), "new DM delivers to Employee C");
    await send(c, toA, true);
    await until(() => a.shows(toA), "new DM replies to Employee A");
    for (const [client, peer] of [[a, "Employee C"], [c, "Employee A"]]) {
      const previousDocument = await client.run("performance.timeOrigin");
      await client.go("/workspace");
      await until(async () => await client.run("performance.timeOrigin") !== previousDocument, "fresh DM document");
      await until(async () => await hasDM(client, peer) === 1, "new DM survives reload");
      await chooseDM(client, peer);
      await until(async () => await client.shows(toC) && await client.shows(toA), "both DM messages persist");
    }
    await pickC();
    assert.equal(await hasDM(a, "Employee C"), 1);
    assert.equal(await hasDM(c, "Employee A"), 1);

    await installScreenCapture(a, true);
    const screenGone = client => client.run("!document.querySelector('.screen-presentations video')");
    const connected = client => client.run("document.querySelector('.call-caption [role=status]')?.textContent.startsWith('Connected')");
    // The previous voice invitation counts toward A's limit even after the call ends.
    await until(() => {
      const result = spawnSync("psql.exe", ["-X", "--no-password", "--dbname", db.href, "-Atc",
        "SELECT NOT EXISTS (SELECT 1 FROM calls WHERE caller_id='f0000000-0000-4000-8000-000000000002' AND created_at > now() - interval '5 seconds')"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      assert.equal(result.status, 0, "check caller invitation interval");
      return result.stdout.trim() === "t";
    }, "caller invitation interval clears before the new DM");
    await a.run("document.querySelector('[aria-label=\"Start video call\"]').click()");
    await until(() => c.run("Array.from(document.querySelectorAll('button')).some(button=>button.textContent.trim()==='Accept')"), "video invitation in new DM");
    await a.run("document.querySelector('.call-camera-choice input:checked')?.click()");
    await c.click("Accept");
    await until(() => connected(a), "A is connected to the new DM call");
    await until(() => connected(c), "C is connected to the new DM call");
    await a.click("Share screen");
    await until(() => a.run("Boolean(document.querySelector('.screen-share-status'))"), "capture cancelled");
    assert.equal(await connected(a), true);
    await a.run("window.testCancelShare = false");
    await a.click("Share screen");
    await until(() => screenVisible(c), "synthetic screen video plays in direct call");
    await until(() => c.shows("Employee A is sharing their screen"), "direct presenter is named");
    await verifyPresentationLayout(c, a);
    assert.equal(await a.shows("You are sharing your screen"), true);
    assert.equal(await a.run("window.testScreenTracks.length"), 1);
    const signalingConnections = await a.run("window.workspaceTestMediaSockets.length");
    await a.run("window.workspaceTestMediaSockets.at(-1).close(4000, 'test reconnect')");
    await until(() => a.run("window.workspaceTestMediaSockets.length > " + signalingConnections), "LiveKit signaling reconnects");
    await until(() => connected(a), "presenter stays in the call after reconnect");
    await until(() => screenVisible(c), "screen plays after LiveKit reconnect");
    assert.equal(await a.run("window.testScreenTracks.length"), 1);
    await a.click("Back to messages");
    await a.click("Return to call");
    assert.equal(await screenVisible(c), true);
    await a.click("Stop sharing");
    await until(() => screenGone(c), "direct screen is unpublished");
    assert.equal(await connected(c), true);
    await a.run("document.querySelector('[aria-label=\"End call\"]').click()");
    await until(() => c.run("!document.querySelector('.call-overlay')"), "new DM call ends");
    assert.equal(await a.run("window.testScreenTracks.every(track=>track.readyState==='ended')"), true);
    console.log("Directory search, DM creation/reuse, persisted messages, and direct screen publication passed.");
    await until(() => a.run("Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === 'Create channel')"), "authorized create control");
    await a.click("Create channel");
    await until(() => a.run("Boolean(document.querySelector('dialog[open] input[name=name]'))"), "real channel creation dialog");
    await a.run("document.querySelector('dialog[open] input[name=name]').value = '#Engineering'; document.querySelector('dialog[open] textarea').value = 'Engineering coordination'; document.querySelector('dialog[open] form').requestSubmit()");
    await until(() => a.run("document.querySelector('.chat-title h1')?.textContent === 'engineering'"), "created engineering selected");
    await until(() => a.shows("Engineering coordination"), "saved channel description");
    await a.run("document.querySelector('[aria-label=\"Conversation members\"]').click()");
    for (const name of ["Employee B", "Employee C"]) {
      await until(() => a.run("Array.from(document.querySelectorAll('dialog[open] select option')).some(option=>option.textContent===" + JSON.stringify(name) + ")"), "eligible member " + name);
      await a.run("(" + (name => {
        const select = document.querySelector("dialog[open] select");
        select.value = Array.from(select.options).find(option => option.textContent === name).value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }).toString() + ")(" + JSON.stringify(name) + ")");
      await until(() => a.run("Array.from(document.querySelectorAll('dialog[open] button')).some(x=>x.textContent==='Add member'&&!x.disabled)"), "add employee enabled");
      await a.click("Add member");
      await until(() => a.run("Array.from(document.querySelectorAll('dialog[open] .conversation-members li')).some(x=>x.textContent.includes(" + JSON.stringify(name) + "))"), "member saved " + name);
    }
    await a.run("document.querySelector('dialog[open] [aria-label=\"Close dialog\"]').click()");
    const selectEngineering = async browser => {
      await until(() => browser.run("Array.from(document.querySelectorAll('.conversation-row > span:first-of-type')).some(x=>x.textContent==='engineering')"), "engineering is visible");
      await browser.click("engineering");
      await until(() => browser.run("document.querySelector('.chat-title h1')?.textContent === 'engineering' && Boolean(document.querySelector('.composer .tiptap'))"), "engineering composer");
    };
    await Promise.all([selectEngineering(b), selectEngineering(c)]);
    const body = "Engineering channel message from Employee A";
    await send(a, body, true);
    await Promise.all([until(() => b.shows(body), "B receives channel message"), until(() => c.shows(body), "C receives channel message")]);

    const readMeeting = browser => browser.run("(" + (async () => {
      const list = await fetch("/api/v1/conversations?workspace_id=f0000000-0000-4000-8000-000000000001").then(r => r.json());
      const channel = list.conversations.find(item => item.name === "engineering");
      return fetch("/api/v1/conversations/" + channel.id + "/meetings/active").then(r => r.json());
    }).toString() + ")()");
    const flags = [b.meetingSignals(), c.meetingSignals()];
    const toggleCamera = browser => browser.run("document.querySelector('.meeting-actions input').click()");
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Start video meeting\"]:not(:disabled)'))"), "start video meeting");
    await toggleCamera(a);
    await a.run("document.querySelector('[aria-label=\"Start video meeting\"]').click()");
    await Promise.all([b,c].map((browser, index) => until(() => browser.meetingSignals() > flags[index], "authorized meeting WebSocket frame")));
    const previousPage = await c.run("performance.timeOrigin");
    await c.go("/workspace");
    await until(async () => await c.run("performance.timeOrigin") !== previousPage, "fresh meeting recipient page");
    await selectEngineering(c);
    await until(() => c.shows("Meeting in progress"), "meeting snapshot recovered after page reload");

    for (const browser of [b,c]) {
      await until(() => browser.shows("Meeting in progress"), "channel meeting notification");
      await toggleCamera(browser);
      await browser.click("Join meeting");
    }
    const ids = [
      "f0000000-0000-4000-8000-000000000002",
      "f0000000-0000-4000-8000-000000000003",
      "f0000000-0000-4000-8000-000000000006",
    ];
    const seen = browser => browser.run("Array.from(document.querySelectorAll('.meeting-tile'), tile=>tile.dataset.participantId).sort()");
    for (const browser of [a,b,c]) {
      await until(async () => JSON.stringify(await seen(browser)) === JSON.stringify(ids), "three distinct LiveKit identities");
      await until(() => browser.run("document.querySelector('.meeting-grid').dataset.count === '3' && ['Employee A', 'Employee B', 'Employee C'].every(name => [...document.querySelectorAll('.meeting-tile figcaption')].some(caption => caption.textContent.includes(name)))"), "three participant names and gallery count");
      await until(() => browser.run("Array.from(document.querySelectorAll('.meeting-tile video')).filter(v=>v.videoWidth>0 && v.currentTime>0).length===3"), "three camera tracks render");
      await until(() => browser.run("Array.from(document.querySelectorAll('.meeting-overlay audio')).some(x=>x.currentTime>0 && x.srcObject?.getAudioTracks().some(t=>t.readyState==='live'))"), "remote meeting audio");
    }
    assert.equal(await b.run("Boolean(document.querySelector('.meeting-overlay [aria-label=\"End meeting\"]'))"), false);
    await until(() => b.run("document.querySelector('.meeting-tile .meeting-host')?.closest('figure').dataset.participantId === " + JSON.stringify(ids[0])), "organizer marked on their tile");
    assert.equal(await b.run("[...document.querySelectorAll('.meeting-tile video')].every(video => getComputedStyle(video).objectFit === 'contain')"), true);
    await takeScreenshot(b, "channel-video-meeting.png", { width: 1440, height: 900, mobile: false });
    await verifyMediaSectionContinuity(b, "meeting");
    await b.run("window.testMeetingCameras = [...document.querySelectorAll('.meeting-tile video')]; true");
    await a.click("Share screen");
    await Promise.all([b,c].map(client => until(() => screenVisible(client), "group screen video plays")));
    await verifyMediaSectionContinuity(a, "meeting");
    await verifyMediaSectionContinuity(b, "meeting");
    await until(() => b.run("(" + (() => {
      const body = document.querySelector(".meeting-body");
      const screen = body.querySelector(".screen-presentations").getBoundingClientRect();
      const gallery = body.querySelector(".meeting-participants").getBoundingClientRect();
      return body.dataset.presenting === "true" && screen.width * screen.height > gallery.width * gallery.height &&
        (screen.bottom <= gallery.top || screen.right <= gallery.left) &&
        getComputedStyle(body.querySelector(".screen-presentations video")).objectFit === "contain" &&
        window.testMeetingCameras.every(video => video.isConnected);
    }).toString() + ")()"), "presentation takes the primary stage without replacing cameras");
    await Promise.all([b,c].map(client => until(() => client.shows("Employee A is sharing their screen"), "group presenter is named")));
    await b.call("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await verifyPresentationLayout(b, a);
    assert.equal(await isExpanded(c), false);
    assert.equal(await b.shows("End meeting"), false);
    assert.equal(await a.shows("End meeting"), true);
    assert.equal(await b.shows("Stop sharing"), false);
    assert.equal(await a.shows("Stop sharing"), true);
    await togglePresentation(b);
    await until(() => isExpanded(b), "Expand button opens the presentation");
    await takeScreenshot(b, "channel-screen-expanded.png", { width: 1440, height: 900, mobile: false },
      () => waitForPresentationFrame(b, "expanded screenshot has a fresh synthetic frame"));
    await togglePresentation(b);
    await until(async () => !await isExpanded(b), "Collapse button restores the rail");
    await b.call("Emulation.clearDeviceMetricsOverride");
    await takeScreenshot(b, "channel-screen-presentation.png", { width: 1440, height: 900, mobile: false },
      () => waitForPresentationFrame(b, "normal screenshot has a fresh synthetic frame"));
    await b.call("Emulation.setDeviceMetricsOverride", { width: 360, height: 400, deviceScaleFactor: 1, mobile: false });
    await until(() => b.run("(" + (() => {
      const overlay = document.querySelector(".meeting-overlay");
      const body = overlay.querySelector(".meeting-body").getBoundingClientRect();
      const dock = overlay.querySelector(".call-dock").getBoundingClientRect();
      return innerWidth === 360 && overlay.scrollWidth <= innerWidth && body.bottom <= dock.top &&
        dock.bottom <= innerHeight && dock.left >= 0 && dock.right <= innerWidth;
    }).toString() + ")()"), "presentation and meeting controls fit a short mobile viewport");
    await verifyPresentationLayout(b, c);
    await togglePresentation(b);
    await until(() => isExpanded(b), "presentation is expanded when browser capture ends");
    await b.call("Emulation.clearDeviceMetricsOverride");
    await a.run("const track=window.testScreenTracks.at(-1); track.stop(); track.dispatchEvent(new Event('ended'))");
    await Promise.all([a,b,c].map(client => until(() => screenGone(client), "native-ended screen disappears")));
    await until(() => b.run("document.querySelector('.meeting-body').dataset.presenting === 'false' && window.testMeetingCameras.every(video => video.isConnected)"), "gallery returns with existing camera elements");
    await a.click("Share screen");
    await Promise.all([b,c].map(client => until(() => screenVisible(client), "group screen restarts")));
    assert.equal(await isExpanded(b), false, "a new share starts in the normal layout");
    const firstMeeting = (await readMeeting(a)).meeting.id;
    const control = (browser, label) => browser.run("document.querySelector('.meeting-overlay [aria-label=\"" + label + "\"]:not(:disabled)')?.click()");
    await control(b, "Mute microphone");
    await until(() => b.run("Boolean(document.querySelector('.meeting-overlay [aria-label=\"Unmute microphone\"]'))"), "B mutes microphone");
    await control(c, "Turn camera off");
    await until(() => a.run("Boolean(document.querySelector('.meeting-tile[data-participant-id=\""+ids[2]+"\"] .call-avatar'))"), "C camera off falls back to avatar");
    await a.click("Back to messages");
    await choose(a);
    await a.click("Return to meeting");
    await until(async () => (await seen(a)).length === 3, "meeting remains active after navigating");
    const dataTrackIsOpen = () => b.run("window.workspaceTestPublisherChannels.some(channel => channel.label === '_data_track' && channel.readyState === 'open')");
    await until(dataTrackIsOpen, "publisher data-track channel is open");
    const closeErrors = b.publisherCloseErrors();
    await b.run("window.workspaceTestPublisherChannels.find(channel => channel.label === '_data_track' && channel.readyState === 'open').close()");
    await until(() => b.publisherCloseErrors() === closeErrors + 1, "an active publisher channel failure reaches the logger");
    assert.equal(await connected(b), true, "the media room survives the isolated channel failure");
    await until(() => screenVisible(b), "screen playback survives the isolated channel failure");

    const abortsBeforeExit = [a,b,c].map(browser => browser.intentionalAbortErrors());
    const closesBeforeExit = [a,b,c].map(browser => browser.publisherCloseErrors());
    await b.click("Leave meeting");
    await until(async () => (await seen(a)).length === 2 && (await seen(c)).length === 2, "leaving one employee leaves two active");
    await until(() => b.run("window.workspaceTestMediaSockets.every(ws => ws.readyState === WebSocket.CLOSED)"), "participant media socket closes");
    await b.click("Join meeting");
    await until(() => b.shows("Leave meeting"), "rapid join exposes the exit control");
    await b.click("Leave meeting");
    await until(() => b.run("!document.querySelector('.meeting-overlay')"), "rapid leave removes the pending room");
    await b.click("Join meeting");
    await until(async () => (await seen(a)).length === 3 && (await seen(b)).length === 3, "participant rejoins the same meeting");
    await until(dataTrackIsOpen, "rejoin restores the publisher data-track channel");
    assert.equal(await b.run("window.workspaceTestMediaSockets.filter(ws => ws.readyState === WebSocket.OPEN).length"), 1);
    await until(() => screenVisible(b), "rejoined participant sees the existing presentation");
    await a.run("window.previousMeetingSocket = window.workspaceTestMediaSockets.at(-1).url; true");
    await a.click("End meeting");
    for (const browser of [a,b,c]) await until(() => browser.run("!document.querySelector('.meeting-overlay')"), "host ends the room");
    assert.equal((await readMeeting(a)).meeting, null);
    assert.equal(await a.run("window.testScreenTracks.every(track=>track.readyState==='ended')"), true);
    assert.equal(await c.run("fetch('/api/v1/meetings/" + firstMeeting + "/token', {method:'POST'}).then(r=>r.status)"), 409);
    // Reuse the original SDK signaling address in the fixture browser only. Keep its token out of output.
    await until(() => a.shows("Meeting ended."), "SFU room deletion acknowledged");
    const endedAdmission = await retiredMeetingAdmission(a, "previousMeetingSocket");
    for (const host of [b,c]) {
      await Promise.all([a,b,c].map(selectEngineering));
      await until(() => host.run("Boolean(document.querySelector('[aria-label=\"Start voice meeting\"]:not(:disabled)'))"), "member can organize a meeting");
      await host.run("document.querySelector('[aria-label=\"Start voice meeting\"]').click()");
      const guests = [a,b,c].filter(browser => browser !== host);
      for (const guest of guests) {
        await until(() => guest.shows("Meeting in progress"), "meeting is visible to guest");
        await guest.click("Join meeting");
      }
      await until(async () => (await seen(host)).length === 3, "all employees in the member-organized room");
      await until(() => host.shows("End meeting"), "only the organizer can end the meeting");
      for (const guest of guests) {
        assert.equal(await guest.shows("End meeting"), false);
        assert.equal(await guest.shows("Leave meeting"), true);
      }
      const active = (await readMeeting(host)).meeting;
      assert.equal(await a.run("fetch('/api/v1/meetings/" + active.id + "/end', {method:'POST'}).then(r=>r.status)"), 403);
      assert.equal((await readMeeting(host)).meeting.id, active.id);
      await host.click("End meeting");
      for (const browser of [a,b,c]) await until(() => browser.run("!document.querySelector('.meeting-overlay')"), "only the host ends the member-organized room");
    }
    assert.deepEqual([a,b,c].map(browser => browser.intentionalAbortErrors()), abortsBeforeExit);
    assert.deepEqual([a,b,c].map(browser => browser.publisherCloseErrors()), closesBeforeExit);
    await selectEngineering(a);
    await until(() => a.run("Boolean(document.querySelector('[aria-label=\"Start voice meeting\"]:not(:disabled)'))"), "new meeting available");
    await a.run("document.querySelector('[aria-label=\"Start voice meeting\"]').click()");
    await until(() => a.shows("Voice meeting"), "separate voice meeting");
    const secondMeeting = (await readMeeting(a)).meeting.id;
    assert.notEqual(firstMeeting, secondMeeting);
    await until(() => b.shows("Meeting in progress"), "second meeting appears for B");
    await b.click("Join meeting");
    await until(async () => (await seen(b)).length === 2, "B admitted before revocation");
    await b.run("window.revokedMeetingSocket = window.workspaceTestMediaSockets.at(-1).url; true");
    const policyStatus = await a.run("(" + (async () => {
      const query = "?workspace_id=f0000000-0000-4000-8000-000000000001";
      const conversations = await fetch("/api/v1/conversations" + query).then(r=>r.json());
      const channel = conversations.conversations.find(item=>item.name==="engineering");
      const roles = await fetch("/api/v1/roles"+query).then(r=>r.json());
      const route = "/api/v1/channels/"+channel.id+"/permissions"+query;
      const policy = await fetch(route).then(r=>r.json());
      policy.required_roles = roles.filter(role=>role.name==="Workspace Owner" || role.name==="Intern").map(role=>role.id);
      return fetch(route,{method:"PUT",headers:{"Content-Type":"application/json"},body:JSON.stringify(policy)}).then(r=>r.status);
    }).toString()+")()");
    assert.equal(policyStatus,204);
    assert.equal(await b.run("fetch('/api/v1/meetings/"+secondMeeting+"/token',{method:'POST'}).then(r=>r.status)"),404);
    await until(() => b.run("!Array.from(document.querySelectorAll('.conversation-row')).some(row=>row.textContent.includes('engineering'))"), "revoked B loses channel navigation");
    for (const client of [a,b]) await until(() => client.run("!document.querySelector('.meeting-overlay')"), "policy retires the shared room");
    await selectSection(b, "home");
    assert.equal(await b.run("Array.from(document.querySelectorAll('.section-home .section-conversation-list button')).some(button=>button.textContent.includes('engineering'))"), false, "Home excludes revoked channels");
    await selectSection(b, "chat");
    await until(() => {
      assert.match(secondMeeting, /^[0-9a-f-]{36}$/);
      const sql = "SELECT room_closed_at IS NOT NULL FROM channel_meetings WHERE id='" + secondMeeting + "'";
      const result = spawnSync("psql.exe", ["--no-password", "--dbname", db.href, "--set", "ON_ERROR_STOP=1", "-Atc", sql], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      return result.status === 0 && result.stdout.trim() === "t";
    }, "revoked meeting closed by the SFU");
    const revokedAdmission = await retiredMeetingAdmission(b, "revokedMeetingSocket");
    console.log("Group video, screen sharing, stop/restart, leave, and Go membership revocation passed.");
    console.log("LiveKit previously issued credential outcomes after confirmed closure", { endedAdmission, revokedAdmission });
    assert.deepEqual({ endedAdmission, revokedAdmission }, { endedAdmission: "denied", revokedAdmission: "denied" });

  }

  membership("now()");
  try {
    const status = await b.run("Promise.all([fetch('/api/v1/conversations/" + channel + "/messages').then(r=>r.status)," +
      "fetch('/api/v1/conversations/" + channel + "/messages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_id:crypto.randomUUID(),body:'denied'})}).then(r=>r.status)])");
    assert.deepEqual(status,[404,404]);
  } finally { membership("NULL"); }
  await b.run("document.querySelector('.employee-rail-button')?.click()");
  await b.click("Sign out of SkillConnect");
  await until(() => b.shows("individually provisioned access key"), "sign-out");
  assert.equal(await b.run("fetch('/api/v1/conversations/" + channel + "/messages').then(r=>r.status)"),401);
  assert.equal(await b.run("new Promise(resolve=>{const ws=new WebSocket(location.origin.replace('http:', 'ws:') + '/api/v1/ws'); ws.onopen=()=>{ws.close();resolve(false)}; ws.onerror=()=>resolve(true);})"),true);
  await b.go("/workspace");
  await until(() => b.shows("Sign in to SkillConnect"), "workspace remains gated after sign-out");
  assert.equal(await b.run("document.querySelectorAll('.conversation-row').length"), 0);
  await b.go("/");
  await until(() => b.shows("Demo preview"), "root preview label");
  console.log("Two isolated Chromium sessions passed bidirectional live delivery, persisted history, nonmember read/write denial, and post-logout REST and socket denial.");
}

try {
  await runScenarios();
} finally {
  a?.close();
  b?.close();
  c?.close();
  secondSession?.close();
  for (const child of children) {
    if (child.pid) spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  }
}
