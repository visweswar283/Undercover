/* Undercover & Mr. White: phones talk through public MQTT brokers (no accounts, no server of our own).
   The host's phone is the referee: it keeps the game, and publishes a public state plus one private
   word per player. Players send join / guess / leave messages to the host. */
{
const G = window.UCG, LV = window.LV;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const qs = new URLSearchParams(location.search);
const BROKERS = qs.get("broker") ? [qs.get("broker")] : [
  "wss://broker.hivemq.com:8884/mqtt",
  "wss://broker.emqx.io:8084/mqtt",
  "wss://test.mosquitto.org:8081/mqtt"
];
const NS = "ucmw-v1";
const S = {
  get(k, d) { try { const v = localStorage.getItem("ucmw_" + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem("ucmw_" + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem("ucmw_" + k); } catch (e) {} }
};
const AL = "ABCDEFGHJKLMNPQRSTUVWXYZ";
function rid(n) { const a = new Uint32Array(n); crypto.getRandomValues(a); return Array.from(a, x => AL[x % 24]).join(""); }
const pairsFor = lv => LV[G.LEVELS[lv]];

/* ---------- network ---------- */
const Net = {
  clients: [], prefix: "", subs: [], seen: new Set(), seenQ: [], onmsg: null, onconnect: null,
  open(code, subs, onmsg, onconnect) {
    this.close(); this.prefix = NS + "/" + code + "/"; this.subs = subs; this.onmsg = onmsg; this.onconnect = onconnect;
    if (!window.mqtt) { live(); return; }
    this.clients = BROKERS.map(url => {
      let c; try { c = mqtt.connect(url, { clientId: "uc_" + rid(12), clean: true, reconnectPeriod: 3000, connectTimeout: 10000, keepalive: 30, protocolVersion: 4 }); } catch (e) { return null; }
      c.on("connect", () => { c.subscribe(this.subs.map(t => this.prefix + t)); live(); this.onconnect && this.onconnect(); });
      ["close", "offline", "reconnect"].forEach(ev => c.on(ev, live));
      c.on("error", () => {});
      c.on("message", (topic, buf) => {
        let m; try { m = JSON.parse(buf.toString()); } catch (e) { return; }
        if (!m || typeof m !== "object") return;
        if (m._id) { if (this.seen.has(m._id)) return; this.seen.add(m._id); this.seenQ.push(m._id); if (this.seenQ.length > 600) this.seen.delete(this.seenQ.shift()); }
        this.onmsg && this.onmsg(topic.slice(this.prefix.length), m);
      });
      return c;
    }).filter(Boolean);
    live();
  },
  pub(t, data, retain) {
    const s = JSON.stringify(Object.assign({}, data, { _id: rid(12) }));
    for (const c of this.clients) if (c.connected) c.publish(this.prefix + t, s, { qos: 0, retain: !!retain });
  },
  up() { return this.clients.filter(c => c.connected).length; },
  close() { for (const c of this.clients) { try { c.end(true); } catch (e) {} } this.clients = []; },
  wake() { for (const c of this.clients) if (!c.connected) { try { c.reconnect(); } catch (e) {} } }
};
function live() { const n = Net.up(); $("gLive").textContent = n ? "Live" : "Connecting"; $("gLive").classList.toggle("on", !!n); }

/* ---------- session ---------- */
let ses = S.get("session", null);   // {mode:"host"|"player", code, id, name}
let g = ses && ses.mode === "host" ? S.get("game", null) : null; // host only: the full game
let st = null, priv = null;          // latest public state and my private card
let snaps = [];                      // host undo stack
let myGuess = null, joinedAt = 0, view = "home", sure = { id: null, t: 0 };
const minPlayers = (u, w) => { const i = u + w; return i + Math.max(i + 1, 2); };
if (ses && ses.mode === "host" && !g) { ses = null; S.del("session"); }
if (ses && ses.mode === "player") { st = S.get("pstate", null); priv = S.get("ppriv", null); }

function show(v) { view = v; document.querySelectorAll('section[id^="v-"]').forEach(x => x.hidden = x.id !== "v-" + v); window.scrollTo(0, 0); render(); }
document.querySelectorAll("[data-home]").forEach(b => b.addEventListener("click", () => show("home")));

/* ---------- host ---------- */
function publishAll() {
  st = G.publicState(g); priv = G.privateFor(g, ses.id);
  Net.pub("state", st, true);
  for (const p of g.players) if (p.id !== ses.id) Net.pub("p/" + p.id, G.privateFor(g, p.id), true);
}
function hostDo(fn, undoable = true) {
  const before = JSON.stringify(g);
  if (!fn()) { render(); return false; }
  if (undoable) { snaps.push(before); if (snaps.length > 40) snaps.shift(); }
  S.set("game", g); S.set("snaps", snaps); publishAll(); render(); return true;
}
function hostMsg(t, m) {
  if (t !== "host" || !m.id || !g) return;
  if (m.type === "join") {
    if (!hostDo(() => G.addPlayer(g, m.id, m.name), false)) { // already in: resend what they need
      Net.pub("state", st, true); Net.pub("p/" + m.id, G.privateFor(g, m.id), true);
    }
  } else if (m.type === "guess") hostDo(() => G.guess(g, m.id, m.text));
  else if (m.type === "leave") hostDo(() => G.leave(g, m.id), false);
}
function hostConnect() { Net.open(ses.code, ["host"], hostMsg, publishAll); }

function startHost(name, cfg) {
  const code = rid(4), id = rid(12);
  g = G.newGame({ code, hostId: id, hostName: name, u: cfg.u, w: cfg.w, lv: cfg.lv, ucGuess: cfg.ucGuess });
  ses = { mode: "host", code, id, name: g.players[0].name };
  snaps = []; S.set("session", ses); S.set("game", g); S.set("snaps", snaps); S.set("name", ses.name);
  st = G.publicState(g); priv = null; hostConnect(); show("game");
}
function startRound() {
  const n = G.activePlayers(g).length, s = g.settings;
  if (!G.validRoles(n, s.u, s.w)) return openRoles(true);
  const list = pairsFor(s.lv), used = S.get("used_" + s.lv, []);
  const idx = G.pickPair(list.length, used); S.set("used_" + s.lv, used);
  let pair = list[idx].slice(); if (Math.random() < .5) pair.reverse();
  if (hostDo(() => G.startRound(g, pair), false)) { snaps = []; S.set("snaps", snaps); }
}

/* ---------- player ---------- */
function playerMsg(t, m) {
  if (t === "state") {
    if (st && st.code === m.code && m.v < st.v) return;
    st = m; S.set("pstate", st);
    if (st.cur && st.cur.pending !== ses.id) myGuess = null;
    if (st.phase === "ended") archive(st);
  } else if (t === "p/" + ses.id) { priv = m; S.set("ppriv", priv); }
  render();
}
function playerConnect() { joinedAt = Date.now(); Net.open(ses.code, ["state", "p/" + ses.id], playerMsg, playerTick); }
function playerTick() {
  if (!ses || ses.mode !== "player" || !Net.up()) return;
  const me = st && st.players.find(p => p.id === ses.id);
  const kicked = st && st.kicked && st.kicked.includes(ses.id);
  if (!kicked && (!st || st.phase !== "ended") && (!me || me.name !== ses.name || me.left)) Net.pub("host", { type: "join", id: ses.id, name: ses.name });
  if (myGuess != null && st && st.cur && st.cur.pending === ses.id) Net.pub("host", { type: "guess", id: ses.id, text: myGuess });
}
setInterval(() => { playerTick(); if (view === "game" && !st) render(); }, 3000);
setInterval(() => { if (ses && ses.mode === "host" && g && Net.up()) publishAll(); }, 20000);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !ses) return;
  Net.wake(); if (ses.mode === "host") publishAll(); else playerTick();
});

