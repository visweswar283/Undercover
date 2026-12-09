/* Offline mode: no network at all. The 7-letter code carries the game settings and a seed,
   so every phone works out the same roles and words for each round by itself.
   Clues and votes happen in a Bluetooth chat app (e.g. Bitchat); the host's phone keeps score. */
{
const G = window.UCG, U = window.UC, $ = id => document.getElementById(id), S = U.S, esc = U.esc;
const ROLE_A = { civ: "a Civilian", uc: "an Undercover", mw: "Mr. White" };

/* ---------- install / offline readiness ---------- */
const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function readyText(saved) {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
  if (!("serviceWorker" in navigator)) return "This browser can't save the game for offline use.";
  if (!saved) return "Open this page once with internet so it saves for offline play.";
  if (standalone) return "Saved on this phone. Works in airplane mode.";
  return ios ? "Saved for offline. Best: tap Share → Add to Home Screen, then open it from the icon once while you still have internet."
             : "Saved for offline. Best: browser menu → Add to Home screen / Install app.";
}
$("offReady").textContent = readyText(false);
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  navigator.serviceWorker.register("sw.js").then(() => navigator.serviceWorker.ready)
    .then(() => caches.keys()).then(ks => { $("offReady").textContent = readyText(ks.some(k => k.startsWith("ucmw-"))); })
    .catch(() => {});
}

/* ---------- state ---------- */
let os = S.get("off_session", null);    // {mode:"host"} | {mode:"player", code, seat, round}
let H = os && os.mode === "host" ? S.get("off_game", null) : null; // {o, g, snaps}
if (os && os.mode === "host" && !H) { os = null; S.del("off_session"); }
let sure = { id: null, t: 0 }, lastMsg = S.get("off_msg", "");
const pairs = lv => U.pairsFor(lv);
const save = () => { S.set("off_session", os); if (H) S.set("off_game", H); };

/* ---------- hold-to-see cards ---------- */
function bindHold(btn) {
  const on = e => { e.preventDefault(); btn.classList.add("on"); btn.querySelector(".off").hidden = true; btn.querySelector(".on").hidden = false; };
  const off = () => { btn.classList.remove("on"); btn.querySelector(".off").hidden = false; btn.querySelector(".on").hidden = true; };
  btn.addEventListener("pointerdown", on);
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(t => btn.addEventListener(t, off));
  btn.addEventListener("keydown", e => { if (e.key === " " || e.key === "Enter") on(e); });
  btn.addEventListener("keyup", off); btn.addEventListener("contextmenu", e => e.preventDefault());
}
function fillCard(btn, role, word) {
  btn.classList.toggle("mw", role === "mw");
  btn.querySelector(".lbl").textContent = role === "mw" ? "You are" : "Your word";
  btn.querySelector(".word").textContent = role === "mw" ? "Mr. White" : word;
  btn.querySelector(".hint").textContent = role === "mw" ? "You have no word. Read the clues and blend in." : "Give clues without saying it. Someone may have a different word…";
}
bindHold($("opFlip")); bindHold($("otFlip"));

/* ---------- copy to clipboard ---------- */
async function copy(text, btn, label) {
  try { await navigator.clipboard.writeText(text); btn.textContent = "Copied. Paste it in the chat"; }
  catch (e) { btn.textContent = "Select the text above and copy it"; }
  setTimeout(() => { btn.textContent = label; }, 2500);
}

/* ---------- home ---------- */
function home() {
  $("offResume").hidden = !os;
  if (os) $("offResT").textContent = os.mode === "host" ? `You're hosting offline game ${H.o.code}` : `Offline game ${os.code}, you're number ${os.seat}`;
}
window.UCOFF = { home };
$("offResGo").addEventListener("click", () => open());
function open() { if (!os) return; if (os.mode === "host") { U.show("otrack"); renderTrack(); } else { U.show("oplay"); renderPlay(); } }
function endOffline(then) {
  if (!os) return then();
  U.confirmBox(os.mode === "host" ? "End your offline game?" : "Leave this offline game?",
    os.mode === "host" ? "Scores and rounds are saved under Last game." : "You can join again with the code.",
    os.mode === "host" ? "End game" : "Leave", () => {
      if (os.mode === "host" && H.g.history.length) {
        const names = Object.fromEntries(H.g.players.map(p => [p.id, p.name]));
        U.archiveRaw({ code: H.o.code, at: Date.now(), rounds: H.g.history, scores: Object.entries(H.g.scores).map(([id, pts]) => ({ name: names[id], pts })).sort((a, b) => b.pts - a.pts) });
      }
      os = null; H = null; S.del("off_session"); S.del("off_game"); then();
    });
}

