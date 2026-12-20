import { supabaseUrl, supabaseKey } from "./config.js";

const DEPTS = ["Household & Paper", "Health & Beauty", "Baby", "Pantry & Snacks", "Produce", "Meat & Poultry", "Dairy & Eggs", "Frozen", "Other"];
const IMG = id => "https://bjs.scene7.com/is/image/bjs/" + encodeURIComponent(id) + "?wid=320&hei=320&fmt=jpg";
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const money = n => "$" + Number(n).toFixed(2);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const offValue = s => { const m = /\$(\d+(?:\.\d+)?)/.exec(String(s || "")); return m ? Number(m[1]) : 0; };
const store = { get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };

/* ---- family code: a long private key in the link decides which list this is ---- */
const KEY_RE = /^[A-Za-z0-9_-]{20,64}$/;
let key = new URLSearchParams(location.hash.slice(1)).get("k") || new URLSearchParams(location.search).get("k") || store.get("bjs.key") || "";
if (!KEY_RE.test(key)) key = "";
if (key) store.set("bjs.key", key);

$("gateForm").addEventListener("submit", e => {
  e.preventDefault();
  const v = $("gateKey").value.trim();
  if (!KEY_RE.test(v)) { $("gateMsg").textContent = "That code does not look right. It is a long string of letters and numbers."; return; }
  location.hash = "k=" + encodeURIComponent(v); location.reload();
});

let catalog = new Map(), trip = new Map(), meta = {}, live = { c: false, t: false };
const ui = { q: "", dept: "All", view: "catalog", hide: store.get("bjs.hide") === "1" };
const db = !!(supabaseUrl && supabaseKey);

/* ---- sync engine: the server copy, plus changes made on this phone that have not been sent yet ---- */
const CK = "bjs.cache." + key, PK = "bjs.pending." + key;
let server = { catalog: {}, trip: {}, meta: {} }, pending = [], busy = false, lastPull = "", lastError = "";
try { const c = JSON.parse(store.get(CK) || "null"); if (c && c.catalog && c.trip) { server = c; live.c = live.t = true; } } catch (e) {}
try { const p = JSON.parse(store.get(PK) || "[]"); if (Array.isArray(p)) pending = p; } catch (e) {}