/* ---------- leaving, ending, last game ---------- */
function archive(s) {
  if (!s || !s.history || !s.history.length) return;
  const names = Object.fromEntries(s.players.map(p => [p.id, p.name]));
  S.set("last", { code: s.code, at: Date.now(), rounds: s.history, scores: Object.entries(s.scores).map(([id, pts]) => ({ name: names[id] || "Former player", pts })).sort((a, b) => b.pts - a.pts) });
}
function clearSession() { Net.close(); ses = null; g = null; st = null; priv = null; snaps = []; myGuess = null; ["session", "game", "snaps", "pstate", "ppriv"].forEach(S.del); }
function quit(then) {
  if (!ses) return then && then();
  const host = ses.mode === "host";
  confirmBox(host ? "End this game for everyone?" : "Leave this game?",
    host ? "Scores and rounds are saved under Last game." : "You can join again later with the code.",
    host ? "End game" : "Leave", () => {
      if (host) { G.endGame(g); publishAll(); archive(st); }
      else { Net.pub("host", { type: "leave", id: ses.id }); archive(st); }
      setTimeout(() => { clearSession(); then ? then() : show("home"); }, 300);
    });
}
$("quit").addEventListener("click", () => quit());
$("kickOk").addEventListener("click", () => { clearSession(); show("home"); });
$("endedOk").addEventListener("click", () => { clearSession(); show("home"); });