/* ---------- host setup ---------- */
const cfg = Object.assign({ n: 5, u: 1, w: 1, lv: 0, ucGuess: true, names: [] }, S.get("off_setup", {}));
function drawSetup() {
  $("oN").textContent = cfg.n;
  U.rolesEditor($("oRoles"), cfg, cfg.n, check);
  const box = $("oNames"); const prev = [...box.querySelectorAll("input")].map(i => i.value);
  if (prev.length) cfg.names = prev;
  box.className = "names";
  box.innerHTML = Array.from({ length: cfg.n }, (_, i) => `<input class="txt" data-i="${i}" maxlength="20" placeholder="${i ? "Player " + (i + 1) : "You"}" aria-label="Name for number ${i + 1}" value="${esc(cfg.names[i] || (i === 0 ? S.get("name", "") : ""))}">`).join("");
  check();
}
function check() {
  const ok = G.validRoles(cfg.n, cfg.u, cfg.w);
  $("oWarn").textContent = ok ? "" : cfg.u + cfg.w < 1 ? "Add at least one Undercover or Mr. White." : "Too many impostors for this many players: civilians must outnumber them.";
  $("oCreate").disabled = !ok; S.set("off_setup", cfg);
}
$("oNm").addEventListener("click", () => { cfg.n = Math.max(3, cfg.n - 1); drawSetup(); });
$("oNp").addEventListener("click", () => { cfg.n = Math.min(20, cfg.n + 1); drawSetup(); });
$("goOffHost").addEventListener("click", () => endOffline(() => { drawSetup(); U.show("ohost"); }));
$("oCreate").addEventListener("click", () => {
  const names = [...$("oNames").querySelectorAll("input")].map((x, i) => G.cleanName(x.value) || (i ? "Player " + (i + 1) : "Host"));
  cfg.names = names; S.set("off_setup", cfg); if (names[0] !== "Host") S.set("name", names[0]);
  const o = { n: cfg.n, u: cfg.u, w: cfg.w, lv: cfg.lv, ucGuess: cfg.ucGuess }; o.code = G.offlineCode(o);
  const g = G.newGame({ code: o.code, hostId: "s1", hostName: names[0], u: o.u, w: o.w, lv: o.lv, ucGuess: o.ucGuess });
  for (let i = 2; i <= o.n; i++) G.addPlayer(g, "s" + i, names[i - 1]);
  H = { o, g, snaps: [] }; os = { mode: "host" }; save();
  lastMsg = invite(); U.show("otrack"); renderTrack();
});

