/* Schreibbot game 6: Tower Command.
 * Local bot matches are client-side. Online rooms use a host-authoritative state relay
 * and a validated, authenticated action queue stored by Supabase RPCs.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const sound = name => { const audio = global.SchreibbotArcadeAudio; audio?.unlock?.(); return audio?.play(name); };
  const SAVE_KEY = 'schreibbot-tower-command-v1';
  const NODES = [
    { x: 118, y: 250, name: 'Basis A' },
    { x: 322, y: 150, name: 'Außenposten 1' },
    { x: 322, y: 350, name: 'Außenposten 2' },
    { x: 574, y: 250, name: 'Außenposten 3' },
    { x: 824, y: 250, name: 'Basis B' }
  ];
  const LEVEL_EDGES = {
    1: [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [2, 4], [3, 4]],
    2: [[0, 1], [0, 2], [1, 3], [2, 3], [2, 4], [3, 4]],
    3: [[0, 1], [1, 2], [2, 3], [3, 4], [1, 3]],
    4: [[0, 2], [2, 1], [1, 3], [3, 4], [2, 4]],
    5: [[0, 1], [0, 2], [1, 3], [2, 3], [2, 4], [3, 4]]
  };
  const COLORS = { p1: '#3179b9', p2: '#d66c46', neutral: '#8293a5' };
  const LABELS = { p1: 'Du', p2: 'Gegner', neutral: 'Neutral' };
  const RANKS = [
    { min: 0, name: 'Recruit' }, { min: 100, name: 'Private' }, { min: 250, name: 'Corporal' },
    { min: 450, name: 'Sergeant' }, { min: 700, name: 'Lieutenant' }, { min: 1000, name: 'Captain' }, { min: 1400, name: 'Marshal' }
  ];

  let cfg = null, active = false, frameId = 0, lastTime = 0, pollTimer = 0, publishTimer = 0;
  let room = null, userId = null, mySide = 'p1', botMode = false, botNextAt = 0;
  let state = null, selectedSource = null, selectedTarget = null, lastActionIds = new Set(), lastPublish = 0;
  let resultRecorded = false, gameMessage = '', serverResultPending = false, serverResultDone = false;
  let pointerDrag = null, lastPointerSource = null, lastPointerHandledAt = 0;
  let localProfile = loadProfile();

  function loadProfile() {
    try {
      const p = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (p && typeof p === 'object') return { points: Math.max(0, Number(p.points) || 0), wins: Math.max(0, Number(p.wins) || 0), losses: Math.max(0, Number(p.losses) || 0), unlockedLevel: Math.max(1, Math.min(5, Math.floor(Number(p.unlockedLevel) || 1))), name: String(p.name || 'Spieler').slice(0, 20) };
    } catch { /* local save is optional */ }
    return { points: 0, wins: 0, losses: 0, unlockedLevel: 1, name: 'Spieler' };
  }
  function saveProfile() { try { localStorage.setItem(SAVE_KEY, JSON.stringify(localProfile)); } catch (error) { console.warn('Turm-Rang konnte nicht lokal gespeichert werden:', error); } updateUi(); }
  function rankFor(points) { return [...RANKS].reverse().find(rank => points >= rank.min)?.name || 'Recruit'; }
  function cleanName(value) { return String(value || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20) || 'Spieler'; }
  function rowOf(value) { return Array.isArray(value) ? value[0] : value; }
  function tell(message, kind = '') {
    const el = $('towerGameStatus'); if (!el) return;
    el.textContent = message; el.classList.toggle('error', kind === 'error'); el.classList.toggle('success', kind === 'success');
  }
  function initialState(level = 1) {
    const stage = Math.max(1, Math.min(5, Math.floor(Number(level) || 1)));
    const neutral = [0, 5 + stage * 2, 7 + stage * 2, 5 + stage * 2, 0];
    return {
      level: stage,
      towers: [
        { owner: 'p1', troops: 18 + stage, level: 1 },
        { owner: 'neutral', troops: neutral[1], level: 1 },
        { owner: 'neutral', troops: neutral[2], level: 1 },
        { owner: 'neutral', troops: neutral[3], level: 1 },
        { owner: 'p2', troops: 18 + stage, level: 1 }
      ],
      moves: [], projectiles: [], elapsed: 0, production: 0, winner: null, status: 'playing', actionSeq: 0
    };
  }
  function edgesFor(stateValue = state) { const level = Math.max(1, Math.min(5, Math.floor(Number(stateValue?.level) || 1))); return LEVEL_EDGES[level] || LEVEL_EDGES[1]; }
  function connected(a, b) { return edgesFor().some(([x, y]) => (x === a && y === b) || (x === b && y === a)); }
  function neighborsOf(index) { return edgesFor().flatMap(([a, b]) => a === index ? [b] : b === index ? [a] : []); }
  function pathBetween(from, to, side) {
    if (!Number.isInteger(from) || !Number.isInteger(to) || from === to || !state?.towers?.[from] || !state?.towers?.[to]) return null;
    const queue = [[from]], seen = new Set([from]);
    while (queue.length) {
      const path = queue.shift(), current = path[path.length - 1];
      for (const next of neighborsOf(current)) {
        if (seen.has(next)) continue;
        const candidate = [...path, next];
        if (next === to) return candidate;
        // Intermediate towers must be friendly. The destination itself may be neutral,
        // friendly or enemy, so long routes can pass through several allied castles.
        if (state.towers[next]?.owner === side) { seen.add(next); queue.push(candidate); }
      }
    }
    return null;
  }
  function canSend(side, from, to) {
    const a = state?.towers?.[from], b = state?.towers?.[to];
    return Number.isInteger(from) && Number.isInteger(to) && Boolean(pathBetween(from, to, side)) && a?.owner === side && b && a.troops >= 2 && state.status === 'playing';
  }
  function updateSelection(node) {
    if (!state || state.status !== 'playing' || (room && room.status !== 'playing')) return;
    if (state.towers[node]?.owner === mySide && node !== selectedSource) {
      selectedSource = node; selectedTarget = null; sound('select');
      tell(`Quelle geändert: ${NODES[node].name}. Wähle einen verbundenen Zielturm oder ziehe Truppen dorthin.`);
      renderBoard(); updateUi(); return;
    }
    if (selectedSource === null) {
      tell('Wähle zuerst einen deiner eigenen Türme aus.', 'error'); return;
    }
    if (node === selectedSource) { selectedSource = null; selectedTarget = null; renderBoard(); updateUi(); tell('Auswahl aufgehoben.'); return; }
    const route = pathBetween(selectedSource, node, mySide);
    if (!route) {
      tell('Kein freier Weg: Truppen können nur über eigene Zwischentürme marschieren.', 'error'); return;
    }
    selectedTarget = node; sound('target'); renderBoard(); tell(`${NODES[selectedSource].name} → ${NODES[node].name} · Route über ${route.slice(1, -1).map(i => NODES[i].name).join(' → ') || 'direkten Weg'}. Wähle die Truppenzahl und sende.`);
  }
  function applySend(side, from, to, count) {
    if (!canSend(side, from, to)) return false;
    const source = state.towers[from];
    const amount = Math.max(1, Math.min(Math.floor(Number(count) || 1), source.troops - 1));
    if (amount < 1) return false;
    source.troops -= amount;
    const path = pathBetween(from, to, side);
    const distance = path.slice(1).reduce((sum, node, index) => sum + Math.hypot(NODES[node].x - NODES[path[index]].x, NODES[node].y - NODES[path[index]].y), 0);
    const seq = Number(state.actionSeq || 0) + 1; state.actionSeq = seq;
    const travelDuration = Math.max(1.05, 1.05 + distance / 700);
    const launchGap = amount >= 40 ? .016 : .024;
    state.moves.push({ id: `march-${seq}`, from, to, path, owner: side, count: amount, initialCount: amount, progress: 0, elapsed: 0, travelDuration, launchGap, duration: travelDuration + Math.max(0, amount - 1) * launchGap + .08 });
    sound(side === mySide ? 'troopsSend' : 'enemySend');
    return true;
  }
  function applyUpgrade(side, index) {
    const tower = state?.towers?.[index];
    if (!tower || tower.owner !== side || tower.level >= 5) return false;
    const cost = 6 + tower.level * 5;
    if (tower.troops < cost + 1) return false;
    tower.troops -= cost; tower.level += 1; tower.upgradeTimer = 3.2;
    sound(side === mySide ? 'towerUpgrade' : 'enemyUpgrade');
    return true;
  }
  function resolveMove(move) {
    const target = state.towers[move.to]; if (!target) return false;
    const previousOwner = target.owner;
    if (target.owner === move.owner) { target.troops += move.count; sound('troopsArrive'); return false; }
    if (move.count > target.troops) { target.owner = move.owner; target.troops = Math.max(1, move.count - target.troops); }
    else target.troops = Math.max(0, target.troops - move.count);
    const captured = previousOwner !== target.owner && target.owner === move.owner;
    sound(captured ? 'capture' : 'troopsArrive');
    return captured;
  }
  function checkWinner() {
    const a = state.towers[0].owner, b = state.towers[4].owner;
    if (a === 'p2') return 'p2';
    if (b === 'p1') return 'p1';
    if (state.towers.every(t => t.owner === 'p1')) return 'p1';
    if (state.towers.every(t => t.owner === 'p2')) return 'p2';
    return null;
  }
  function pointOnPath(pathValue, progress) {
    const path = Array.isArray(pathValue) && pathValue.length > 1 ? pathValue : [];
    if (!path.length) return { x: 0, y: 0, angle: 0 };
    const lengths = []; let total = 0;
    for (let i = 1; i < path.length; i++) { const d = Math.hypot(NODES[path[i]].x - NODES[path[i - 1]].x, NODES[path[i]].y - NODES[path[i - 1]].y); lengths.push(d); total += d; }
    let target = Math.max(0, Math.min(1, Number(progress) || 0)) * total;
    for (let i = 0; i < lengths.length; i++) {
      if (target <= lengths[i] || i === lengths.length - 1) {
        const A = NODES[path[i]], B = NODES[path[i + 1]], t = lengths[i] ? Math.max(0, Math.min(1, target / lengths[i])) : 0;
        return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, angle: Math.atan2(B.y - A.y, B.x - A.x) };
      }
      target -= lengths[i];
    }
    const last = NODES[path[path.length - 1]]; return { x: last.x, y: last.y, angle: 0 };
  }
  function soldierPoint(move, index) {
    const gap = Number(move.launchGap) || .025;
    const travel = Number(move.travelDuration) || Number(move.duration) || 1.4;
    const age = (Number(move.elapsed) || 0) - index * gap;
    if (age < 0 || age > travel + .04) return null;
    const t = Math.max(0, Math.min(1, age / travel));
    const point = pointOnPath(move.path || [move.from, move.to], t);
    const lane = (index % 3 - 1) * 5 + (Math.floor(index / 3) % 2 ? 2 : -2);
    return { x: point.x - Math.sin(point.angle) * lane, y: point.y + Math.cos(point.angle) * lane, angle: point.angle };
  }
  function distanceToPath(point, pathValue) {
    const path = Array.isArray(pathValue) ? pathValue : [];
    let best = Infinity;
    for (let i = 1; i < path.length; i++) {
      const A = NODES[path[i - 1]], B = NODES[path[i]], dx = B.x - A.x, dy = B.y - A.y;
      const len2 = dx * dx + dy * dy, t = len2 ? Math.max(0, Math.min(1, ((point.x - A.x) * dx + (point.y - A.y) * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(point.x - (A.x + dx * t), point.y - (A.y + dy * t)));
    }
    return best;
  }
  function simulate(dt) {
    if (!state || state.status !== 'playing') return;
    state.moves ||= []; state.projectiles ||= [];
    state.towers.forEach(tower => { tower.upgradeTimer = Math.max(0, (Number(tower.upgradeTimer) || 0) - dt); tower.shotCooldown = Math.max(0, (Number(tower.shotCooldown) || 0) - dt); });
    const step = Math.min(.25, Math.max(0, dt));
    state.elapsed += step; state.production += step;
    if (state.production >= 1) {
      const seconds = Math.floor(state.production); state.production -= seconds;
      state.towers.forEach(tower => { if (tower.owner !== 'neutral') tower.troops += tower.level * seconds; });
    }
    state.moves.forEach((move, index) => {
      move.path ||= [move.from, move.to]; move.initialCount ||= move.count; move.elapsed = (Number(move.elapsed) || 0) + step;
      move.travelDuration ||= Number(move.duration) || 1.4; move.launchGap ??= .025; move.duration ||= move.travelDuration + Math.max(0, move.count - 1) * move.launchGap;
      move.id ||= `legacy-${state.actionSeq || 0}-${index}`;
      move.progress = Math.min(1, move.elapsed / move.duration);
    });
    // Every non-friendly (or neutral) tower automatically fires cartoon arrows at
    // nearby marching units. Hits remove exactly one visible soldier from the squad.
    state.towers.forEach((tower, index) => {
      if ((Number(tower.shotCooldown) || 0) > 0) return;
      const node = NODES[index];
      const candidates = [];
      state.moves.forEach(move => {
        if (move.count <= 0 || (tower.owner !== 'neutral' && tower.owner === move.owner)) return;
        const initialCount = Math.min(120, Math.max(0, Math.floor(Number(move.initialCount) || move.count)));
        const eliminated = new Set(Array.isArray(move.eliminated) ? move.eliminated : []);
        for (let soldierIndex = 0; soldierIndex < initialCount; soldierIndex++) {
          if (eliminated.has(soldierIndex)) continue;
          // Do not let two towers waste arrows on the same soldier at the same time.
          if (state.projectiles.some(projectile => projectile.moveId === move.id && Number(projectile.targetIndex) === soldierIndex)) continue;
          const soldier = soldierPoint(move, soldierIndex);
          if (!soldier) continue;
          const distance = Math.hypot(node.x - soldier.x, node.y - soldier.y);
          if (distance < 112) candidates.push({ move, soldierIndex, soldier, distance });
        }
      });
      if (!candidates.length) return;
      candidates.sort((a, b) => a.distance - b.distance);
      const target = candidates[0];
      state.projectiles.push({ id: `arrow-${++state.actionSeq}`, moveId: target.move.id, targetIndex: target.soldierIndex, fromX: node.x, fromY: node.y - 48, toX: target.soldier.x, toY: target.soldier.y - 6, progress: 0, duration: .34 });
      tower.shotCooldown = Math.max(.68, 1.35 - (Number(tower.level) - 1) * .10);
      sound(tower.owner === mySide ? 'towerShot' : 'enemyTowerShot');
    });
    state.projectiles.forEach(projectile => {
      const targetMove = state.moves.find(move => move.id === projectile.moveId);
      const target = targetMove ? soldierPoint(targetMove, Number(projectile.targetIndex) || 0) : null;
      if (target) { projectile.toX = target.x; projectile.toY = target.y - 6; }
      projectile.progress = Math.min(1, (Number(projectile.progress) || 0) + step / Math.max(.12, Number(projectile.duration) || .34));
    });
    const impacts = state.projectiles.filter(projectile => projectile.progress >= 1);
    state.projectiles = state.projectiles.filter(projectile => projectile.progress < 1);
    impacts.forEach(projectile => {
      const move = state.moves.find(item => item.id === projectile.moveId);
      if (move && move.count > 0) {
        move.eliminated ||= [];
        const soldierIndex = Math.max(0, Math.floor(Number(projectile.targetIndex) || 0));
        if (!move.eliminated.includes(soldierIndex)) {
          move.eliminated.push(soldierIndex);
          move.count = Math.max(0, move.count - 1);
          move.hitFlash = .2;
          sound('arrowHit');
        }
      }
    });
    state.moves.forEach(move => { move.hitFlash = Math.max(0, (Number(move.hitFlash) || 0) - step); });
    const complete = state.moves.filter(move => move.progress >= 1 || move.count <= 0);
    state.moves = state.moves.filter(move => move.progress < 1 && move.count > 0);
    complete.forEach(move => { if (move.count > 0) resolveMove(move); });
    const winner = checkWinner();
    if (winner) { state.winner = winner; state.status = 'finished'; }
  }
  function applyAction(action, side) {
    if (!action || state?.status !== 'playing') return false;
    if (action.type === 'send') return applySend(side, Number(action.from), Number(action.to), Number(action.count));
    if (action.type === 'upgrade') return applyUpgrade(side, Number(action.tower));
    return false;
  }
  function botMove() {
    if (!state || state.status !== 'playing' || !botMode) return;
    const sources = state.towers.map((tower, index) => ({ tower, index })).filter(item => item.tower.owner === 'p2' && item.tower.troops >= 7);
    if (!sources.length) return;
    const source = sources[Math.floor(Math.random() * sources.length)];
    const options = edgesFor().flatMap(([a, b]) => a === source.index ? [b] : b === source.index ? [a] : []).filter(index => state.towers[index].owner !== 'p2');
    if (!options.length) {
      const own = state.towers.findIndex(t => t.owner === 'p2' && t.level < 5 && t.troops >= 15);
      if (own >= 0 && Math.random() > .35) applyUpgrade('p2', own);
      return;
    }
    // The bot expands against neutral outposts first and makes occasional imperfect moves.
    const neutral = options.filter(index => state.towers[index].owner === 'neutral');
    const targets = neutral.length ? neutral : options;
    const target = targets[Math.floor(Math.random() * targets.length)];
    const ratio = Math.random() < .32 ? .36 : Math.random() < .62 ? .58 : .78;
    const count = Math.max(2, Math.floor(source.tower.troops * ratio));
    applySend('p2', source.index, target, count);
  }
  async function rpc(name, body) {
    if (!cfg?.api) throw new Error('Die Supabase-Spielverbindung ist nicht verfügbar.');
    return rowOf(await cfg.api(`rpc/${name}`, { method: 'POST', body, prefer: 'return=representation' }));
  }
  function renderBoard() {
    const svg = $('towerBoard'); if (!svg || !state) return;
    const chunks = [
      `<defs>
        <linearGradient id="castleGrass" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9bcf83"/><stop offset="1" stop-color="#4e9565"/></linearGradient>
        <linearGradient id="castleStone" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f2ead8"/><stop offset=".55" stop-color="#c9c1ad"/><stop offset="1" stop-color="#8d8c83"/></linearGradient>
        <linearGradient id="castleRoof" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#74899b"/><stop offset="1" stop-color="#344b62"/></linearGradient>
        <filter id="castleShadow" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="8" stdDeviation="5" flood-color="#1d3b31" flood-opacity=".28"/></filter>
      </defs>`,
      `<rect x="0" y="0" width="940" height="500" rx="18" fill="url(#castleGrass)"/>`,
      `<circle cx="785" cy="72" r="36" fill="#f7edb4" opacity=".76"/><circle cx="785" cy="72" r="54" fill="#f7edb4" opacity=".13"/>`,
      `<path d="M0 160 L96 63 L168 124 L260 34 L350 131 L455 58 L548 143 L650 48 L747 128 L839 42 L940 141 L940 0 L0 0Z" fill="#789a84" opacity=".58"/>`,
      `<path d="M0 188 L112 94 L201 162 L302 77 L398 165 L501 91 L599 178 L710 92 L806 169 L900 88 L940 120 L940 0 L0 0Z" fill="#527d70" opacity=".68"/>`,
      `<path d="M0 405 Q160 345 300 415 T610 397 T940 410 L940 500 L0 500Z" fill="#367e55" opacity=".25"/>`,
      `<path d="M0 454 Q130 400 240 455 T470 443 T690 457 T940 432" fill="none" stroke="#a8d1b1" stroke-width="22" opacity=".24"/>`,
      `<path d="M0 458 Q130 410 240 462 T470 450 T690 465 T940 440" fill="none" stroke="#d4e4b7" stroke-width="3" opacity=".42"/>`
    ];
    // Stone roads connect the castles; their glowing dashed centre makes legal routes clear.
    edgesFor().forEach(([a, b]) => {
      const A = NODES[a], B = NODES[b];
      chunks.push(`<line class="towerPathBase" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/><line class="towerPath" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/><line class="towerPathGlow" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/>`);
    });
    // Small woods and stones make the battlefield read as a world, not a diagram.
    [[205,40],[465,35],[714,75],[182,355],[485,386],[730,350],[886,112],[54,320]].forEach(([x,y],i) => {
      chunks.push(`<g transform="translate(${x} ${y})" opacity=".78"><path d="M-3 15 L0 -10 L4 15Z" fill="#76523a"/><path d="M0 -34 L-18 -6 L-8 -7 L-22 8 L22 8 L8 -7 L18 -6Z" fill="${i%2?'#2f7650':'#3e8b57'}"/><path d="M-8 -13 L0 -26 L7 -13Z" fill="#68a969" opacity=".8"/></g>`);
    });
    // Each point is a substantial stone castle, not a circular token: keep, gatehouse,
    // crenellated walls, corner towers, roofs, battlements, windows, faction banners.
    state.towers.forEach((tower, index) => {
      const node = NODES[index], selected = index === selectedSource || index === selectedTarget;
      const ownerColor = COLORS[tower.owner] || COLORS.neutral;
      const banner = tower.owner === 'p1' ? '#2b78bd' : tower.owner === 'p2' ? '#d95f43' : '#8293a5';
      const label = LABELS[tower.owner];
      chunks.push(`<g class="towerNode${selected ? ' selected' : ''}" data-tower="${index}" tabindex="0" role="button" aria-label="${node.name}, ${label}, ${tower.troops} Truppen, Level ${tower.level}" transform="translate(${node.x} ${node.y})">
        <path class="towerHitArea" d="M-88 84 L-88 -92 Q-88 -112 -64 -112 H64 Q88 -112 88 -92 L88 84 Q88 104 64 104 H-64 Q-88 104 -88 84Z"/>
        <path class="towerSelectHalo" d="M-77 52 L-69 -54 L-39 -83 L0 -94 L39 -83 L69 -54 L77 52 L48 73 L-48 73Z"/>
        <ellipse cx="0" cy="61" rx="76" ry="15" fill="#183f2c" opacity=".30"/><ellipse cx="0" cy="57" rx="64" ry="9" fill="#c8d8a5" opacity=".32"/>
        <g filter="url(#castleShadow)" transform="scale(${(0.50 + (tower.level - 1) * .045).toFixed(3)})">
          <!-- outer curtain wall with stone joints -->
          <path d="M-70 54 L-66 -7 L-48 -20 L-31 -7 L-31 -19 L-15 -32 L0 -19 L15 -32 L31 -19 L31 -7 L48 -20 L66 -7 L70 54Z" fill="#a69f8e" stroke="#5d625f" stroke-width="3"/>
          <path d="M-65 9 H65 V54 H-65Z" fill="url(#castleStone)" stroke="#66665e" stroke-width="2"/>
          <path d="M-61 20 H61 M-61 36 H61 M-37 10 V20 M-8 20 V36 M27 10 V20 M47 36 V50" stroke="#8d887d" stroke-width="1.7" opacity=".7"/>
          <!-- left defensive tower -->
          <rect x="-61" y="-42" width="27" height="88" rx="2" fill="url(#castleStone)" stroke="#5d625f" stroke-width="3"/>
          <path d="M-66 -42 V-52 H-56 V-42 H-48 V-52 H-38 V-42" fill="#b9b19f" stroke="#5d625f" stroke-width="2.5"/>
          <path d="M-57 -12 H-39 M-57 8 H-39 M-57 28 H-39" stroke="#8c867a" stroke-width="1.4"/>
          <!-- right defensive tower -->
          <rect x="34" y="-42" width="27" height="88" rx="2" fill="url(#castleStone)" stroke="#5d625f" stroke-width="3"/>
          <path d="M31 -42 V-52 H41 V-42 H49 V-52 H63 V-42" fill="#b9b19f" stroke="#5d625f" stroke-width="2.5"/>
          <path d="M39 -12 H57 M39 8 H57 M39 28 H57" stroke="#8c867a" stroke-width="1.4"/>
          <!-- central keep -->
          <rect x="-25" y="-65" width="50" height="119" rx="2" fill="url(#castleStone)" stroke="#5d625f" stroke-width="3"/>
          <path d="M-30 -65 V-77 H-18 V-65 H-7 V-77 H7 V-65 H18 V-77 H30 V-65" fill="#cfc6b2" stroke="#615e55" stroke-width="2.5"/>
          <path d="M-19 -34 H-9 V-20 H-19Z M9 -34 H19 V-20 H9Z" fill="#253d50" stroke="#e8dcc5" stroke-width="2"/>
          <path d="M-6 54 V28 Q0 14 6 28 V54Z" fill="#45382c" stroke="#e4d3b3" stroke-width="2.5"/>
          <path d="M-25 -5 H25 M-25 16 H25 M-25 37 H25" stroke="#8b8578" stroke-width="1.5" opacity=".75"/>
          <!-- roofline flags and faction pennant -->
          <path d="M0 -78 V-113" stroke="#473b30" stroke-width="4"/>
          <path d="M2 -110 Q25 -102 35 -93 Q22 -88 2 -91Z" fill="${banner}" stroke="#f7ead0" stroke-width="1.5"/>
          <!-- wall walk / crenellations -->
          <path d="M-69 -8 V-22 H-55 V-8 H-42 V-22 H-28 V-8 H-14 V-22 H0 V-8 H14 V-22 H28 V-8 H42 V-22 H55 V-8 H69" fill="none" stroke="#e6dfcf" stroke-width="7" stroke-linejoin="miter"/>
          <path d="M-69 -8 V-22 H-55 V-8 H-42 V-22 H-28 V-8 H-14 V-22 H0 V-8 H14 V-22 H28 V-8 H42 V-22 H55 V-8 H69" fill="none" stroke="#716d63" stroke-width="2"/>
          <!-- warm lights and arrow slits -->
          <path d="M-52 -2 V6 M52 -2 V6 M0 -51 V-42" stroke="#283f51" stroke-width="4" stroke-linecap="round"/>
          <path d="M-51 -3 V2 M51 -3 V2 M0 -52 V-47" stroke="#a8d7e8" stroke-width="1.5"/>
          <path d="M-63 49 H63" stroke="#f6e5c4" stroke-width="4" opacity=".75"/>
          <path d="M-73 54 H73" stroke="${banner}" stroke-width="6" opacity=".9"/>
        </g>
        ${tower.level >= 2 ? `<g class="towerUpgradedLook"><path d="M-70 -47 L-82 -59 L-82 3 L-67 13Z M70 -47 L82 -59 L82 3 L67 13Z" fill="#d5c7a6" stroke="#68675e" stroke-width="3"/><path d="M-84 -61 H-65 V-75 H-84Z M65 -61 H84 V-75 H65Z" fill="#e7ddc5" stroke="#66665e" stroke-width="2"/><path d="M-12 -103 L0 -121 L12 -103Z" fill="${banner}" stroke="#fff2d6" stroke-width="2"/><path d="M-82 18 H82 M-82 25 H82" stroke="#d4b77a" stroke-width="4"/></g>` : ''}
        ${tower.level >= 2 ? `<g class="towerUpgradedLook"><path d="M-27 48 H27 M-24 34 H24 M-21 20 H21" stroke="#e7d4aa" stroke-width="3" opacity=".88"/><path d="M-29 -58 V48 M29 -58 V48" stroke="#ddd2b9" stroke-width="3" opacity=".72"/></g>` : ''}
        ${tower.level >= 3 ? `<g class="towerUpgradedLook"><path d="M-34 -87 L-44 -99 L-44 -113 L-27 -113 L-27 -97 M34 -87 L44 -99 L44 -113 L27 -113 L27 -97" fill="#657c8a" stroke="#e2dfd2" stroke-width="3"/><path d="M-16 -84 H16" stroke="#dce8e7" stroke-width="4"/></g>` : ''}
        ${tower.level >= 4 ? `<g class="towerUpgradedLook"><path d="M-31 -66 L0 -100 L31 -66" fill="none" stroke="#e8c86f" stroke-width="5"/><path d="M-19 -5 H19 M-19 10 H19 M-19 25 H19" stroke="#f0d48b" stroke-width="3"/></g>` : ''}
        ${tower.level >= 5 ? `<g class="towerUpgradedLook"><path d="M-8 -111 V-145 M8 -111 V-145" stroke="#f6dda0" stroke-width="4"/><path d="M-8 -144 Q-34 -139 -42 -124 Q-24 -121 -8 -129Z" fill="#f0bd4b" stroke="#fff0bb" stroke-width="2"/><path d="M8 -144 Q34 -139 42 -124 Q24 -121 8 -129Z" fill="#f0bd4b" stroke="#fff0bb" stroke-width="2"/><path d="M-36 49 H36" stroke="#fff0bb" stroke-width="5"/></g>` : ''}
        ${tower.level >= 3 ? `<g class="towerUpgradedLook"><path d="M-101 45 V-25 L-88 -42 L-75 -25 V45Z M75 45 V-25 L88 -42 L101 -25 V45Z" fill="#aeb8bf" stroke="#4b5964" stroke-width="3"/><path d="M-105 -25 H-72 L-88 -58Z M72 -25 H105 L88 -58Z" fill="#435c76" stroke="#d8e1e4" stroke-width="2"/><path d="M-94 0 H-82 M82 0 H94" stroke="#f2dcaa" stroke-width="3"/></g>` : ''}
        ${tower.level >= 4 ? `<g class="towerUpgradedLook"><path d="M-115 54 V-5 H-96 V54 M96 54 V-5 H115 V54" fill="#c9c4b5" stroke="#595e60" stroke-width="3"/><path d="M-120 -5 H-91 V-17 H-120Z M91 -5 H120 V-17 H91Z" fill="#d9c99d" stroke="#5d625f" stroke-width="2"/><path d="M-34 -73 L0 -132 L34 -73Z" fill="url(#castleRoof)" stroke="#e4d7ba" stroke-width="3"/><path d="M-25 -78 H25" stroke="#f1d48b" stroke-width="4"/></g>` : ''}
        ${tower.level >= 5 ? `<g class="towerUpgradedLook"><path d="M-128 55 V-36 H-111 V55 M111 55 V-36 H128 V55" fill="#e4d4a9" stroke="#80602d" stroke-width="3"/><path d="M-133 -36 H-106 L-119 -66Z M106 -36 H133 L119 -66Z" fill="#d6ac4f" stroke="#fff0b7" stroke-width="2"/><path d="M-46 -72 L0 -148 L46 -72Z" fill="#d5a944" stroke="#fff0b7" stroke-width="4"/><path d="M-31 -78 H31 M-20 -98 H20" stroke="#fff4cb" stroke-width="4"/><path d="M-122 17 H-107 M107 17 H122" stroke="#fff1bb" stroke-width="4"/></g>` : ''}
        ${tower.upgradeTimer > 0 ? (() => { const hammerAngle = Math.sin((Number(state.elapsed) || 0) * Math.PI * 2 / .42) * 32; const hammerHit = Math.sin((Number(state.elapsed) || 0) * Math.PI * 2 / .42) > .84; return `<g class="towerUpgradeScaffold"><path class="scaffoldWood" d="M-104 78 V-116 M104 78 V-116 M-114 -116 H114 M-114 -28 H114 M-114 62 H114 M-104 64 L104 -28 M-104 -28 L104 64 M-104 -116 L104 -28 M104 -116 L-104 -28"/><path class="scaffoldMetal" d="M-118 -122 H118 M-118 -34 H118 M-118 57 H118 M-104 5 H104"/><path d="M-120 -123 L-104 -137 H104 L120 -123" fill="none" stroke="#dfc18d" stroke-width="5"/><path d="M-110 64 H110" stroke="#d6aa70" stroke-width="10"/><path d="M-110 60 H110" stroke="#f3d9a8" stroke-width="2"/><g transform="translate(78 -99)"><g transform="rotate(${hammerAngle.toFixed(1)})"><path d="M0 0 L-11 38" stroke="#6d462b" stroke-width="7" stroke-linecap="round"/><path d="M-18 -9 L15 -16 L22 -3 L-12 5Z" fill="#9ba5a9" stroke="#35434c" stroke-width="3"/><path d="M-15 -13 L15 -20" stroke="#eef5f5" stroke-width="3"/></g></g>${hammerHit ? `<path class="towerUpgradeSpark" d="M65 -54 L55 -64 M72 -49 L75 -63 M81 -55 L94 -62 M85 -42 L99 -43"/>` : ''}</g>`; })() : ''}
        <g class="towerArcher" transform="translate(-37 -45)"><circle cx="0" cy="-7" r="5" fill="#efc69a" stroke="#6b4937" stroke-width="1.5"/><path d="M-5 -1 L5 -1 L8 12 L-8 12Z" fill="${banner}" stroke="#283b49" stroke-width="1.4"/><path d="M9 -8 Q20 0 9 10 M9 -8 L9 10" fill="none" stroke="#704a2c" stroke-width="2.2"/><path d="M7 1 L22 -4" stroke="#65452d" stroke-width="1.6"/></g>
        <g class="towerArcher" transform="translate(37 -45) scale(-1 1)"><circle cx="0" cy="-7" r="5" fill="#efc69a" stroke="#6b4937" stroke-width="1.5"/><path d="M-5 -1 L5 -1 L8 12 L-8 12Z" fill="${banner}" stroke="#283b49" stroke-width="1.4"/><path d="M9 -8 Q20 0 9 10 M9 -8 L9 10" fill="none" stroke="#704a2c" stroke-width="2.2"/></g>
        <g transform="translate(0 70)"><rect class="towerCountBadge" x="-34" y="-13" width="68" height="27" rx="13"/><text class="towerCount" x="0" y="5">${Math.min(999, Math.floor(tower.troops))}</text></g>
        <g transform="translate(0 -127)"><rect class="towerLevelBadge" x="-34" y="-10" width="68" height="20" rx="10"/><text class="towerLevel" x="0" y="3">LEVEL ${tower.level}</text></g>
        <text class="towerLabel" x="0" y="96">${node.name}</text>
      </g>`);
    });
    // Intermediate allied keeps become visible stone archways while a march passes through.
    state.moves.forEach(move => {
      const path = move.path || [move.from, move.to];
      path.slice(1, -1).forEach(index => {
        const node = NODES[index];
        chunks.push(`<g class="towerTransferGate" transform="translate(${node.x} ${node.y - 14})"><path d="M-25 24 V-7 Q0 -42 25 -7 V24" fill="none" stroke="#f1d9a8" stroke-width="8" stroke-linecap="round"/><path d="M-25 24 V-7 Q0 -42 25 -7 V24" fill="none" stroke="#704d31" stroke-width="3" stroke-linecap="round"/><path d="M-31 24 H31" stroke="#523c2a" stroke-width="6"/></g>`);
      });
    });
    // Render one small soldier per troop, released one after another; 50 troops
    // therefore look like a real marching column instead of one icon with a number.
    state.moves.forEach(move => {
      const path = move.path || [move.from, move.to], color = COLORS[move.owner] || '#fff';
      const count = Math.min(120, Math.max(0, Math.floor(move.initialCount || move.count || 0)));
      const eliminated = new Set(Array.isArray(move.eliminated) ? move.eliminated : []);
      let squadSumX = 0, squadSumY = 0, squadDrawn = 0;
      for (let i = 0; i < count; i++) {
        if (eliminated.has(i)) continue;
        const point = soldierPoint(move, i);
        if (!point) continue;
        const px = point.x, py = point.y;
        const scale = .72 + (i % 3) * .035;
        squadSumX += px; squadSumY += py; squadDrawn++;
        chunks.push(`<g class="towerMarchingTroops" transform="translate(${px.toFixed(1)} ${py.toFixed(1)}) rotate(${(point.angle * 180 / Math.PI).toFixed(1)}) scale(${scale})"><ellipse cx="0" cy="10" rx="6" ry="2.4" fill="#17352b" opacity=".24"/><circle cx="0" cy="-7" r="3.1" fill="#f0c99a" stroke="#684b38" stroke-width=".7"/><path d="M-3.8 -3 L3.8 -3 L5.3 5.2 L-5.3 5.2Z" fill="${color}" stroke="#253746" stroke-width=".8"/><path d="M-3 5 L-4 9 M3 5 L4 9" stroke="#293b4a" stroke-width="1.5" stroke-linecap="round"/><path d="M5 -8 L5 6" stroke="#62452d" stroke-width="1.1"/><path d="M5 -8 L12 -5 L5 -2Z" fill="#e9d7aa" stroke="#6c5135" stroke-width=".7"/></g>`);
        const soldierAge = (Number(move.elapsed) || 0) - i * (Number(move.launchGap) || .025);
        if (soldierAge >= 0 && soldierAge < .24) {
          chunks.push(`<g class="towerMinusOne" transform="translate(${px.toFixed(1)} ${(py - 17).toFixed(1)})"><rect x="-10" y="-7" width="20" height="13" rx="6"/><text x="0" y="2.5" text-anchor="middle">−1</text></g>`);
        }
      }
      if (squadDrawn) {
        const badgeX = squadSumX / squadDrawn, badgeY = squadSumY / squadDrawn - 28;
        chunks.push(`<g class="towerSquadCount" transform="translate(${badgeX.toFixed(1)} ${badgeY.toFixed(1)})"><rect x="-22" y="-10" width="44" height="20" rx="10"/><text x="0" y="4">${Math.min(999, move.count)}</text></g>`);
      }
    });
    state.projectiles ||= [];
    state.projectiles.forEach(projectile => {
      const t = Math.max(0, Math.min(1, Number(projectile.progress) || 0));
      const x = Number(projectile.fromX) + (Number(projectile.toX) - Number(projectile.fromX)) * t;
      const y = Number(projectile.fromY) + (Number(projectile.toY) - Number(projectile.fromY)) * t - Math.sin(Math.PI * t) * 20;
      const angle = Math.atan2(Number(projectile.toY) - Number(projectile.fromY), Number(projectile.toX) - Number(projectile.fromX));
      chunks.push(`<g class="towerArrowProjectile" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${(angle * 180 / Math.PI).toFixed(1)})"><path class="arrowShaft" d="M-18 0 H10"/><path class="arrowHead" d="M8 -5 L18 0 L8 5 L10 0Z"/><path d="M-18 -4 L-12 0 L-18 4" fill="none" stroke="#d4bd91" stroke-width="2" stroke-linecap="round"/></g>`);
    });
    svg.innerHTML = chunks.join('');
  }
  function render() {
    renderBoard(); updateUi();
  }
  function updateUi() {
    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    set('towerRank', rankFor(localProfile.points)); set('towerPoints', localProfile.points.toLocaleString('de-DE'));
    set('towerWins', localProfile.wins.toLocaleString('de-DE')); set('towerLosses', localProfile.losses.toLocaleString('de-DE'));
    set('towerSelected', selectedSource === null ? 'Kein Turm' : NODES[selectedSource].name);
    const send = $('towerSendButton'), upgrade = $('towerUpgradeButton');
    const source = selectedSource === null ? null : state?.towers?.[selectedSource];
    if (send) send.disabled = !state || selectedSource === null || selectedTarget === null || !canSend(mySide, selectedSource, selectedTarget);
    if (upgrade) upgrade.disabled = !source || source.owner !== mySide || source.level >= 5 || source.troops < 7 + source.level * 5;
    const slider = $('towerSendCount');
    if (slider) {
      const max = source ? Math.max(1, source.troops - 1) : 1;
      slider.max = String(max); if (Number(slider.value) > max) slider.value = String(max);
      set('towerSendCountLabel', `${slider.value} Truppen`);
    }
    const battleStatus = state?.status === 'finished' ? (state.winner === mySide ? 'Sieg' : 'Niederlage') : room ? (room.status === 'waiting' ? 'Wartet auf Gegner' : 'Online-Partie') : botMode ? `Bot · Level ${state?.level || 1}` : 'Bereit';
    set('towerBattleStatus', battleStatus); set('towerMapState', battleStatus);
    const levelSelect = $('towerLevelSelect'); if (levelSelect) { Array.from(levelSelect.options).forEach(option => { option.disabled = Number(option.value) > (localProfile.unlockedLevel || 1); }); if (state?.level) levelSelect.value = String(state.level); else if (Number(levelSelect.value) > (localProfile.unlockedLevel || 1)) levelSelect.value = String(localProfile.unlockedLevel || 1); }
    const start = $('towerBotStart'); if (start) start.textContent = botMode ? 'Neue Bot-Partie' : 'Gegen Bot starten';
  }
  async function publishOnlineResult(completedRoom, completedState, name, won) {
    if (!completedRoom || serverResultPending || serverResultDone) return;
    serverResultPending = true;
    try {
      if (completedRoom.status === 'playing' && userId === completedRoom.host_id) {
        await rpc('arcade_finish_game_room', { p_code: completedRoom.code, p_state: completedState });
        if (room?.code === completedRoom.code) room.status = 'finished';
      }
      await rpc('arcade_record_tower_result', { p_code: completedRoom.code, p_name: name, p_won: won });
      serverResultDone = true;
      refreshLeaderboard();
    } catch (error) {
      console.warn('Online-Ergebnis konnte nicht gespeichert werden:', error);
      tell('Die Partie ist beendet, aber der Online-Rang konnte nicht gespeichert werden. Prüfe die Verbindung und lade die Rangliste später neu.', 'error');
    } finally { serverResultPending = false; }
  }
  function finishGame() {
    if (!state || state.status !== 'finished' || resultRecorded) return;
    resultRecorded = true;
    const won = state.winner === mySide;
    const previousUnlockedLevel = localProfile.unlockedLevel || 1;
    if (won) { localProfile.wins += 1; localProfile.points += 25; localProfile.unlockedLevel = Math.max(localProfile.unlockedLevel || 1, Math.min(5, Number(state.level || 1) + 1)); gameMessage = localProfile.unlockedLevel > Number(state.level || 1) ? `Sieg! Level ${localProfile.unlockedLevel} wurde freigeschaltet.` : 'Sieg! Du steigst in der Rangliste auf.'; sound('victory'); if (localProfile.unlockedLevel > previousUnlockedLevel) global.setTimeout(() => sound('rankUp'), 550); }
    else { localProfile.losses += 1; localProfile.points = Math.max(0, localProfile.points - 10); gameMessage = 'Partie verloren. Mit einer neuen Strategie kannst du zurückkommen.'; sound('defeat'); }
    const name = cleanName($('towerPlayerName')?.value || localProfile.name); localProfile.name = name;
    saveProfile(); tell(gameMessage, won ? 'success' : '');
    if (room && userId) {
      const completedRoom = { ...room };
      const completedState = JSON.parse(JSON.stringify(state));
      publishOnlineResult(completedRoom, completedState, name, won);
    }
  }
  function gameTick(dt, timestamp) {
    if (!active || !state) return;
    if (botMode && state.status === 'playing' && timestamp > botNextAt) { botMove(); botNextAt = timestamp + 2500 + Math.random() * 2300; }
    if (botMode || (room && room.status === 'playing' && userId === room.host_id)) simulate(dt);
    if (state.status === 'finished') finishGame();
    render();
  }
  function frame(timestamp) {
    if (!active) { frameId = 0; return; }
    const dt = lastTime ? Math.min(.05, Math.max(0, (timestamp - lastTime) / 1000)) : .016;
    lastTime = timestamp; gameTick(dt, timestamp); frameId = requestAnimationFrame(frame);
  }
  function setActive(value) {
    active = Boolean(value);
    if (active && !frameId) { lastTime = 0; frameId = requestAnimationFrame(frame); if (room) startOnlineSync(); }
    if (!active && frameId) { cancelAnimationFrame(frameId); frameId = 0; lastTime = 0; stopOnlineSync(); }
  }
  function startBotGame() {
    global.SchreibbotArcadeAudio?.unlock?.();
    if (room) { tell('Verlasse zuerst deine Online-Lobby, bevor du eine Bot-Partie startest.', 'error'); return; }
    stopOnlineSync(); room = null; botMode = true; mySide = 'p1'; const selectedLevel = Number($('towerLevelSelect')?.value || 1); state = initialState(Math.min(localProfile.unlockedLevel || 1, selectedLevel));
    selectedSource = null; selectedTarget = null; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear(); botNextAt = performance.now() + 1800;
    sound('towerStart'); tell('Bot-Partie gestartet. Erobere die neutralen Türme und greife anschließend die gegnerische Basis an.', 'success'); render();
  }
  async function createRoom(isPublic) {
    if (room) { tell('Du bist bereits in einer Turm-Lobby. Verlasse sie zuerst.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      const created = await rpc('arcade_create_game_room', { p_game: 'tower', p_code: cfg.randomCode(), p_name: cleanName($('towerPlayerName')?.value), p_is_public: Boolean(isPublic), p_state: initialState(Math.min(localProfile.unlockedLevel || 1, Number($('towerLevelSelect')?.value || 1))) });
      room = created; botMode = false; mySide = 'p1'; state = room.state || initialState(); sound('towerStart');
      selectedSource = null; selectedTarget = null; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear();
      $('towerRoom')?.removeAttribute('hidden'); $('towerRoomCode').textContent = room.code;
      tell(isPublic ? 'Öffentliche Turm-Lobby erstellt. Warte auf einen Gegner.' : 'Turm-Lobby erstellt. Teile den Code mit deinem Gegner.', 'success');
      if (active) startOnlineSync(); render();
    } catch (error) { tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function joinRoom(value) {
    if (room) { tell('Du bist bereits in einer Turm-Lobby. Verlasse sie zuerst.', 'error'); return; }
    const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { tell('Bitte gib einen sechsstelligen Raumcode ein.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      room = await rpc('arcade_join_game_room', { p_game: 'tower', p_code: code, p_name: cleanName($('towerPlayerName')?.value) });
      sound('towerStart');
      botMode = false; mySide = room.host_id === userId ? 'p1' : 'p2'; state = room.state || initialState();
      selectedSource = null; selectedTarget = null; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear();
      $('towerRoom')?.removeAttribute('hidden'); $('towerRoomCode').textContent = room.code;
      tell(room.status === 'playing' ? 'Gegner gefunden. Erobere die gegnerische Basis!' : 'Du bist beigetreten. Warte, bis der Host einen Gegner gefunden hat.', 'success');
      if (active) startOnlineSync(); render();
    } catch (error) { room = null; tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function refreshPublicRooms() {
    const box = $('towerPublicRooms'); if (!box) return;
    box.replaceChildren(); const loading = document.createElement('div'); loading.className = 'publicLobbyEmpty'; loading.textContent = 'Suche offene Turm-Partien …'; box.append(loading);
    try {
      const result = await cfg.api('rpc/arcade_list_public_game_rooms', { method: 'POST', body: { p_game: 'tower' }, prefer: 'return=representation' });
      const rows = Array.isArray(result) ? result : result ? [result] : [];
      box.replaceChildren();
      if (!rows.length) { const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Gerade gibt es keine öffentliche Turm-Partie. Erstelle selbst eine.'; box.append(empty); return; }
      rows.forEach(row => {
        const card = document.createElement('div'); card.className = 'publicLobbyCard';
        const info = document.createElement('div'); info.className = 'publicLobbyInfo';
        const title = document.createElement('strong'); title.textContent = `${row.host_name || 'Spieler'} · Turm-Kommando`;
        const meta = document.createElement('small'); meta.textContent = `Raum ${row.code} · wartet auf 1 Gegner`;
        info.append(title, meta); const button = document.createElement('button'); button.type = 'button'; button.className = 'primary'; button.textContent = 'Beitreten'; button.addEventListener('click', () => joinRoom(row.code)); card.append(info, button); box.append(card);
      });
    } catch (error) { box.replaceChildren(); const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = cfg?.friendlyError ? cfg.friendlyError(error) : error.message; box.append(empty); }
  }
  function startOnlineSync() {
    stopOnlineSync(); if (!room || !active) return;
    pollTimer = window.setInterval(pollRoom, 600);
    publishTimer = window.setInterval(publishState, 700);
    pollRoom();
  }
  function stopOnlineSync() { if (pollTimer) clearInterval(pollTimer); if (publishTimer) clearInterval(publishTimer); pollTimer = 0; publishTimer = 0; }
  function detectRemoteStateSounds(previous, next) {
    if (!previous || !next || !Array.isArray(previous.towers) || !Array.isArray(next.towers)) return;
    const oldMoves = Array.isArray(previous.moves) ? previous.moves : [];
    const newMoves = Array.isArray(next.moves) ? next.moves : [];
    if (newMoves.length > oldMoves.length) {
      const pendingEnemyMove = newMoves.find(move => move.owner !== mySide && !oldMoves.some(old => old.from === move.from && old.to === move.to && old.owner === move.owner && old.count === move.count));
      if (pendingEnemyMove) sound('enemySend');
    }
    let captured = false;
    next.towers.forEach((tower, index) => {
      const old = previous.towers[index];
      if (!old) return;
      if (old.owner !== tower.owner) captured = true;
      if (Number(tower.level) > Number(old.level)) {
        sound(tower.owner === mySide ? 'towerUpgrade' : 'enemyUpgrade');
      }
    });
    if (captured) sound('capture');
    else if (oldMoves.length > newMoves.length) sound('troopsArrive');
  }
  async function pollRoom() {
    if (!room || !active) return;
    try {
      const latest = await rpc('arcade_get_game_room', { p_game: 'tower', p_code: room.code }); if (!latest) return;
      room = latest;
      if (room.status === 'playing') {
        if (userId === room.host_id) {
          state = state || room.state || initialState();
          const incoming = Array.isArray(room.actions) ? room.actions : [];
          const ack = [];
          incoming.forEach(item => {
            if (!item?.id || lastActionIds.has(item.id)) return;
            lastActionIds.add(item.id); ack.push(item.id);
            const side = item.player_id === room.host_id ? 'p1' : 'p2';
            applyAction(item.action, side);
          });
          if (lastActionIds.size > 300) lastActionIds = new Set([...lastActionIds].slice(-150));
          if (ack.length) await rpc('arcade_publish_game_state', { p_code: room.code, p_state: state, p_ack_actions: ack });
        } else {
          const previousState = state;
          state = room.state || state || initialState();
          detectRemoteStateSounds(previousState, state);
        }
      } else if (room.status === 'finished') {
        state = room.state || state; if (state?.winner && !resultRecorded) finishGame();
      }
      render();
    } catch (error) { console.warn('Turm-Spiel konnte nicht synchronisiert werden:', error); }
  }
  async function publishState() {
    if (!room || !state || room.status !== 'playing' || userId !== room.host_id || state.status !== 'playing') return;
    const now = Date.now(); if (now - lastPublish < 580) return; lastPublish = now;
    try { await rpc('arcade_publish_game_state', { p_code: room.code, p_state: state, p_ack_actions: [] }); }
    catch (error) { console.warn('Turm-Spielstand konnte nicht gesendet werden:', error); }
  }
  async function sendAction(action) {
    if (!state || state.status !== 'playing' || (room && room.status !== 'playing') || selectedSource === null) return;
    const full = { ...action };
    if (!room || botMode || userId === room.host_id) {
      const applied = applyAction(full, mySide);
      if (!applied) { tell('Diese Aktion ist gerade nicht möglich. Prüfe Truppen, Wege und Turmlevel.', 'error'); return; }
      render(); return;
    }
    try { await rpc('arcade_submit_game_action', { p_code: room.code, p_action: full }); if (full.type === 'send') sound('troopsSend'); tell('Befehl an den Spielserver gesendet.'); }
    catch (error) { tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function copyRoomCode() {
    if (!room?.code) return;
    try { await navigator.clipboard.writeText(room.code); tell('Raumcode kopiert: ' + room.code, 'success'); }
    catch { $('towerJoinCode').value = room.code; $('towerJoinCode').focus(); $('towerJoinCode').select(); tell('Raumcode ist markiert. Kopiere ihn über dein Gerät.'); }
  }
  async function shareRoom() {
    if (!room?.code) return;
    const url = new URL(location.href); url.search = ''; url.hash = ''; url.searchParams.set('turm', room.code);
    try { if (navigator.share) await navigator.share({ title: 'Schreibbot Turm-Kommando', text: `Komm in meine Turm-Partie. Code: ${room.code}`, url: url.toString() }); else { await navigator.clipboard.writeText(`${room.code} ${url.toString()}`); tell('Einladungslink kopiert.', 'success'); } }
    catch (error) { if (error?.name !== 'AbortError') tell('Teile diesen Raumcode: ' + room.code); }
  }
  async function leaveRoom() {
    const old = room; stopOnlineSync(); room = null; state = null; botMode = false; selectedSource = null; selectedTarget = null; resultRecorded = false;
    $('towerRoom')?.setAttribute('hidden', '');
    if (old?.code) { try { await rpc('arcade_leave_game_room', { p_code: old.code }); } catch (error) { console.warn('Turm-Lobby konnte nicht verlassen werden:', error); } }
    tell('Du hast die Turm-Lobby verlassen.'); render();
  }
  function bindUi() {
    $('towerLevelSelect')?.addEventListener('change', () => { const selected = Number($('towerLevelSelect').value || 1); if (selected > (localProfile.unlockedLevel || 1)) $('towerLevelSelect').value = String(localProfile.unlockedLevel || 1); });
    $('towerBotStart')?.addEventListener('click', startBotGame);
    $('towerCreatePrivate')?.addEventListener('click', () => createRoom(false));
    $('towerCreatePublic')?.addEventListener('click', () => createRoom(true));
    $('towerRefreshPublic')?.addEventListener('click', refreshPublicRooms);
    $('towerJoinRoom')?.addEventListener('click', () => joinRoom($('towerJoinCode')?.value));
    $('towerJoinCode')?.addEventListener('input', () => { $('towerJoinCode').value = $('towerJoinCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
    $('towerCopyCode')?.addEventListener('click', copyRoomCode); $('towerShareCode')?.addEventListener('click', shareRoom); $('towerLeaveRoom')?.addEventListener('click', leaveRoom);
    const board = $('towerBoard');
    const indexAtPoint = event => {
      try {
        const point = board?.createSVGPoint?.();
        const matrix = board?.getScreenCTM?.();
        if (point && matrix) {
          point.x = event.clientX; point.y = event.clientY;
          const local = point.matrixTransform(matrix.inverse());
          let best = null, distance = Infinity;
          NODES.forEach((node, index) => { const d = Math.hypot(local.x - node.x, local.y - node.y); if (d < distance) { distance = d; best = index; } });
          return distance < 104 ? best : null;
        }
      } catch (error) { console.debug('SVG-Hit-Test nutzt DOM-Fallback:', error); }
      const el = document.elementFromPoint?.(event.clientX, event.clientY)?.closest?.('[data-tower]');
      return el ? Number(el.dataset.tower) : null;
    };
    const towerIndexFromEvent = event => {
      const direct = event.target?.closest?.('[data-tower]');
      if (direct && board?.contains?.(direct)) return Number(direct.dataset.tower);
      return indexAtPoint(event);
    };
    board?.addEventListener('pointerdown', event => {
      global.SchreibbotArcadeAudio?.unlock?.();
      const source = towerIndexFromEvent(event);
      if (source === null || !state || state.towers[source]?.owner !== mySide || state.status !== 'playing' || (room && room.status !== 'playing')) return;
      pointerDrag = { source, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
      // Always replace the previous source when another owned castle is tapped.
      selectedSource = source; selectedTarget = null; sound('select');
      tell(`Ausgewählt: ${NODES[source].name}. Du kannst jetzt eine andere eigene Burg wählen oder Truppen ziehen.`);
      renderBoard(); updateUi();
      try { board.setPointerCapture(event.pointerId); } catch {}
      event.preventDefault();
    });
    board?.addEventListener('pointermove', event => {
      if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - pointerDrag.startX, event.clientY - pointerDrag.startY);
      if (distance > 10) pointerDrag.moved = true;
      if (!pointerDrag.moved) return;
      const target = indexAtPoint(event);
      selectedTarget = target !== null && target !== pointerDrag.source && Boolean(pathBetween(pointerDrag.source, target, mySide)) ? target : null;
      renderBoard(); updateUi(); event.preventDefault();
    });
    const finishDrag = event => {
      if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
      const drag = pointerDrag; pointerDrag = null; lastPointerSource = drag.source; lastPointerHandledAt = performance.now();
      const target = indexAtPoint(event);
      const moved = drag.moved;
      if (moved && target !== null && target !== drag.source && Boolean(pathBetween(drag.source, target, mySide))) {
        selectedSource = drag.source; selectedTarget = target;
        const count = Number($('towerSendCount')?.value || Math.max(1, Math.floor((state.towers[drag.source].troops - 1) * .5)));
        sendAction({ type: 'send', from: drag.source, to: target, count });
      } else if (moved) { selectedTarget = null; tell('Ziehe Truppen auf einen Ziel-Turm, der über eigene Burgen erreichbar ist.'); render(); }
      else { selectedSource = drag.source; selectedTarget = null; render(); }
      try { if (board.hasPointerCapture(event.pointerId)) board.releasePointerCapture(event.pointerId); } catch {}
    };
    board?.addEventListener('pointerup', finishDrag);
    board?.addEventListener('pointercancel', event => { if (pointerDrag?.pointerId === event.pointerId) { pointerDrag = null; selectedTarget = null; render(); } });
    board?.addEventListener('click', event => {
      const node = event.target.closest?.('[data-tower]');
      const index = node ? Number(node.dataset.tower) : indexAtPoint(event);
      if (event.detail !== 0 && index !== null && index === lastPointerSource && performance.now() - lastPointerHandledAt < 500) return;
      if (index !== null) updateSelection(index);
    });
    board?.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { const node = event.target.closest?.('[data-tower]'); if (node) { event.preventDefault(); updateSelection(Number(node.dataset.tower)); } } });
    $('towerSendButton')?.addEventListener('click', () => { const count = Number($('towerSendCount')?.value || 1); sendAction({ type: 'send', from: selectedSource, to: selectedTarget, count }); });
    $('towerUpgradeButton')?.addEventListener('click', () => sendAction({ type: 'upgrade', tower: selectedSource }));
    $('towerSendCount')?.addEventListener('input', () => updateUi());
  }
  async function refreshLeaderboard() {
    const box = $('towerLeaderboard'); if (!box) return;
    try {
      const result = await cfg.api('rpc/arcade_list_tower_leaderboard', { method: 'POST', body: {}, prefer: 'return=representation' });
      const rows = Array.isArray(result) ? result : result ? [result] : [];
      box.replaceChildren();
      if (!rows.length) { const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Noch keine Ranglisteneinträge.'; box.append(empty); return; }
      rows.forEach((row, index) => {
        const div = document.createElement('div'); div.className = 'towerRankRow';
        const pos = document.createElement('span'); pos.textContent = `#${index + 1}`;
        const name = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = row.display_name || 'Spieler'; const small = document.createElement('small'); small.textContent = `${row.rank_name || rankFor(Number(row.rank_points) || 0)} · ${row.wins || 0} Siege`; name.append(strong, small);
        const points = document.createElement('em'); points.textContent = `${Number(row.rank_points || 0).toLocaleString('de-DE')} RP`;
        div.append(pos, name, points); box.append(div);
      });
    } catch (error) { box.replaceChildren(); const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Rangliste wird nach der Supabase-Einrichtung verfügbar.'; box.append(empty); }
  }
  function init(options) {
    cfg = options || {}; bindUi(); updateUi();
    const params = new URLSearchParams(location.search); const code = params.get('turm');
    if (code && $('towerJoinCode')) $('towerJoinCode').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    refreshLeaderboard();
  }
  global.SchreibbotTowerGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshLeaderboard, refreshPublicRooms };
})(window);