/* ---------- dialogs ---------- */
let cfmFn = null;
function confirmBox(t, p, ok, fn) { $("cfmT").textContent = t; $("cfmP").textContent = p; $("cfmOk").textContent = ok; cfmFn = fn; $("cfm").hidden = false; $("cfmOk").focus(); }
$("cfmOk").addEventListener("click", () => { $("cfm").hidden = true; const f = cfmFn; cfmFn = null; f && f(); });
$("cfmNo").addEventListener("click", () => { $("cfm").hidden = true; cfmFn = null; });

/* roles editor, used in setup and in the in-game dialog */
function rolesEditor(box, cfg, n, onChange) {
  const draw = () => {
    const civ = n ? n - cfg.u - cfg.w : null;
    box.innerHTML = `
      <div style="padding:12px 0;border-bottom:1px solid var(--line)"><b>Word level</b>
        <div class="seg">${G.LEVEL_NAMES.map((l, i) => `<button type="button" data-lv="${i}" aria-pressed="${cfg.lv === i}">${l}</button>`).join("")}</div>
        <div class="muted" style="margin-top:6px">${["Everyday words, easier to spot the odd one out", "Closer words, trickier clues", "Very close or abstract words"][cfg.lv]} · ${pairsFor(cfg.lv).length} pairs, no repeats</div></div>
      <div class="row"><div><b>Undercovers</b><div class="muted">Get a similar word</div></div><div class="step"><button type="button" data-k="u" data-d="-1" aria-label="Fewer undercovers">−</button><output>${cfg.u}</output><button type="button" data-k="u" data-d="1" aria-label="More undercovers">+</button></div></div>
      <div class="row"><div><b>Mr. Whites</b><div class="muted">Get no word at all</div></div><div class="step"><button type="button" data-k="w" data-d="-1" aria-label="Fewer Mr. Whites">−</button><output>${cfg.w}</output><button type="button" data-k="w" data-d="1" aria-label="More Mr. Whites">+</button></div></div>
      <div class="row" style="border:0"><div><b>Caught Undercovers guess too</b><div class="muted">They can win by naming the civilians' word</div></div><button type="button" class="tog" data-t aria-pressed="${cfg.ucGuess}" aria-label="Caught Undercovers can guess"></button></div>
      ${n ? `<p class="muted" style="margin:4px 0 0">${n} players → ${civ} civilian${civ === 1 ? "" : "s"}, ${cfg.u} undercover${cfg.u === 1 ? "" : "s"}, ${cfg.w} Mr. White${cfg.w === 1 ? "" : "s"}</p>` : `<p class="muted" style="margin:4px 0 0">This mix needs at least ${minPlayers(cfg.u, cfg.w)} players. If fewer join, you can change it before starting.</p>`}`;
    box.querySelectorAll("[data-lv]").forEach(b => b.onclick = () => { cfg.lv = +b.dataset.lv; draw(); onChange(); });
    box.querySelectorAll("[data-k]").forEach(b => b.onclick = () => { const k = b.dataset.k; cfg[k] = Math.max(0, Math.min(9, cfg[k] + +b.dataset.d)); draw(); onChange(); });
    box.querySelector("[data-t]").onclick = () => { cfg.ucGuess = !cfg.ucGuess; draw(); onChange(); };
  };
  draw();
}
let dlgCfg = null, dlgStart = false;
function openRoles(starting) {
  const n = G.activePlayers(g).length, s = g.settings;
  dlgStart = !!starting;
  dlgCfg = { u: s.u, w: s.w, lv: s.lv, ucGuess: s.ucGuess };
  if (starting) {
    const sug = G.suggestRoles(n, s.u, s.w);
    if (sug) Object.assign(dlgCfg, sug);
    $("dlgT").textContent = n < 3 ? "Need at least 3 players" : `Only ${n} players joined`;
    $("dlgP").textContent = n < 3 ? "Wait for more friends to join." : `${s.u} Undercover${s.u === 1 ? "" : "s"} and ${s.w} Mr. White${s.w === 1 ? "" : "s"} is too many for ${n} players: civilians must outnumber them. Here's a mix that fits; change it if you like.`;
  } else { $("dlgT").textContent = "Roles and level"; $("dlgP").textContent = "Applies from the next round."; }
  const check = () => {
    const fits = G.validRoles(n, dlgCfg.u, dlgCfg.w), some = dlgCfg.u + dlgCfg.w >= 1;
    const ok = dlgStart ? fits : some;
    $("dlgWarn").textContent = !some ? "Add at least one Undercover or Mr. White." : fits ? "" : n < 3 && dlgStart ? "At least 3 players are needed." : `This mix needs at least ${minPlayers(dlgCfg.u, dlgCfg.w)} players: civilians must outnumber the impostors.${dlgStart ? "" : " You can save it and wait for more friends."}`;
    $("dlgOk").disabled = !ok;
  };
  $("dlgOk").textContent = starting ? "Start with this mix" : "Save";
  rolesEditor($("dlgRoles"), dlgCfg, n, check); check();
  $("dlg").hidden = false;
}
$("dlgCancel").addEventListener("click", () => { $("dlg").hidden = true; });
$("dlgOk").addEventListener("click", () => {
  $("dlg").hidden = true;
  hostDo(() => { const ch = G.setRoles(g, dlgCfg.u, dlgCfg.w); g.settings.lv = dlgCfg.lv; g.settings.ucGuess = dlgCfg.ucGuess; return ch; }, false);
  if (dlgStart) startRound();
});