/* ---------- host tracker ---------- */
const g = () => H.g;
const nm = id => (g().players.find(p => p.id === id) || {}).name || "?";
const num = id => +id.slice(1);
function invite() {
  const o = H.o;
  return `Undercover & Mr. White (offline)\nCode: ${o.code}\nOpen the game → Join offline game → enter the code → pick your number:\n` +
    g().players.map(p => `${num(p.id)}  ${p.name}`).join("\n") +
    `\n${G.LEVEL_NAMES[o.lv]} words · ${o.u} Undercover${o.u === 1 ? "" : "s"} · ${o.w} Mr. White${o.w === 1 ? "" : "s"}`;
}
function act(fn, undoable = true) {
  const before = JSON.stringify(H.g);
  if (!fn()) return false;
  if (undoable) { H.snaps.push(before); if (H.snaps.length > 40) H.snaps.shift(); }
  save(); renderTrack(); return true;
}
function startRound() {
  const o = H.o, n = g().round + 1, d = G.offlineDeal(o, n, pairs(o.lv).length);
  let pair = pairs(o.lv)[d.idx].slice(); if (d.swap) pair.reverse();
  const roles = {}; d.roles.forEach((r, i) => { roles["s" + (i + 1)] = r; });
  if (act(() => G.startRound(g(), pair, { roles, starter: "s" + d.starter }), false)) {
    H.snaps = []; save();
    lastMsg = `Round ${n} starting. On your phone, check it says Round ${n} (tap Next round if not).\nClue order: ${d.order.map(s => nm("s" + s)).join(" → ")}`;
    renderTrack();
  }
}
$("otStart").addEventListener("click", startRound);
$("otCopyInvite").addEventListener("click", () => copy(invite(), $("otCopyInvite"), "Copy invite for the chat"));
$("otCopy").addEventListener("click", () => copy(lastMsg, $("otCopy"), "Copy message"));
$("otEdit").addEventListener("click", () => U.confirmBox("Make a new code?", "Changing players or roles makes a new code. Everyone will need to join again with it.", "Change", () => {
  cfg.n = H.o.n; cfg.u = H.o.u; cfg.w = H.o.w; cfg.lv = H.o.lv; cfg.ucGuess = H.o.ucGuess; cfg.names = H.g.players.map(p => p.name);
  os = null; H = null; S.del("off_session"); S.del("off_game"); $("oNames").innerHTML = ""; drawSetup(); U.show("ohost");
}));
$("otUndo").addEventListener("click", () => {
  if (!H.snaps.length) return; H.g = JSON.parse(H.snaps.pop()); save();
  lastMsg = "Correction: the last vote was undone."; renderTrack();
});
$("otEnd").addEventListener("click", () => endOffline(() => U.show("home")));
function guessed(text) {
  const c = g().cur, id = c.pending, role = c.roles[id];
  act(() => G.guess(g(), id, text));
  const after = g().cur;
  lastMsg = text == null ? `${nm(id)} didn't guess. The game goes on.` :
    after.winner && after.winner.ids.includes(id) ? `${nm(id)} guessed "${text}" — correct! ${after.winner.label}\n${result()}` :
    `${nm(id)} guessed "${text}" — wrong.` + (after.winner ? `\n${after.winner.label}\n${result()}` : " The game goes on. Next clue round!");
  renderTrack();
}
$("otGuessGo").addEventListener("click", () => { const t = $("otGuessIn").value.trim(); if (t) { $("otGuessIn").value = ""; guessed(t); } });
$("otGuessSkip").addEventListener("click", () => guessed(null));
function result() {
  const c = g().cur;
  return `Words: ${c.civ} (civilians) / ${c.uc} (undercover)\n` +
    Object.keys(c.roles).filter(id => c.roles[id] !== "civ").map(id => `${nm(id)} was ${ROLE_A[c.roles[id]]}`).join("\n") +
    `\nScores: ` + Object.entries(g().scores).sort((a, b) => b[1] - a[1]).map(([id, p]) => `${nm(id)} ${p}`).join(", ");
}
function vote(id) {
  if (!act(() => G.eliminate(g(), id))) return;
  const c = g().cur, r = c.roles[id];
  lastMsg = `${nm(id)} is out. ${nm(id)} was ${ROLE_A[r]}.` +
    (c.pending === id ? ` ${nm(id)}, post ONE guess for the civilians' word.` : c.winner ? `\n${c.winner.label}\n${result()}` : " Next clue round!");
  renderTrack();
}

