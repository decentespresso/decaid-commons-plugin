const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const pluginPath = path.join(__dirname, "..", "commons.reaplugin", "plugin.js");
const manifestPath = path.join(__dirname, "..", "commons.reaplugin", "manifest.json");

function loadPlugin(host) {
  const src = fs.readFileSync(pluginPath, "utf8");
  // timers that never fire on their own: the tests call __check directly
  const sandbox = { console, setTimeout: () => 1, clearTimeout: () => {} };
  vm.createContext(sandbox);
  vm.runInContext(src + "\nthis.createPlugin = createPlugin;", sandbox);
  return sandbox.createPlugin(host);
}

// a fake Decaid: the to-do list on the website, installed skins, and what the plugin did
function fakeHost({ todos = [], installed = [], confirm, installStatus = 200, proxyError } = {}) {
  const calls = { reports: [], installs: [], notices: [], dismissed: [], logs: [] };
  const host = {
    log: (m) => calls.logs.push(m),
    notify: (n) => { calls.notices.push(n); return "req"; },
    dismissNotification: (id) => calls.dismissed.push(id),
    async decentProxy(p, opts) {
      if (proxyError) { const e = new Error(proxyError); e.code = proxyError; throw e; }
      assert.equal(p, "support/api/commons_todos");
      assert.equal(opts.method, "GET");
      if (opts.query.action) { calls.reports.push([opts.query.action, opts.query.id]); return { status: 200, body: '{"ok":true}' }; }
      assert.equal(opts.query.app, "decaid");
      return { status: 200, headers: {}, body: JSON.stringify({ ok: true, count: todos.length, todos }) };
    },
    async localApi(p, opts) {
      if (p === "/api/v1/webui/skins") return { status: 200, body: JSON.stringify(installed.map((id) => ({ id }))) };
      assert.equal(p, "/api/v1/webui/skins/install/github-release");
      assert.equal(opts.method, "POST");
      calls.installs.push(opts.body.repo);
      return { status: installStatus, body: JSON.stringify(installStatus === 200 ? { success: true } : { error: "nope" }) };
    },
  };
  if (confirm) host.confirm = confirm;
  return { host, calls };
}

function todo(id, slug, opts = {}) {
  return Object.assign({ id, slug, title: slug, state: "pending", confirmed: false, installable: true,
    install: { app: "decaid", type: "skin", folder: slug, repo: `someone/${slug}` } }, opts);
}

test("manifest: id, permissions, version matches the code", () => {
  const m = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(m.id, "commons.reaplugin");
  for (const p of ["proxy.decent_api", "manage.extensions", "notifications"]) assert.ok(m.permissions.includes(p), p);
  assert.ok(!m.permissions.includes("proxy.decent_api.write"), "no write permission: done goes as GET");
  assert.ok(fs.readFileSync(pluginPath, "utf8").includes(`VERSION = "${m.version}"`));
});

test("a confirmed skin is installed and reported done", async () => {
  const { host, calls } = fakeHost({ todos: [todo(7, "flimsydecent", { confirmed: true })] });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, ["someone/flimsydecent"]);
  assert.deepEqual(calls.reports, [["done", "7"]]);
  assert.ok(calls.notices.some((n) => n.id === "installed"));
  assert.ok(calls.dismissed.includes("waiting"));
});

test("an unconfirmed skin is not installed: a notification opens the to-do list", async () => {
  const { host, calls } = fakeHost({ todos: [todo(7, "flimsydecent")] });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, []);
  assert.deepEqual(calls.reports, []);
  const n = calls.notices.find((x) => x.id === "waiting");
  assert.ok(n, "waiting notice");
  assert.equal(n.action.type, "openExternalUrl");
  assert.equal(n.action.url, "https://decentespresso.com/commons/todo");
  assert.ok(n.message.length <= 600);
});

test("with host.confirm: yes installs, not now leaves it on the list", async () => {
  let { host, calls } = fakeHost({ todos: [todo(1, "a")], confirm: async () => true });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, ["someone/a"]);
  ({ host, calls } = fakeHost({ todos: [todo(1, "a")], confirm: async () => false }));
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, []);
  assert.deepEqual(calls.reports, []);
  assert.ok(!calls.notices.some((n) => n.id === "waiting"));
});

test("a skin already installed is just reported done", async () => {
  const { host, calls } = fakeHost({ todos: [todo(3, "flimsydecent")], installed: ["FlimsyDecent"] });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, []);
  assert.deepEqual(calls.reports, [["done", "3"]]);
});

test("a failed install is not reported done", async () => {
  const { host, calls } = fakeHost({ todos: [todo(4, "x", { confirmed: true })], installStatus: 500 });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, ["someone/x"]);
  assert.deepEqual(calls.reports, []);
});

test("other apps' to-dos and non-skins are left alone", async () => {
  const { host, calls } = fakeHost({ todos: [
    todo(5, "dye", { confirmed: true, install: { app: "de1app", type: "extension", folder: "DYE", repo: "d/dye" } }),
    todo(6, "nope", { confirmed: true, installable: false, install: null }),
  ] });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, []);
  assert.deepEqual(calls.reports, []);
});

test("not signed in: does nothing and waits", async () => {
  const { host, calls } = fakeHost({ proxyError: "account_authentication_required" });
  await loadPlugin(host).__check();
  assert.deepEqual(calls.installs, []);
  assert.deepEqual(calls.notices, []);
});