/* ---------- setup & join screens ---------- */
const setupCfg = Object.assign({ u: 1, w: 1, lv: 0, ucGuess: true }, S.get("setup", {}));
$("goHost").addEventListener("click", () => quit(() => {
  $("hostName").value = S.get("name", ""); $("setupWarn").textContent = "";
  rolesEditor($("setupRoles"), setupCfg, 0, () => S.set("setup", setupCfg)); show("setup");
}));
$("create").addEventListener("click", () => {
  const name = G.cleanName($("hostName").value);
  if (!name) { $("setupWarn").textContent = "Add your name so friends know whose game it is."; return; }
  if (setupCfg.u + setupCfg.w < 1) { $("setupWarn").textContent = "Add at least one Undercover or Mr. White."; return; }
  S.set("setup", setupCfg); startHost(name, setupCfg);
});
function openJoin(code) {
  $("codeIn").value = code || ""; $("joinName").value = S.get("name", ""); $("joinWarn").textContent = "";
  show("join"); (code ? $("joinName") : $("codeIn")).focus();
}
$("goJoin").addEventListener("click", () => quit(() => openJoin("")));
$("codeIn").addEventListener("input", () => { $("codeIn").value = $("codeIn").value.toUpperCase().replace(/[^A-Z]/g, ""); });
$("joinGo").addEventListener("click", () => {
  const code = $("codeIn").value.toUpperCase(), name = G.cleanName($("joinName").value);
  if (!/^[A-Z]{4}$/.test(code)) { $("joinWarn").textContent = "The code is 4 letters. Check with the host."; return; }
  if (!name) { $("joinWarn").textContent = "Add your name."; return; }
  S.set("name", name);
  ses = { mode: "player", code, id: rid(12), name }; st = null; priv = null; myGuess = null;
  S.set("session", ses); S.del("pstate"); S.del("ppriv"); playerConnect(); show("game");
});
$("resGo").addEventListener("click", () => show("game"));
$("copyLink").addEventListener("click", async () => {
  const url = location.origin + location.pathname + "?join=" + ses.code;
  try { await navigator.clipboard.writeText(url); $("copyLink").textContent = "Link copied"; }
  catch (e) { $("copyLink").textContent = url; }
  setTimeout(() => { $("copyLink").textContent = "Copy invite link"; }, 2500);
});
$("lbStart").addEventListener("click", startRound);
$("nextRound").addEventListener("click", startRound);
$("lbRoles").addEventListener("click", () => openRoles(false));
$("overRoles").addEventListener("click", () => openRoles(false));
$("undo").addEventListener("click", () => {
  if (!snaps.length) return;
  const v = g.v; g = JSON.parse(snaps.pop()); g.v = v + 1;
  S.set("game", g); S.set("snaps", snaps); publishAll(); render();
});

