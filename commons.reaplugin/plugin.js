/* commons.reaplugin: Decent Commons for Decaid
 *
 * When Decaid starts, this asks decentespresso.com for the member's Decent Commons
 * to-do list (GET support/api/commons_todos?app=decaid, through Decaid's account
 * proxy, so it never sees the member's password) and installs the Decaid skins on it.
 *
 * It asks first. Decaid has no Yes/No dialog for plugins yet, so:
 *   - if the host offers host.confirm(), it asks there (a future Decaid feature);
 *   - otherwise it shows a Decaid notification whose button opens the to-do list on
 *     decentespresso.com, where the member presses "Yes, install it in Decaid". When
 *     they come back to Decaid it looks again, and installs what they said yes to.
 * A skin is installed from the newest GitHub release of its repo (Decaid's own
 * POST /api/v1/webui/skins/install/github-release), so Decaid keeps it updated after.
 * Then it tells the website it's done (action=done; a GET, as Decaid's proxy only
 * lets plugins POST to shot_upload).
 *
 * Contract: createPlugin(host) returns {id, version, onLoad, onUnload, onEvent}.
 */

function createPlugin(host) {
  "use strict";

  const NS = "commons.reaplugin";
  const VERSION = "0.1.0";
  const TODOS = "support/api/commons_todos";
  const TODO_PAGE = "https://decentespresso.com/commons/todo";
  const FIRST_LOOK_MS = 4000;          // after load: never block onLoad
  const RECHECK_MS = 60 * 1000;        // while a skin waits for a yes
  const RECHECK_FOR_MS = 30 * 60 * 1000;

  let timer = null;
  let busy = false;
  let again = false;
  let waitingSince = 0;
  let stopped = false;
  let gaveUp = "";                     // why it stopped asking the website (consent denied)

  function log(msg) { try { host.log(`[commons] ${msg}`); } catch (e) {} }

  function schedule(ms) {
    if (stopped) return;
    if (timer !== null) { try { clearTimeout(timer); } catch (e) {} }
    timer = setTimeout(() => { timer = null; check(); }, ms);
  }

  function parse(body) {
    if (body && typeof body === "object") return body;
    try { return JSON.parse(body); } catch (e) { return null; }
  }

  // the member's pending to-dos that are Decaid skins
  async function decaidSkins() {
    const r = await host.decentProxy(TODOS, { method: "GET", query: { app: "decaid" } });
    if (!r || r.status !== 200) throw new Error(`to-do list: HTTP ${r && r.status}`);
    const d = parse(r.body);
    if (!d || !d.ok || !Array.isArray(d.todos)) throw new Error("to-do list: unexpected answer");
    return d.todos.filter((t) => t && t.state === "pending" && t.installable && t.install &&
      t.install.app === "decaid" && t.install.type === "skin" && t.install.repo);
  }

  // tell the website: done (installed) or dismiss; GET with a query (see the top)
  async function report(t, action) {
    try {
      const r = await host.decentProxy(TODOS, { method: "GET", query: { action, id: String(t.id), app: "decaid", device: "Decaid" } });
      if (!r || r.status !== 200) log(`${action} ${t.slug}: HTTP ${r && r.status}`);
    } catch (e) { log(`${action} ${t.slug}: ${e && e.message}`); }
  }

  // skin ids already installed in Decaid
  async function installedSkins() {
    const ids = new Set();
    try {
      const r = await host.localApi("/api/v1/webui/skins");
      const d = parse(r && r.body);
      const list = Array.isArray(d) ? d : (d && (d.skins || d.data)) || [];
      for (const s of list) if (s && s.id) ids.add(String(s.id).toLowerCase());
    } catch (e) { log(`listing skins: ${e && e.message}`); }
    return ids;
  }

  async function install(t) {
    const r = await host.localApi("/api/v1/webui/skins/install/github-release", {
      method: "POST",
      body: { repo: t.install.repo },
    });
    const d = parse(r && r.body);
    if (r && r.status >= 200 && r.status < 300 && (!d || d.success !== false)) return true;
    log(`installing ${t.slug} from ${t.install.repo} failed: HTTP ${r && r.status} ${r && r.body}`);
    return false;
  }

  // a Yes/No in Decaid itself, when the host has one: true, false, or null (can't ask here)
  async function ask(t) {
    if (typeof host.confirm !== "function") return null;
    try {
      const yes = await host.confirm({
        id: `install-${t.id}`,
        title: "Decent Commons",
        message: `Install the skin "${t.title}" from your Decent Commons to-do list?`,
        confirmLabel: "Install",
        cancelLabel: "Not now",
      });
      return yes === true;
    } catch (e) { log(`confirm: ${e && e.message}`); return null; }
  }

  function notifyWaiting(waiting) {
    const names = waiting.map((t) => `"${t.title}"`);
    const what = names.length === 1 ? `The skin ${names[0]} is` : `${names.length} skins (${names.join(", ")}) are`;
    try {
      host.notify({
        id: "waiting",
        message: `${what} waiting on your Decent Commons to-do list. Tap Confirm and say yes on decentespresso.com; Decaid installs it when you come back.`,
        action: { id: "confirm", label: "Confirm", type: "openExternalUrl", url: TODO_PAGE },
      });
    } catch (e) { log(`notify: ${e && e.message}`); }
  }

  function notifyInstalled(names) {
    if (!names.length) return;
    try {
      host.notify({
        id: "installed",
        message: `Installed from your Decent Commons to-do list: ${names.join(", ")}. Choose it in Decaid's skins.`,
      });
    } catch (e) { log(`notify: ${e && e.message}`); }
  }

  function dismiss(id) { try { host.dismissNotification(id); } catch (e) {} }

  async function check() {
    if (stopped || gaveUp) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      let todos;
      try {
        todos = await decaidSkins();
      } catch (e) {
        const code = e && e.code;
        if (code === "account_authentication_required") { log("not signed in to a Decent account: waiting for one"); return; }
        if (code === "account_consent_denied") { gaveUp = "consent"; log("the Decent account proxy was not allowed for this plugin"); return; }
        log(`${e && e.message}: trying again in a minute`);
        schedule(RECHECK_MS);
        return;
      }
      if (!todos.length) { dismiss("waiting"); waitingSince = 0; return; }

      const have = await installedSkins();
      const waiting = [];
      const done = [];
      for (const t of todos) {
        const id = String(t.install.folder || "").toLowerCase();
        if (id && have.has(id)) { await report(t, "done"); continue; }   // already here
        let yes = t.confirmed === true;
        if (!yes) {
          const a = await ask(t);
          if (a === true) yes = true;
          else if (a === false) continue;                                // "Not now": ask next start
        }
        if (!yes) { waiting.push(t); continue; }
        if (await install(t)) { await report(t, "done"); done.push(t.title); }
      }
      notifyInstalled(done);
      if (waiting.length) {
        notifyWaiting(waiting);
        if (!waitingSince) waitingSince = Date.now();
        if (Date.now() - waitingSince < RECHECK_FOR_MS) schedule(RECHECK_MS);
      } else {
        dismiss("waiting");
        waitingSince = 0;
      }
    } finally {
      busy = false;
      if (again) { again = false; schedule(500); }
    }
  }

  function stop() {
    stopped = true;
    if (timer !== null) { try { clearTimeout(timer); } catch (e) {} timer = null; }
  }

  return {
    id: NS,
    version: VERSION,

    onLoad() {
      log(`loaded ${VERSION}`);
      dismiss("installed");             // last start's news
      schedule(FIRST_LOOK_MS);
    },

    onUnload() { stop(); },

    onEvent(event) {
      const name = event && event.name;
      const p = (event && event.payload) || {};
      if (name === "decentAccountChanged") { gaveUp = ""; schedule(2000); }
      else if (name === "notificationAction" && p.id === "waiting" && p.phase === "returned") schedule(1000);
      else if (name === "shutdown") stop();
    },

    // for tests
    __check: check,
  };
}