async function rpc(fn, body) {
  const r = await fetch(supabaseUrl + "/rest/v1/rpc/" + fn, { method: "POST", headers: { apikey: supabaseKey, "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  if (!r.ok) { const e = new Error("server " + r.status); e.status = r.status; throw e; }
  return r.json();
}
function applyOp(st, o) {
  const bag = st[o.kind]; if (!bag) return;
  if (o.op === "del") delete bag[o.id];
  else if (o.op === "set") bag[o.id] = { ...o.data };
  else if (o.op === "merge") bag[o.id] = { ...(bag[o.id] || {}), ...o.data };
  else if (o.op === "patch") { if (bag[o.id]) bag[o.id] = { ...bag[o.id], ...o.data }; }
}
function rebuild() {
  const st = { catalog: { ...server.catalog }, trip: { ...server.trip }, meta: { ...server.meta } };
  pending.forEach(o => applyOp(st, o));
  catalog = new Map(Object.entries(st.catalog)); trip = new Map(Object.entries(st.trip)); meta = st.meta.info || {};
  renderChips(); renderAll(); refreshSync();
}
function refreshSync() {
  const el2 = $("syncText"); let text, bad = false;
  if (lastError) { text = lastError; bad = true; }
  else if (!navigator.onLine) text = pending.length ? "Offline. " + pending.length + (pending.length === 1 ? " change is" : " changes are") + " saved on this phone and will sync." : "Offline. Showing the last saved list.";
  else if (pending.length) text = "Saving " + pending.length + (pending.length === 1 ? " change" : " changes");
  else text = live.c ? "Synced with both phones" : "Connecting";
  el2.textContent = text; el2.parentElement.className = "syncRow" + (bad ? " bad" : "");
}
function queue(ops) { pending.push(...ops); store.set(PK, JSON.stringify(pending)); rebuild(); sync(); }
async function sync() {
  if (!db || busy || !navigator.onLine) { refreshSync(); return; }
  busy = true;
  try {
    while (pending.length) {
      const batch = pending.slice(0, 100);
      await rpc("list_apply", { p_key: key, p_ops: batch });
      pending = pending.slice(batch.length); store.set(PK, JSON.stringify(pending));
    }
    const rows = await rpc("list_get", { p_key: key });
    if (!pending.length) {
      const raw = JSON.stringify(rows);
      if (raw !== lastPull || !live.c) {
        lastPull = raw; const next = { catalog: {}, trip: {}, meta: {} };
        rows.forEach(r => { if (next[r.kind]) next[r.kind][r.id] = r.data || {}; });
        server = next; store.set(CK, JSON.stringify(server)); live.c = live.t = true; lastError = ""; rebuild();
      } else if (lastError) { lastError = ""; refreshSync(); }
    }
  } catch (e) {
    if (e.status === 400) { lastError = "This family code was not accepted."; pending = []; store.set(PK, "[]"); }
    else if (e.status) lastError = "The list service is not answering. Your changes are kept on this phone.";
    // a plain network failure just means offline; the next attempt will retry
  }
  busy = false; refreshSync(); if (pending.length && navigator.onLine && !lastError) setTimeout(sync, 1500);
}
addEventListener("online", sync);
addEventListener("offline", refreshSync);
document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
addEventListener("focus", sync);
setInterval(() => { if (!document.hidden) sync(); }, 8000);

if (!key) { $("gate").hidden = false; }
else if (!db) { $("gate").hidden = false; $("gateMsg").textContent = "The app is not connected to its database yet."; $("gateForm").hidden = true; }
else { $("app").hidden = false; }

function setQty(id, qty) {
  qty = Math.max(0, Math.min(99, Math.round(qty)));
  if (qty === 0) { queue([{ op: "del", kind: "trip", id }]); return; }
  if (trip.has(id)) { queue([{ op: "patch", kind: "trip", id, data: { qty } }]); return; }
  const c = catalog.get(id) || {};
  queue([{ op: "set", kind: "trip", id, data: { name: String(c.name || "Item"), size: String(c.size || ""), dept: String(c.dept || "Other"), price: num(c.price), off: String(c.off || ""), img: String(c.img || ""), qty, done: false, t: Date.now() } }]);
}
function toggleDone(id) { const it = trip.get(id); if (it) queue([{ op: "patch", kind: "trip", id, data: { done: !it.done } }]); }

/* ---- pictures ---- */
function picture(box, item) {
  const letter = String(item.name || "?").trim().charAt(0).toUpperCase();
  if (!item.img) { box.textContent = letter; return box; }
  const im = new Image(); im.loading = "lazy"; im.decoding = "async"; im.alt = ""; im.referrerPolicy = "no-referrer";
  im.onerror = () => { box.textContent = letter; };
  im.src = IMG(item.img); box.append(im); return box;
}

/* ---- catalog ---- */
function renderChips() {
  const box = $("chips"); box.textContent = "";
  const used = DEPTS.filter(d => [...catalog.values()].some(c => c.dept === d));
  const nOff = [...catalog.values()].filter(c => c.off).length;
  ["All", "On this trip", "Has coupon", ...used].forEach(d => {
    const b = el("button", d === "Has coupon" ? "dealChip" : null, d === "Has coupon" && nOff ? "Has coupon (" + nOff + ")" : d); b.type = "button"; b.setAttribute("aria-pressed", String(ui.dept === d));
    b.onclick = () => { ui.dept = d; renderChips(); renderCatalog(); }; box.append(b);
  });
}
function stepper(id, qty) {
  const s = el("div", "step");
  if (!qty) { const a = el("button", "add", "Add"); a.type = "button"; a.onclick = () => setQty(id, 1); s.append(a); return s; }
  const m = el("button", null, "\u2212"); m.type = "button"; m.setAttribute("aria-label", "One less"); m.onclick = () => setQty(id, qty - 1);
  const p = el("button", null, "+"); p.type = "button"; p.setAttribute("aria-label", "One more"); p.onclick = () => setQty(id, qty + 1);
  s.append(m, el("output", null, String(qty)), p); return s;
}
function renderCatalog() {
  const box = $("grid"); const q = ui.q.trim().toLowerCase();
  let rows = [...catalog.entries()].map(([id, c]) => ({ id, ...c }));
  trip.forEach((t, id) => { if (!catalog.has(id)) rows.push({ id, ...t, times: 0 }); });
  if (q) rows = rows.filter(r => String(r.name).toLowerCase().includes(q));
  if (ui.dept === "On this trip") rows = rows.filter(r => trip.has(r.id));
  else if (ui.dept === "Has coupon") rows = rows.filter(r => r.off);
  else if (ui.dept !== "All") rows = rows.filter(r => r.dept === ui.dept);
  rows.sort((a, b) => num(b.times) - num(a.times) || String(a.name).localeCompare(String(b.name)));
  box.textContent = "";
  if (!rows.length) { box.append(el("p", "empty", catalog.size ? "No items match. Tap Add item for something new." : (live.c ? "Your catalog is empty. Tap Add item to start it." : "Loading your usual items"))); return; }
  rows.forEach(r => {
    const qty = trip.has(r.id) ? num(trip.get(r.id).qty) : 0;
    const card = el("article", "prod" + (qty ? " sel" : ""));
    card.append(picture(el("div", "pic"), r));
    const more = el("button", "moreBtn", "\u22ef"); more.type = "button"; more.setAttribute("aria-label", "Options for " + r.name); more.onclick = () => openItem(r); card.append(more);
    if (r.off) { card.classList.add("deal"); card.append(el("span", "badge", "Coupon " + r.off)); }
    if (r.unavail) card.append(el("span", "badge na", "Check stock"));
    card.append(el("div", "name", r.name));
    const bits = []; if (r.size) bits.push(r.size); if (num(r.times)) bits.push("bought " + r.times + "\u00d7");
    card.append(el("div", "meta", bits.join(" \u00b7 ")));
    card.append(el("div", "spacer"));
    if (num(r.price)) { const pr = el("div", "price", money(r.price) + (r.perlb ? "  (" + money(r.perlb) + "/lb)" : "")); if (r.off && offValue(r.off) && !r.perlb && !/buy/i.test(r.off)) pr.append(el("span", "after", " " + money(Math.max(0, num(r.price) - offValue(r.off))) + " after coupon")); card.append(pr); }
    card.append(stepper(r.id, qty)); box.append(card);
  });
}

/* ---- coupons ---- */
function couponLine(r, onTrip) {
  const row = el("div", "line"); row.append(picture(el("span", "thumb"), r));
  const t = el("span", "txt"); t.append(el("div", "name", r.name));
  const m = el("div", "meta"); m.append(el("span", "off", r.off), (onTrip ? " \u00b7 on this trip \u00d7" + num(r.qty) : (r.size ? " \u00b7 " + r.size : ""))); t.append(m); row.append(t);
  if (onTrip) { const x = el("button", "mini ghostMini", "Remove"); x.type = "button"; x.onclick = () => setQty(r.id, 0); row.append(x); }
  else { const a = el("button", "mini", "Add"); a.type = "button"; a.setAttribute("aria-label", "Add " + r.name + " to this trip"); a.onclick = () => setQty(r.id, 1); row.append(a); }
  return row;
}
function renderCoupons() {
  const info = $("couponInfo"); info.textContent = "";
  info.append(el("p", null, "Every coupon BJ's offers is clipped to your membership card automatically on Thursday and Saturday mornings. Nothing to do here before you shop."));
  info.append(el("p", "muted", meta.couponNote || "Coupon tags below are a snapshot and can change."));
  const a = el("a", null, "Open BJ's coupons \u2197"); a.href = "https://www.bjs.com/myCoupons"; a.target = "_blank"; a.rel = "noopener"; const p = el("p"); p.append(a); info.append(p);
  const mine = $("couponTrip"), other = $("couponOther"); mine.textContent = ""; other.textContent = "";
  const tripRows = [...trip.entries()].map(([id, t]) => ({ id, ...t })).filter(r => r.off);
  const otherRows = [...catalog.entries()].map(([id, c]) => ({ id, ...c })).filter(r => r.off && !trip.has(r.id)).sort((a, b) => offValue(b.off) - offValue(a.off));
  if (!tripRows.length) mine.append(el("p", "empty", "No coupons match the items on this trip.")); else tripRows.forEach(r => mine.append(couponLine(r, true)));
  if (!otherRows.length) other.append(el("p", "empty", "None right now.")); else otherRows.forEach(r => other.append(couponLine(r, false)));
}

/* ---- in store ---- */
function renderStore() {
  const box = $("storeList"); const items = [...trip.entries()].map(([id, t]) => ({ id, ...t }));
  const total = items.length, left = items.filter(i => !i.done).length;
  $("leftBig").textContent = left + " left"; $("leftOf").textContent = total ? "of " + total : "";
  $("barFill").style.width = total ? Math.round(100 * (total - left) / total) + "%" : "0";
  box.textContent = "";
  if (!total) { box.append(el("p", "empty", live.t ? "Nothing on the trip yet. Pick items in Catalog." : "Loading the trip")); return; }
  const shown = items.filter(i => !(ui.hide && i.done));
  if (!shown.length) { box.append(el("p", "empty", "Everything is checked off.")); return; }
  const groups = new Map();
  shown.forEach(i => { const d = DEPTS.includes(i.dept) ? i.dept : "Other"; if (!groups.has(d)) groups.set(d, []); groups.get(d).push(i); });
  DEPTS.forEach(d => {
    const g = groups.get(d); if (!g) return;
    g.sort((a, b) => Number(!!a.done) - Number(!!b.done) || String(a.name).localeCompare(String(b.name)));
    const h = el("h2", "sec", d); h.append(el("span", null, g.filter(i => !i.done).length + " left")); box.append(h);
    const list = el("div", "stack");
    g.forEach(i => {
      const b = el("button", "line" + (i.done ? " done" : "")); b.type = "button"; b.setAttribute("aria-pressed", String(!!i.done));
      const t = el("span", "txt"); t.append(el("div", "name", i.name)); const bits = []; if (i.size) bits.push(i.size); if (i.off) bits.push("coupon " + i.off); t.append(el("div", "meta", bits.join(" \u00b7 ")));
      b.append(el("span", "check", "\u2713"), picture(el("span", "thumb"), i), t); if (num(i.qty) > 1) b.append(el("span", "qty", "\u00d7" + i.qty));
      b.onclick = () => toggleDone(i.id); list.append(b);
    });
    box.append(list);
  });
}

/* ---- hero and dock ---- */
function renderSummary() {
  const items = [...trip.values()]; const packs = items.reduce((s, i) => s + num(i.qty), 0);
  const est = items.reduce((s, i) => s + num(i.price) * num(i.qty), 0);
  const withOff = items.filter(i => i.off); const save = withOff.reduce((s, i) => s + offValue(i.off), 0);
  $("dockBig").textContent = packs + (packs === 1 ? " pack" : " packs"); $("dockSub").textContent = "Pre-coupon " + money(est);
  if (!items.length) { $("heroBig").textContent = "Plan your trip"; $("heroSub").textContent = catalog.size ? catalog.size + " usual items ready" : "Loading your usual items"; }
  else if (ui.view === "store") { const left = items.filter(i => !i.done).length; $("heroBig").textContent = left ? left + " to go" : "All done"; $("heroSub").textContent = (items.length - left) + " of " + items.length + " in the cart"; }
  else if (!withOff.length) { $("heroBig").textContent = packs + (packs === 1 ? " pack planned" : " packs planned"); $("heroSub").textContent = "No coupons on these items right now"; }
  else { $("heroBig").textContent = money(save) + " possible"; $("heroSub").textContent = withOff.length + (withOff.length === 1 ? " coupon matches" : " coupons match") + ", all clipped"; }
  const cta = $("cta"); cta.textContent = ui.view === "store" ? "Finish trip" : "Start shopping"; cta.disabled = !items.length;
}
/* ---- item options sheet ---- */
let sheetItem = null;
function removeItem(id) { const ops = [{ op: "del", kind: "catalog", id }]; if (trip.has(id)) ops.push({ op: "del", kind: "trip", id }); queue(ops); }
function openItem(r) {
  sheetItem = r; $("iName").textContent = r.name;
  const bits = []; if (r.size) bits.push(r.size); if (num(r.price)) bits.push(money(r.price)); if (trip.has(r.id)) bits.push("on this trip");
  $("iMeta").textContent = bits.join(" \u00b7 "); $("iTrip").hidden = !trip.has(r.id); $("itemDlg").showModal();
}
$("iCancel").onclick = () => $("itemDlg").close();
$("iTrip").onclick = () => { if (sheetItem) setQty(sheetItem.id, 0); $("itemDlg").close(); };
$("iRemove").onclick = () => { if (sheetItem) removeItem(sheetItem.id); $("itemDlg").close(); };
const lookOpen = new Set();

/* ---- typed items waiting for a match from BJ's ---- */
const IMG_RE = /^[0-9]{3,12}(__[A-Za-z0-9]+)?$/;
function typedItems() { return [...catalog.entries()].filter(([, c]) => c.custom && !c.img && c.lookup !== "kept").map(([id, c]) => ({ id, ...c })); }
function chooseMatch(item, m) {
  if (!IMG_RE.test(String(m.img))) return;
  const nid = "b" + String(m.img).split("__")[0], had = catalog.get(nid) || {};
  const data = { name: String(m.name || item.name), size: String(m.size || ""), dept: DEPTS.includes(m.dept) ? m.dept : (item.dept || "Other"), price: num(m.price), off: String(m.off || ""), img: String(m.img) };
  const ops = [{ op: "merge", kind: "catalog", id: nid, data: { ...data, times: num(had.times) } }];
  const t = trip.get(item.id);
  if (t) { ops.push({ op: "del", kind: "trip", id: item.id }); if (!trip.has(nid)) ops.push({ op: "set", kind: "trip", id: nid, data: { ...data, qty: num(t.qty) || 1, done: !!t.done, t: Date.now() } }); }
  ops.push({ op: "del", kind: "catalog", id: item.id }); queue(ops);
}
let hook = { connected: null }, hookMsg = "";
async function loadHook() { try { hook = await rpc("list_hook_status", { p_key: key }); } catch (e) { hook = { connected: null }; } renderLookups(); }
async function askLookup() { try { const r = await rpc("list_lookup_now", { p_key: key }); hookMsg = r === "fired" ? "Claude has been asked. Matches usually appear within a few minutes." : r === "recent" ? "Claude was asked a moment ago. Give it a few minutes." : "Instant lookup is not connected yet."; } catch (e) { hookMsg = "Could not reach the list service. Try again."; } renderLookups(); }
async function connectHook(token) {
  token = String(token || "").trim(); if (token.length < 20) { hookMsg = "That does not look like a full token."; renderLookups(); return; }
  try { await rpc("list_set_hook", { p_key: key, p_token: token }); hookMsg = "Connected."; await loadHook(); if (typedItems().some(i => i.lookup !== "ready" && i.lookup !== "none")) await askLookup(); }
  catch (e) { hookMsg = "The token was not accepted. Copy it again from the task settings."; renderLookups(); }
}
function setupCard() {
  const card = el("div", "card look"); card.append(el("div", "lookTitle", "Connect instant BJ\u2019s lookups"));
  card.append(el("p", "muted", "One-time step. Paste the token for the Claude task \u201cBJ\u2019s typed item lookup\u201d. After that, every item you type asks Claude to find matches at BJ\u2019s."));
  const inp = el("input", "tokenInput"); inp.type = "password"; inp.id = "hookToken"; inp.placeholder = "Paste token here"; inp.autocomplete = "off"; inp.setAttribute("autocapitalize", "off"); inp.spellcheck = false;
  const b = el("button", "cta wide", "Connect"); b.type = "button"; b.onclick = () => connectHook(inp.value);
  card.append(inp, b); if (hookMsg) card.append(el("p", "muted", hookMsg)); return card;
}
function renderLookups() {
  const box = $("lookups"); const keepToken = ($("hookToken") || {}).value || ""; const hadFocus = document.activeElement && document.activeElement.id === "hookToken";
  box.textContent = ""; const items = typedItems(); const needSetup = false; // the token-based trigger is not offered for this kind of task
  box.hidden = !items.length && !needSetup;
  if (needSetup) { box.append(setupCard()); const i = $("hookToken"); if (i && keepToken) i.value = keepToken; if (i && hadFocus) i.focus(); }
  items.forEach(item => {
    const card = el("div", "card look");
    const head = el("div", "lookHead"); head.append(el("div", "lookTitle", "\u201c" + item.name + "\u201d"));
    const rm = el("button", "linkBtn danger", "Remove item"); rm.type = "button"; rm.onclick = () => removeItem(item.id); head.append(rm); card.append(head);
    const list = Array.isArray(item.sugg) ? item.sugg.filter(m => m && IMG_RE.test(String(m.img))) : [];
    if (item.lookup === "ready" && list.length) {
      card.append(el("p", "muted", "Pick the BJ\u2019s product you mean, or keep it as you typed it."));
      const stack = el("div", "stack"); const open = lookOpen.has(item.id);
      list.slice(0, open ? 6 : 3).forEach(m => {
        const row = el("div", "line"); row.append(picture(el("span", "thumb"), m));
        const t = el("span", "txt"); t.append(el("div", "name", String(m.name || "")));
        const bits = []; if (m.size) bits.push(String(m.size)); if (num(m.price)) bits.push(money(m.price));
        const meta = el("div", "meta", bits.join(" \u00b7 ")); if (m.off) meta.append(el("span", "off", "  " + String(m.off))); t.append(meta);
        const b = el("button", "mini", "Choose"); b.type = "button"; b.onclick = () => chooseMatch(item, m); row.append(t, b); stack.append(row);
      });
      card.append(stack);
      if (list.length > 3) { const tg = el("button", "linkBtn", open ? "Show fewer" : "Show " + (Math.min(6, list.length) - 3) + " more"); tg.type = "button"; tg.onclick = () => { if (open) lookOpen.delete(item.id); else lookOpen.add(item.id); renderLookups(); }; card.append(tg); }
    } else if (item.lookup === "none") card.append(el("p", "muted", "No close match was found at BJ\u2019s."));
    else card.append(el("p", "muted", "Nothing to do. This item is on your list as typed, and BJ\u2019s matches are added automatically on Thursday and Saturday mornings."));
    const keep = el("button", "ghost wide", "Keep as typed and hide this"); keep.type = "button"; keep.onclick = () => queue([{ op: "patch", kind: "catalog", id: item.id, data: { lookup: "kept", sugg: [] } }]);
    card.append(keep); box.append(card);
  });
}
function renderAll() { renderLookups(); renderCatalog(); renderCoupons(); renderStore(); renderSummary(); }

/* ---- navigation ---- */
function show(v) {
  ui.view = v; ["catalog", "coupons", "store"].forEach(n => { $("view-" + n).hidden = n !== v; });
  document.querySelectorAll(".tabs button").forEach(b => b.setAttribute("aria-selected", String(b.dataset.view === v)));
  renderSummary();
}
document.querySelectorAll(".tabs button").forEach(b => b.onclick = () => { show(b.dataset.view); scrollTo({ top: 0 }); });
$("cta").onclick = () => { if (ui.view === "store") $("finDlg").showModal(); else { show("store"); scrollTo({ top: 0 }); } };
$("q").addEventListener("input", e => { ui.q = e.target.value; renderCatalog(); });
$("hide").checked = ui.hide;
$("hide").addEventListener("change", e => { ui.hide = e.target.checked; store.set("bjs.hide", ui.hide ? "1" : "0"); renderStore(); });

/* ---- add item ---- */
DEPTS.forEach(d => { const o = el("option", null, d); o.value = d; $("aDept").append(o); }); $("aDept").value = "Other";
$("addBtn").onclick = () => { $("addDlg").showModal(); $("aName").focus(); };
$("aCancel").onclick = () => $("addDlg").close();
$("addForm").addEventListener("submit", e => {
  e.preventDefault();
  const name = $("aName").value.trim(); if (!name) return;
  const dept = $("aDept").value, qty = Math.max(1, Math.min(99, Math.round(num($("aQty").value) || 1))), price = Math.max(0, num($("aPrice").value));
  const id = "x" + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36);
  queue([{ op: "set", kind: "catalog", id, data: { name, size: "", dept, price, times: 0, off: "", img: "", custom: true, lookup: "pending" } },
         { op: "set", kind: "trip", id, data: { name, size: "", dept, price, off: "", img: "", qty, done: false, t: Date.now() } }]);
  $("addForm").reset(); $("aDept").value = "Other"; $("addDlg").close();
});

/* ---- finish trip ---- */
$("fCancel").onclick = () => $("finDlg").close();
function clearTrip(onlyDone) { const ops = []; trip.forEach((t, id) => { if (!onlyDone || t.done) ops.push({ op: "del", kind: "trip", id }); }); if (ops.length) queue(ops); $("finDlg").close(); if (!onlyDone) show("catalog"); }
$("fChecked").onclick = () => clearTrip(true);
$("fAll").onclick = () => clearTrip(false);

/* ---- start ---- */
if (key && db) {
  rebuild(); sync(); loadHook();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

/* Bulk load or refresh of catalog rows. Used for the first import and for refreshing prices and coupon tags. */
window.bjsImport = async (items, info) => {
  if (!db || !key) throw new Error("not connected");
  const ops = [];
  for (const it of items || []) { if (!it || !/^[A-Za-z0-9_-]{1,40}$/.test(String(it.id))) continue; const { id, ...data } = it; ops.push({ op: "merge", kind: "catalog", id, data }); }
  if (info) ops.push({ op: "merge", kind: "meta", id: "info", data: info });
  let n = 0; for (let i = 0; i < ops.length; i += 100) n += await rpc("list_apply", { p_key: key, p_ops: ops.slice(i, i + 100) });
  await sync(); return n;
};

/* Catalog refresh from BJ's purchase history. Rows: {img, name, times, price, perlb?, off, unavail?, dept?}.
   Known products (matched by BJ's photo number) get fresh price, count and coupon tag; unknown ones are added. */
window.bjsKnown = () => [...catalog.values()].map(c => String(c.img || "").split("__")[0]).filter(Boolean);
window.bjsSync = async (rows, asOf) => {
  const byImg = new Map([...catalog.entries()].filter(([, c]) => c.img).map(([id, c]) => [String(c.img).split("__")[0], id]));
  const items = [], added = [];
  for (const r of rows || []) {
    const img = String((r && r.img) || ""), k = img.split("__")[0];
    if (!/^[0-9]{3,12}$/.test(k)) continue;
    const fresh = { price: num(r.price), times: num(r.times), off: String(r.off || ""), unavail: !!r.unavail };
    if (r.perlb) fresh.perlb = num(r.perlb);
    const id = byImg.get(k);
    if (id) { items.push({ id, ...fresh }); continue; }
    const full = String(r.name || "Item").trim(), cut = full.lastIndexOf(", ");
    items.push({ id: "b" + k, name: cut > 0 ? full.slice(0, cut) : full, size: cut > 0 ? full.slice(cut + 2) : "", dept: DEPTS.includes(r.dept) ? r.dept : "Other", img, ...fresh });
    added.push(full);
  }
  const written = await window.bjsImport(items, { couponNote: "Prices and coupon tags were read from your BJ\u2019s account on " + String(asOf || "") + " and can change.", catalogAsOf: String(asOf || "") });
  return { written, added };
};

/* Read-only view of the catalog for the refresh task: id, name, size and current coupon tag. */
window.bjsCatalog = () => [...catalog.entries()].map(([id, c]) => ({ id, name: c.name, size: c.size || "", off: c.off || "" }));

/* Typed-item lookups. bjsPending lists typed items that still need matches; bjsSuggest stores up to 6 matches
   ({img, name, size, price, off, dept}) for one of them, or marks it as having no match when the list is empty. */
window.bjsPending = () => typedItems().filter(i => i.lookup !== "ready" && i.lookup !== "none").map(i => ({ id: i.id, name: i.name }));
window.bjsSuggest = async (id, list) => {
  if (!catalog.has(id)) throw new Error("unknown item " + id);
  const sugg = (list || []).filter(m => m && IMG_RE.test(String(m.img))).slice(0, 6).map(m => ({ img: String(m.img), name: String(m.name || "").slice(0, 120), size: String(m.size || "").slice(0, 40), price: num(m.price), off: String(m.off || "").slice(0, 40), dept: DEPTS.includes(m.dept) ? m.dept : "" }));
  await rpc("list_apply", { p_key: key, p_ops: [{ op: "patch", kind: "catalog", id, data: { lookup: sugg.length ? "ready" : "none", sugg } }] });
  await sync(); return sugg.length;
};

/* Self-update: the host and the phone can hold on to an old copy of the app. Compare with the published version
   whenever the app is opened or brought back to the front, and load the new copy when there is one. */
const APP_VERSION = 13;
let lastVersionCheck = 0;
async function checkVersion() {
  if (!navigator.onLine || Date.now() - lastVersionCheck < 60000) return; lastVersionCheck = Date.now();
  try {
    const r = await fetch("version.json?t=" + Date.now(), { cache: "no-store" }); if (!r.ok) return;
    const v = Number((await r.json()).v);
    if (!(v > APP_VERSION)) return;
    let tried = ""; try { tried = sessionStorage.getItem("bjs.updated") || ""; } catch (e) {}
    if (tried === String(v)) return; try { sessionStorage.setItem("bjs.updated", String(v)); } catch (e) {}
    if (pending.length) return; // never reload over unsent changes
    try { if (self.caches) { const ks = await caches.keys(); await Promise.all(ks.map(k => caches.delete(k))); } } catch (e) {}
    location.replace(location.pathname + "?u=" + v + location.hash);
  } catch (e) {}
}
checkVersion();
document.addEventListener("visibilitychange", () => { if (!document.hidden) checkVersion(); });