/* ---------- hold-to-see card ---------- */
const f = $("flip");
function reveal(e) { e.preventDefault(); f.classList.add("on"); $("faceOff").hidden = true; $("faceOn").hidden = false; }
function hide() { f.classList.remove("on"); $("faceOff").hidden = false; $("faceOn").hidden = true; }
f.addEventListener("pointerdown", reveal);
["pointerup", "pointerleave", "pointercancel", "blur"].forEach(t => f.addEventListener(t, hide));
f.addEventListener("keydown", e => { if (e.key === " " || e.key === "Enter") reveal(e); });
f.addEventListener("keyup", hide);
f.addEventListener("contextmenu", e => e.preventDefault());

/* guesses */
$("guessGo").addEventListener("click", () => {
  const t = $("guessIn").value.trim(); if (!t) return;
  const target = st.cur.pending;
  if (ses.mode === "host") hostDo(() => G.guess(g, target, t));
  else { myGuess = t; playerTick(); render(); }
});
$("guessSkip").addEventListener("click", () => {
  const who = nameOf(st.cur.pending);
  confirmBox(`Skip ${who}'s guess?`, "Use this if their phone died or they gave up. The game carries on.", "Skip guess", () => hostDo(() => G.guess(g, st.cur.pending, null)));
});

/* ---------- rendering ---------- */
const TAG = { civ: '<span class="tag t-civ">Civilian</span>', uc: '<span class="tag t-uc">Undercover</span>', mw: '<span class="tag t-mw">Mr. White</span>' };
const nameOf = id => { const p = st && st.players.find(x => x.id === id); return p ? p.name : "?"; };
const initial = n => esc((n || "?").trim().charAt(0).toUpperCase());

function render() {
  if (view === "home") return renderHome();
  if (view !== "game" || !ses) return;
  const host = ses.mode === "host";
  $("gCode").textContent = ses.code;
  $("quit").textContent = host ? "End game for everyone" : "Leave game";
  const kicked = !host && st && st.kicked && st.kicked.includes(ses.id);
  const ended = st && st.phase === "ended";
  $("gKicked").hidden = !kicked; $("gEnded").hidden = !(ended && !host);
  const phase = kicked || ended ? "x" : st ? st.phase : "wait";
  $("gLobby").hidden = !(phase === "lobby" || phase === "wait");
  $("gPlay").hidden = !(phase === "play" || phase === "over");
  $("gScores").hidden = !(st && st.history && st.history.length) || kicked;
  if (phase === "lobby" || phase === "wait") renderLobby(host);
  if (phase === "play" || phase === "over") renderRound(host);
  if (st && st.history && st.history.length) renderScores();
}

