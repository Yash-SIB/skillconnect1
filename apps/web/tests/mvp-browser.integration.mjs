
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const origin = "http://127.0.0.1:8080";
const channel = "f0000000-0000-4000-8000-000000000004";
const employeeB = "f0000000-0000-4000-8000-000000000003";
const keys = [process.env.MVP_TEST_EMPLOYEE_A_KEY, process.env.MVP_TEST_EMPLOYEE_B_KEY];
const binary = process.env.MVP_TEST_CHROME;
const db = new URL(process.env.TEST_DATABASE_URL ?? "invalid:");
assert.ok(binary && keys.every((key) => /^[A-Za-z0-9_-]{43}$/.test(key)));
assert.equal(db.hostname, "127.0.0.1");
assert.equal(db.pathname, "/skillconnect_mvp");

const children = [];
async function until(check, label) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await delay(150);
  }
  throw new Error("Timed out waiting for " + label);
}

async function browser() {
  const profile = await mkdtemp(join(tmpdir(), "skillconnect-browser-"));
  const child = spawn(binary, ["--headless=new", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-gpu", "--remote-debugging-port=0",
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
  socket.onmessage = ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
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
    if (result.exceptionDetails) throw Error("Browser operation failed: " + result.exceptionDetails.text);
    return result.result.value;
  }
  const go = (path) => call("Page.navigate", { url: origin + path });
  const shows = (text) => run("document.body?.innerText.includes(" + JSON.stringify(text) + ")");
  const click = (text) => run("Array.from(document.querySelectorAll('button')).find(b => b.textContent.trim().includes(" +
    JSON.stringify(text) + "))?.click(); true");
  return { run, go, shows, click, close: () => socket.close() };
}

async function choose(browser) {
  await until(() => browser.run("Array.from(document.querySelectorAll('button')).some(b => b.textContent.trim().includes('general'))"), "channel navigation");
  await browser.click("general");
  await until(() => browser.run("Boolean(document.querySelector('textarea'))"), "message composer");
}
async function login(browser, account, key) {
  await browser.go("/login");
  await until(() => browser.run("Boolean(document.querySelector('input[name=account]'))"), "login form");
  // Wait for React to hydrate before submitting the actual form.
  await until(() => browser.run("Boolean(document.querySelector('form') && Object.keys(document.querySelector('form')).some(k => k.startsWith('__reactProps')))"), "login hydration");
  await browser.run("(() => { document.querySelector('input[name=account]').value=" + JSON.stringify(account) +
    ";document.querySelector('input[name=key]').value=" + JSON.stringify(key) + ";document.querySelector('form').requestSubmit(); return true; })()");
  await until(() => browser.shows("Realtime connected"), account + " authenticated socket");
  await choose(browser);
}
async function send(browser, body) {
  await browser.run("(() => { const field = document.querySelector('textarea'); const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; setter.call(field," +
    JSON.stringify(body) + "); field.dispatchEvent(new Event('input',{bubbles:true})); return true; })()");
  await until(() => browser.run("Array.from(document.querySelectorAll('button')).some(b=>b.getAttribute('aria-label')==='Send message' && !b.disabled)"), "send enabled");
  await browser.run("document.querySelector('button[aria-label=\"Send message\"]').click(); true");
}
function membership(value) {
  const command = "UPDATE conversation_members SET left_at=" + value + " WHERE user_id='" + employeeB + "' AND conversation_id='" + channel + "'";
  const run = spawnSync("psql.exe", ["--no-password", "--dbname", db.href, "--set", "ON_ERROR_STOP=1", "--command", command], { stdio: "ignore" });
  assert.equal(run.status, 0, "fixture membership change");
}

let a, b;
try {
  const forged = await fetch(origin + "/api/v1/conversations/" + channel + "/messages", {
    headers: { Authorization: "Bearer caller-selected-identity" },
  });
  assert.equal(forged.status, 401);
  const crossOrigin = await fetch(origin + "/api/mvp/login", {
    method: "POST", headers: { Origin: "https://different-origin.example", "Content-Type": "application/json" }, body: "{}",
  });
  assert.equal(crossOrigin.status, 403);
  [a,b] = await Promise.all([browser(),browser()]);
  await Promise.all([login(a, "employee-a", keys[0]), login(b, "employee-b", keys[1])]);
  const messageA = "Hello from Employee A";
  const messageB = "Hello from Employee B";
  assert.equal(await b.shows(messageA), false, "use a fresh fixture database");
  assert.equal(await a.shows(messageB), false, "use a fresh fixture database");
  await send(a,messageA);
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
  membership("now()");
  try {
    const status = await b.run("Promise.all([fetch('/api/v1/conversations/" + channel + "/messages').then(r=>r.status)," +
      "fetch('/api/v1/conversations/" + channel + "/messages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_id:crypto.randomUUID(),body:'denied'})}).then(r=>r.status)])");
    assert.deepEqual(status,[404,404]);
  } finally { membership("NULL"); }
  await b.click("Sign out");
  await until(() => b.shows("individually provisioned access key"), "sign-out");
  assert.equal(await b.run("fetch('/api/v1/conversations/" + channel + "/messages').then(r=>r.status)"),401);
  assert.equal(await b.run("new Promise(resolve=>{const ws=new WebSocket('ws://127.0.0.1:8080/api/v1/ws'); ws.onopen=()=>{ws.close();resolve(false)}; ws.onerror=()=>resolve(true);})"),true);
  console.log("Two isolated Chromium sessions passed bidirectional live delivery, persisted history, nonmember read/write denial, and post-logout REST and socket denial.");
} finally {
  a?.close();
  b?.close();
  for (const child of children) {
    if (child.pid) spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore" });
  }
}

