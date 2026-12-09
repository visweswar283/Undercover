/* Game rules for Undercover & Mr. White. Pure functions on a plain game object (g),
   so the host's phone can save it, and tests can run it in Node. */
(function (root) {
  const LEVELS = ["easy", "medium", "hard"];
  const LEVEL_NAMES = ["Easy", "Medium", "Hard"];
  const POINTS = { civ: 2, uc: 10, mw: 6 };
  const ROLE_NAMES = { civ: "Civilian", uc: "Undercover", mw: "Mr. White" };

  function rnd(n) {
    if (root.crypto && root.crypto.getRandomValues) {
      const a = new Uint32Array(1); root.crypto.getRandomValues(a); return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function norm(s) { return String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, ""); }
  function cleanName(s) { return String(s || "").replace(/\s+/g, " ").trim().slice(0, 20); }

  function validRoles(n, u, w) { const imp = u + w, civ = n - imp; return n >= 3 && imp >= 1 && civ >= 2 && civ > imp; }
  /* Closest valid mix for n players, removing Mr. Whites first, then Undercovers. */
  function suggestRoles(n, u, w) {
    if (n < 3) return null;
    let a = u, b = w;
    while (!validRoles(n, a, b) && a + b > 1) { if (b > 0 && b >= a) b--; else if (a > 0) a--; else b--; }
    if (a + b === 0) a = 1;
    return validRoles(n, a, b) ? { u: a, w: b } : null;
  }

  /* Random pair index not used before at this level. used: array of indices (mutated). */
  function pickPair(count, used) {
    if (used.length >= count) used.length = 0;
    const free = []; for (let i = 0; i < count; i++) if (!used.includes(i)) free.push(i);
    const idx = free[rnd(free.length)]; used.push(idx); return idx;
  }

  function newGame(o) {
    return {
      code: o.code, v: 1, hostId: o.hostId, created: o.now || Date.now(),
      settings: { u: o.u, w: o.w, lv: o.lv, ucGuess: !!o.ucGuess },
      phase: "lobby", round: 0, cur: null, scores: {}, history: [], kicked: [],
      players: [{ id: o.hostId, name: cleanName(o.hostName) || "Host", host: true }]
    };
  }
  const bump = g => { g.v++; return true; };
  const player = (g, id) => g.players.find(p => p.id === id);
  const activePlayers = g => g.players.filter(p => !p.left);

  function addPlayer(g, id, name) {
    if (!id || g.kicked.includes(id) || g.phase === "ended") return false;
    name = cleanName(name) || "Player";
    const p = player(g, id);
    if (p) { if (p.name === name && !p.left) return false; p.name = name; p.left = false; return bump(g); }
    if (g.players.length >= 30) return false;
    g.players.push({ id, name }); return bump(g);
  }
  function kick(g, id) {
    if (id === g.hostId || !player(g, id)) return false;
    if (g.phase === "play" && g.cur.roles[id]) return false; // can't remove mid-round; vote them out instead
    g.players = g.players.filter(p => p.id !== id); g.kicked.push(id); return bump(g);
  }
  function leave(g, id) {
    const p = player(g, id); if (!p || p.host) return false;
    if (g.phase !== "play" || !g.cur.roles[id]) { g.players = g.players.filter(x => x.id !== id); return bump(g); }
    if (p.left) return false; p.left = true; return bump(g); // stays in this round, dropped next round
  }

  /* pair: [civWord, ucWord]. Returns false if the role mix doesn't fit the players present. */
  function startRound(g, pair, preset) {
    if (g.phase === "play" || g.phase === "ended") return false;
    g.players = g.players.filter(p => !p.left);
    const ids = g.players.map(p => p.id), { u, w } = g.settings;
    if (!validRoles(ids.length, u, w)) return false;
    const roles = []; for (let i = 0; i < w; i++) roles.push("mw"); for (let i = 0; i < u; i++) roles.push("uc");
    while (roles.length < ids.length) roles.push("civ");
    shuffle(roles);
    const map = {}, alive = {}; ids.forEach((id, i) => { map[id] = roles[i]; alive[id] = true; });
    if (preset) Object.assign(map, preset.roles);
    const canStart = ids.filter(id => map[id] !== "mw");
    g.round++;
    g.cur = { n: g.round, lv: g.settings.lv, civ: pair[0], uc: pair[1], roles: map, alive, out: [], starter: preset ? preset.starter : canStart[rnd(canStart.length)], pending: null, guesses: [], winner: null };
    g.phase = "play"; return bump(g);
  }

  function eliminate(g, id) {
    const c = g.cur; if (g.phase !== "play" || c.pending || !c.alive[id]) return false;
    c.alive[id] = false; c.out.push(id);
    const r = c.roles[id];
    if (r === "mw" || (r === "uc" && g.settings.ucGuess)) c.pending = id; else check(g);
    return bump(g);
  }
  /* text === null means the guess was skipped. */
  function guess(g, id, text) {
    const c = g.cur; if (g.phase !== "play" || c.pending !== id) return false;
    const ok = text != null && norm(text) !== "" && norm(text) === norm(c.civ);
    c.guesses.push({ id, text: text == null ? "" : String(text).slice(0, 40), ok }); c.pending = null;
    if (ok) finish(g, [c.roles[id]], id); else check(g);
    return bump(g);
  }
  function check(g) {
    const c = g.cur, alive = Object.keys(c.roles).filter(id => c.alive[id]);
    const imps = alive.filter(id => c.roles[id] !== "civ"), civs = alive.length - imps.length;
    if (!imps.length) return finish(g, ["civ"]);
    if (civs <= 1) return finish(g, [...new Set(imps.map(id => c.roles[id]))].sort());
  }
  function label(c, teams, byGuess) {
    const count = r => Object.values(c.roles).filter(x => x === r).length;
    const nm = r => r === "civ" ? "Civilians" : r === "uc" ? (count("uc") > 1 ? "Undercovers" : "Undercover") : (count("mw") > 1 ? "Mr. Whites" : "Mr. White");
    if (teams.length > 1) return "Undercover & Mr. White win!";
    const t = teams[0], n = nm(t);
    if (byGuess) return n + (count(t) > 1 ? " win" : " wins") + " by guessing the word!";
    return n + (t === "civ" || count(t) > 1 ? " win!" : " wins!");
  }
  function finish(g, teams, guesser) {
    const c = g.cur;
    const ids = Object.keys(c.roles).filter(id => teams.includes(c.roles[id]));
    ids.forEach(id => { g.scores[id] = (g.scores[id] || 0) + POINTS[c.roles[id]]; });
    c.winner = { teams, ids, label: label(c, teams, !!guesser) };
    g.phase = "over";
    const nameOf = id => (player(g, id) || {}).name || "?";
    g.history.push({
      n: c.n, lv: c.lv, civ: c.civ, uc: c.uc, label: c.winner.label,
      winners: ids.map(nameOf),
      roles: Object.keys(c.roles).map(id => ({ name: nameOf(id), role: c.roles[id] })),
      out: c.out.map(id => ({ name: nameOf(id), role: c.roles[id] }))
    });
    if (g.history.length > 50) g.history.shift();
  }
  function setRoles(g, u, w) { if (g.phase === "play") return false; g.settings.u = u; g.settings.w = w; return bump(g); }
  function endGame(g) { g.phase = "ended"; return bump(g); }

  /* What every phone may see: roles only for players who are out, words only after the round. */
  function publicState(g) {
    const c = g.cur, over = g.phase === "over" || g.phase === "ended";
    return {
      code: g.code, v: g.v, phase: g.phase, round: g.round, hostId: g.hostId,
      settings: g.settings, scores: g.scores, history: g.history, kicked: g.kicked,
      players: g.players.map(p => {
        const inRound = !!(c && c.roles[p.id]) && g.phase !== "lobby";
        const o = { id: p.id, name: p.name, host: !!p.host, left: !!p.left, inRound };
        if (inRound) { o.alive = !!c.alive[p.id]; if (!o.alive || over) o.role = c.roles[p.id]; }
        return o;
      }),
      cur: c && g.phase !== "lobby" ? {
        n: c.n, lv: c.lv, starter: c.starter, pending: c.pending, out: c.out, guesses: c.guesses, winner: c.winner,
        words: over ? { civ: c.civ, uc: c.uc } : null
      } : null
    };
  }
  /* Only for one player's phone: their word (the Undercover is not told they are the Undercover). */
  function privateFor(g, id) {
    const c = g.cur; if (!c || !c.roles[id]) return { round: g.round, none: true };
    const r = c.roles[id];
    return { round: c.n, mw: r === "mw", word: r === "mw" ? null : (r === "uc" ? c.uc : c.civ) };
  }

  /* ---- Offline games: every phone derives the same deal from a 7-letter code, no network. ----
     Code letters: [players-3][undercovers][mr whites][level*2+ucGuess][seed x3] */
  const AL = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  function hash(s) { let h = 1779033703 ^ s.length; for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = h << 13 | h >>> 19; } return h >>> 0; }
  function seeded(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function shuffleWith(a, r) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function offlineCode(o) {
    let s = AL[o.n - 3] + AL[o.u] + AL[o.w] + AL[o.lv * 2 + (o.ucGuess ? 1 : 0)];
    for (let i = 0; i < 3; i++) s += AL[rnd(24)];
    return s;
  }
  function parseOffline(code) {
    code = String(code || "").toUpperCase().replace(/[^A-Z]/g, "");
    if (code.length !== 7 || [...code].some(c => !AL.includes(c))) return null;
    const n = AL.indexOf(code[0]) + 3, u = AL.indexOf(code[1]), w = AL.indexOf(code[2]), x = AL.indexOf(code[3]);
    if (n > 20 || u > 9 || w > 9 || x > 5 || !validRoles(n, u, w)) return null;
    return { code, n, u, w, lv: x >> 1, ucGuess: !!(x & 1) };
  }
  /* seats are 1..n. Words don't repeat within a game (seeded order through the level's pairs). */
  function offlineDeal(o, round, pairCount) {
    const perm = shuffleWith([...Array(pairCount).keys()], seeded(hash(o.code)));
    const r = seeded(hash(o.code + "#" + round));
    const idx = perm[(round - 1) % pairCount], swap = r() < .5;
    const roles = []; for (let i = 0; i < o.w; i++) roles.push("mw"); for (let i = 0; i < o.u; i++) roles.push("uc");
    while (roles.length < o.n) roles.push("civ");
    shuffleWith(roles, r);
    const ok = roles.map((x, i) => x === "mw" ? 0 : i + 1).filter(Boolean);
    const starter = ok[Math.floor(r() * ok.length)];
    const order = []; for (let i = 0; i < o.n; i++) order.push((starter - 1 + i) % o.n + 1);
    return { roles, idx, swap, starter, order };
  }

  root.UCG = { offlineCode, parseOffline, offlineDeal, LEVELS, LEVEL_NAMES, POINTS, ROLE_NAMES, validRoles, suggestRoles, pickPair, newGame, addPlayer, kick, leave, startRound, eliminate, guess, setRoles, endGame, publicState, privateFor, norm, cleanName, activePlayers };
})(typeof module !== "undefined" ? (module.exports = {}, Object.assign(module.exports, { crypto: globalThis.crypto }), module.exports) : window);