function renderLobby(host) {
  $("lbCode").textContent = ses.code;
  if (!st) {
    $("lbCount").textContent = "Finding the game…";
    $("lbList").innerHTML = "";
    $("lbSettings").textContent = "";
    $("lbWait").textContent = Date.now() - joinedAt > 9000 ? `Still looking for game ${ses.code}. Check the code with the host, and that their phone has the game open.` : "Connecting to the host's phone.";
    $("lbHost").hidden = true; return;
  }
  const s = st.settings, ps = st.players.filter(p => !p.left);
  $("lbSettings").textContent = `${G.LEVEL_NAMES[s.lv]} words · ${s.u} Undercover${s.u === 1 ? "" : "s"} · ${s.w} Mr. White${s.w === 1 ? "" : "s"}`;
  $("lbCount").textContent = `${ps.length} player${ps.length === 1 ? "" : "s"} in`;
  $("lbList").innerHTML = ps.map(p => `<li class="pl"><span class="av">${initial(p.name)}</span><span class="nm">${esc(p.name)}${p.id === ses.id ? " (you)" : ""}${p.host ? "<small>Host</small>" : ""}</span>${host && !p.host ? `<button class="x" data-kick="${esc(p.id)}" aria-label="Remove ${esc(p.name)}">×</button>` : ""}</li>`).join("");
  $("lbList").querySelectorAll("[data-kick]").forEach(b => b.onclick = () => confirmBox(`Remove ${nameOf(b.dataset.kick)}?`, "Use this for duplicates or someone who joined by mistake.", "Remove", () => hostDo(() => G.kick(g, b.dataset.kick), false)));
  $("lbHost").hidden = !host;
  $("lbWait").textContent = host ? (ps.length < 3 ? "Share the code. You need at least 3 players." : "Everyone in? Start when ready.") : "You're in! Waiting for the host to start…";
}

function renderRound(host) {
  const c = st.cur, me = st.players.find(p => p.id === ses.id), over = st.phase === "over";
  $("gRound").textContent = `${G.LEVEL_NAMES[c.lv]} · Round ${c.n}`;
  $("gMe").textContent = me ? me.name : "";
  // winner
  $("gWin").hidden = !over;
  if (over) {
    $("gWinT").textContent = c.winner.label;
    $("gWords").textContent = `Civilians' word: ${c.words.civ} · Undercover word: ${c.words.uc}`;
  }
  // my card
  const inRound = me && me.inRound && priv && !priv.none && priv.round === c.n;
  f.hidden = !inRound;
  if (inRound) {
    f.classList.toggle("mw", !!priv.mw);
    $("wLbl").textContent = priv.mw ? "You are" : "Your word";
    $("wTxt").textContent = priv.mw ? "Mr. White" : priv.word;
    $("wHint").textContent = priv.mw ? "You have no word. Listen to the clues and blend in." : "Give clues without saying it. Someone may have a different word…";
  }
  // note line
  let note = "";
  if (me && !me.inRound) note = "You joined mid-round. You'll get a card next round.";
  else if (me && me.inRound && !priv) note = "Getting your card…";
  else if (!over && c.starter) note = `${c.starter === ses.id ? "You give" : nameOf(c.starter) + " gives"} the first clue, then go clockwise.`;
  if (me && me.inRound && me.alive === false && !over) note = `You're out. You were ${me.role === "civ" ? "a Civilian" : me.role === "uc" ? "an Undercover" : "Mr. White"}.` + (c.pending === ses.id ? "" : " Keep watching!");
  $("gNote").hidden = !note; $("gNote").textContent = note;
  // pending guess
  const pend = !over && c.pending;
  $("gGuess").hidden = !pend;
  if (pend) {
    const mine = c.pending === ses.id, role = (st.players.find(p => p.id === c.pending) || {}).role;
    const rn = role === "uc" ? "Undercover" : "Mr. White";
    $("gGuessT").textContent = mine ? `You were ${rn}! Guess the civilians' word` : `${nameOf(c.pending)} was ${rn}!`;
    const sent = mine && myGuess != null;
    $("gGuessP").textContent = mine ? (sent ? `Sent “${myGuess}”. Waiting for the host's phone…` : "Get it right and you win the round.") : host ? `Waiting for their guess on their phone. If their phone isn't working, type their guess here.` : "They're typing one guess at the civilians' word…";
    $("gGuessForm").hidden = !(mine || host) || sent;
    $("guessSkip").hidden = !host || mine;
    $("guessGo").textContent = mine ? "Submit guess" : "Submit their guess";
  } else $("guessIn").value = "";
  // players
  $("plTitle").textContent = over ? "Who was who" : "Players";
  $("plHint").textContent = !over && host ? (pend ? "Votes pause until the guess is in." : "After each vote, tap Out next to that player.") : "";
  const ps = st.players.filter(p => p.inRound || (!p.left && !over));
  $("plList").innerHTML = ps.map(p => {
    const out = p.inRound && p.alive === false, canOut = host && !over && !pend && p.inRound && p.alive;
    const isSure = sure.id === p.id && Date.now() - sure.t < 3000;
    const winner = over && c.winner.ids.includes(p.id);
    const sub = !p.inRound ? "Joins next round" : winner ? "Winner · +" + G.POINTS[p.role] : out ? (c.out.indexOf(p.id) + 1 === c.out.length && !over ? "Just voted out" : "Voted out") : p.left ? "Left the game" : "";
    return `<li class="pl${out && !over ? " out" : ""}"><span class="av">${initial(p.name)}</span><span class="nm">${esc(p.name)}${p.id === ses.id ? " (you)" : ""}${sub ? `<small>${esc(sub)}</small>` : ""}</span>${p.role ? TAG[p.role] || "" : ""}${canOut ? `<button class="act${isSure ? " sure" : ""}" data-out="${esc(p.id)}">${isSure ? "Sure?" : "Out"}</button>` : ""}</li>`;
  }).join("");
  $("plList").querySelectorAll("[data-out]").forEach(b => b.onclick = () => {
    const id = b.dataset.out;
    if (sure.id !== id || Date.now() - sure.t >= 3000) { sure = { id, t: Date.now() }; render(); setTimeout(render, 3100); return; }
    sure = { id: null, t: 0 }; hostDo(() => G.eliminate(g, id));
  });
  $("hostPlay").hidden = !host || !snaps.length;
  $("hostOver").hidden = !host || !over;
  $("waitNext").hidden = host || !over;
}