function renderTrack() {
  if (!H) return;
  const gg = g(), c = gg.cur, phase = gg.phase, o = H.o;
  $("otCode").textContent = o.code; $("otBig").textContent = o.code;
  $("otInvite").hidden = gg.round > 0;
  $("otRound").textContent = gg.round ? `${G.LEVEL_NAMES[o.lv]} · Round ${gg.round}` : "";
  if (!lastMsg) lastMsg = invite();
  $("otMsg").textContent = lastMsg; S.set("off_msg", lastMsg);
  const playing = phase === "play" || phase === "over";
  $("otFlip").hidden = !playing;
  if (playing) { const p = G.privateFor(gg, "s1"); fillCard($("otFlip"), p.mw ? "mw" : "x", p.word); }
  $("otWin").hidden = phase !== "over";
  if (phase === "over") { $("otWinT").textContent = c.winner.label; $("otWords").textContent = `Civilians' word: ${c.civ} · Undercover word: ${c.uc}`; }
  const pend = phase === "play" && c.pending;
  $("otGuess").hidden = !pend;
  if (pend) $("otGuessT").textContent = `${nm(c.pending)} was ${ROLE_A[c.roles[c.pending]]}!`;
  $("otPlTitle").textContent = phase === "over" ? "Who was who" : "Players";
  $("otHint").textContent = phase === "play" ? (pend ? "Votes pause until the guess is in." : `Clue order: ${orderNames().join(" → ")}. After the vote in the chat, tap Out.`) : phase === "lobby" ? "Copy the invite, paste it in your chat, then start when everyone has their card open." : "";
  $("otList").innerHTML = gg.players.map(p => {
    const inR = c && c.roles[p.id] && phase !== "lobby", out = inR && !c.alive[p.id];
    const reveal = inR && (out || phase === "over") ? U.TAG[c.roles[p.id]] : "";
    const win = phase === "over" && c.winner.ids.includes(p.id);
    const canOut = phase === "play" && !pend && inR && c.alive[p.id];
    const isSure = sure.id === p.id && Date.now() - sure.t < 3000;
    const sub = win ? "Winner · +" + G.POINTS[c.roles[p.id]] : out ? "Voted out" : "";
    return `<li class="pl${out && phase === "play" ? " out" : ""}"><span class="av">${num(p.id)}</span><span class="nm">${esc(p.name)}${p.id === "s1" ? " (you)" : ""}${sub ? `<small>${sub}</small>` : ""}</span>${reveal}${canOut ? `<button class="act${isSure ? " sure" : ""}" data-out="${p.id}">${isSure ? "Sure?" : "Out"}</button>` : ""}</li>`;
  }).join("");
  $("otList").querySelectorAll("[data-out]").forEach(b => b.onclick = () => {
    const id = b.dataset.out;
    if (sure.id !== id || Date.now() - sure.t >= 3000) { sure = { id, t: Date.now() }; renderTrack(); setTimeout(renderTrack, 3100); return; }
    sure = { id: null, t: 0 }; vote(id);
  });
  $("otUndo").hidden = !H.snaps.length;
  $("otStart").hidden = phase === "play";
  $("otStart").textContent = gg.round ? `Start round ${gg.round + 1} (new words)` : "Start round 1";
  $("otScores").hidden = !gg.history.length;
  if (gg.history.length) {
    $("otScoreList").innerHTML = Object.entries(gg.scores).sort((a, b) => b[1] - a[1]).map(([id, pts]) => `<div class="score"><span>${esc(nm(id))}</span><b>${pts}</b></div>`).join("");
    $("otHist").innerHTML = U.roundsHtml(gg.history);
  }
}
function orderNames() { const d = G.offlineDeal(H.o, g().round, pairs(H.o.lv).length); return d.order.map(s => nm("s" + s)); }

/* ---------- player ---------- */
$("goOffJoin").addEventListener("click", () => endOffline(() => { $("oCodeIn").value = ""; $("oSeatBox").hidden = true; $("oJoinWarn").textContent = ""; U.show("ojoin"); $("oCodeIn").focus(); }));
$("oCodeIn").addEventListener("input", () => {
  const raw = $("oCodeIn").value.toUpperCase().replace(/[^A-Z]/g, "");
  $("oCodeIn").value = raw;
  const o = G.parseOffline(raw);
  $("oJoinWarn").textContent = raw.length >= 7 && !o ? "That code doesn't look right. Copy it again from the chat." : raw.length === 4 ? "That's an online code. Use Join a game instead (needs internet)." : "";
  $("oSeatBox").hidden = !o;
  if (o) {
    $("oSeats").innerHTML = Array.from({ length: o.n }, (_, i) => `<button class="seat" data-s="${i + 1}">${i + 1}</button>`).join("");
    $("oSeats").querySelectorAll(".seat").forEach(b => b.onclick = () => { os = { mode: "player", code: o.code, seat: +b.dataset.s, round: 1 }; save(); U.show("oplay"); renderPlay(); });
  }
});
$("opNext").addEventListener("click", () => { os.round++; save(); renderPlay(); });
$("opPrev").addEventListener("click", () => { os.round = Math.max(1, os.round - 1); save(); renderPlay(); });
$("opLeave").addEventListener("click", () => endOffline(() => U.show("home")));
function renderPlay() {
  const o = G.parseOffline(os.code); if (!o) return;
  const d = G.offlineDeal(o, os.round, pairs(o.lv).length), role = d.roles[os.seat - 1];
  let pair = pairs(o.lv)[d.idx].slice(); if (d.swap) pair.reverse();
  $("opCode").textContent = o.code; $("opSeat").textContent = "Number " + os.seat;
  $("opRound").textContent = `${G.LEVEL_NAMES[o.lv]} · Round ${os.round}`;
  $("opPrev").disabled = os.round <= 1; $("opPrev").style.opacity = os.round <= 1 ? .4 : 1;
  fillCard($("opFlip"), role, role === "uc" ? pair[1] : pair[0]);
  $("opOrder").innerHTML = d.order.map((s, i) => `<span class="${s === os.seat ? "me" : ""}">${i + 1}. No. ${s}${s === os.seat ? " (you)" : ""}</span>`).join("");
}

/* ---------- start-up ---------- */
if (os && !U.hasSession()) open();
}