function renderScores() {
  const rows = Object.entries(st.scores).map(([id, pts]) => ({ name: nameOf(id), pts, me: id === ses.id })).sort((a, b) => b.pts - a.pts);
  $("scoreList").innerHTML = rows.map(r => `<div class="score"><span>${esc(r.name)}${r.me ? " (you)" : ""}</span><b>${r.pts}</b></div>`).join("") || '<p class="muted">No points yet.</p>';
  $("histList").innerHTML = roundsHtml(st.history);
}
function roundsHtml(h) {
  return h.slice().reverse().map(r => `<li><b>Round ${r.n} · ${esc(G.LEVEL_NAMES[r.lv])}: ${esc(r.label)}</b>Words: ${esc(r.civ)} (civilians) / ${esc(r.uc)} (undercover)<br>Voted out: ${r.out.length ? r.out.map(o => `${esc(o.name)} (${esc(G.ROLE_NAMES[o.role])})`).join(", ") : "nobody"}<br><span class="muted">Impostors: ${r.roles.filter(x => x.role !== "civ").map(x => `${esc(x.name)} (${esc(G.ROLE_NAMES[x.role])})`).join(", ")}</span></li>`).join("");
}

function renderHome() {
  if (window.UCOFF) UCOFF.home();
  $("resume").hidden = !ses;
  if (ses) {
    $("resTitle").textContent = `Game ${ses.code} is still on`;
    $("resSub").textContent = ses.mode === "host" ? `You're hosting as ${ses.name}. Friends stay connected while you're here.` : `You're playing as ${ses.name}.`;
  }
  const last = S.get("last", null);
  $("last").hidden = !last;
  if (last) {
    $("lastSub").textContent = `Game ${last.code} · ${new Date(last.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })} · ${last.rounds.length} round${last.rounds.length === 1 ? "" : "s"}`;
    $("lastScores").innerHTML = last.scores.map((r, i) => `<li class="score"><span>${i + 1}. ${esc(r.name)}</span><b>${r.pts}</b></li>`).join("");
    $("lastRounds").innerHTML = roundsHtml(last.rounds);
  }
}

window.UC = { show, S, esc, rolesEditor, confirmBox, roundsHtml, TAG, initial, pairsFor, quit, hasSession: () => !!ses, archiveRaw: v => S.set("last", v) };
/* ---------- start-up ---------- */
if (ses) {
  if (ses.mode === "host") { snaps = S.get("snaps", []); st = G.publicState(g); priv = G.privateFor(g, ses.id); hostConnect(); }
  else playerConnect();
  show("game");
} else if (/^[A-Z]{4}$/.test((qs.get("join") || "").toUpperCase())) openJoin(qs.get("join").toUpperCase());
else show("home");
}
