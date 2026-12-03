/* Schreibbot game 6: Tower Command.
 * Local bot matches are client-side. Online rooms use a host-authoritative state relay
 * and a validated, authenticated action queue stored by Supabase RPCs.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const sound = name => { const audio = global.SchreibbotArcadeAudio; audio?.unlock?.(); return audio?.play(name); };
  const SAVE_KEY = 'schreibbot-tower-command-v1';
  const BASE_NODES = [
    { x: 118, y: 250, name: 'Basis A' },
    { x: 322, y: 150, name: 'Außenposten 1' },
    { x: 322, y: 350, name: 'Außenposten 2' },
    { x: 574, y: 250, name: 'Außenposten 3' },
    { x: 824, y: 250, name: 'Basis B' }
  ];
  const MAP_THEMES = [
    { name: 'Grüne Auen', sky: '#b8dce8', far: '#779b91', near: '#557d68', ground: '#6f9c61', path: '#bea477', glow: '#f1dfb8' },
    { name: 'Hochgebirge', sky: '#a9c5d6', far: '#a6b8bf', near: '#708795', ground: '#8b9b8a', path: '#b6bec2', glow: '#eef5ed' },
    { name: 'Wüstenpass', sky: '#efd0a0', far: '#c69a6d', near: '#9e744f', ground: '#b98757', path: '#d8b27b', glow: '#fff0cc' },
    { name: 'Dämmerwald', sky: '#8da6b1', far: '#526b64', near: '#344e48', ground: '#456b4c', path: '#9c8869', glow: '#d6d7bd' },
    { name: 'Vulkanfels', sky: '#b69b91', far: '#6e6667', near: '#4e4a4b', ground: '#65544c', path: '#ad8067', glow: '#f1c49b' }
  ];
  const MAX_TOWER_LEVEL = 8;
  const TOWER_ARCHITECTURES = ['Rundturm', 'Kastell', 'Wachhaus', 'Bastion', 'Spitzwacht'];
  const troopCapFor = (stage, level = 1) => 17 + Math.floor((Math.max(1, Number(stage) || 1) - 1) / 5) * 2 + (Math.max(1, Number(level) || 1) - 1) * 2;
  // The Level-1 cap is 17 total troops. Upgrade costs are deliberately below
  // the available garrison, so a full level-1 tower can always be upgraded.
  const upgradeCostFor = level => 4 + Math.max(1, Math.floor(Number(level) || 1)) * 2;
  function buildCampaignMap(level) {
    const stage = Math.max(1, Math.min(50, Math.floor(Number(level) || 1)));
    const middleCount = Math.min(7, 3 + Math.floor((stage - 1) / 8));
    const nodes = [{ x: 84, y: 250, name: 'Startturm' }];
    const landmarkNames = ['Wachturm', 'Felsenturm', 'Waldturm', 'Außenposten', 'Pass-Turm', 'Klippenwacht', 'Ruinenturm', 'Hafenturm', 'Vulkanwacht', 'Schneeturm'];
    for (let i = 1; i <= middleCount; i++) {
      const ratio = i / (middleCount + 1);
      // Each of the 50 stages gets its own seeded skyline rather than repeating
      // a five-map template. The chain always remains connected and playable.
      const x = 84 + 772 * ratio + Math.sin(stage * 1.37 + i * 2.11) * 18;
      const waveA = Math.sin(stage * .73 + i * 2.17) * 108;
      const waveB = Math.cos(stage * .31 + i * 1.61) * 54;
      const stepped = (((stage * 17 + i * 29) % 181) - 90) * .78;
      let y = 250 + waveA * .58 + waveB * .42 + stepped * .34;
      if (stage % 6 === 0) y = 250 + Math.sin(i * 1.9 + stage) * (72 + (i % 3) * 24);
      if (stage % 6 === 1) y = 250 + Math.cos(i * .8 + stage * .6) * 126;
      if (stage % 6 === 2) y = i % 2 ? 142 + ((stage * i * 7) % 74) : 330 - ((stage + i * 11) % 62);
      if (stage % 6 === 3) y = 250 + ((i % 3) - 1) * (92 + ((stage + i) % 4) * 20);
      if (stage % 6 === 4) y = 250 + Math.sin((stage + i * 3) * .47) * 132;
      if (stage % 6 === 5) y = 250 + Math.cos(stage * .29 + i * 2.6) * 100 + (i % 2 ? -34 : 34);
      y = Math.max(150, Math.min(350, y));
      const name = landmarkNames[(stage * 3 + i * 7) % landmarkNames.length];
      nodes.push({ x, y, name: `${name} ${i}` });
    }
    nodes.push({ x: 856, y: 250, name: 'Gegnerbasis' });
    // Roads are a connected, left-to-right campaign route. Each edge only joins
    // adjacent points, so paths never cross or overlap; branching is avoided unless
    // a future map explicitly adds a shared junction node.
    const edges = [];
    for (let i = 0; i < nodes.length - 1; i++) edges.push([i, i + 1]);
    const theme = MAP_THEMES[(stage - 1) % MAP_THEMES.length];
    const layouts = ['Schlangenpass', 'Doppelgrat', 'Waldkreuzung', 'Höhenring', 'Vulkanpfad', 'Frostgrat', 'Sandmeer', 'Nebelwald', 'Aschepass', 'Adlerklippe'];
    return { level: stage, nodes, edges, theme, title: `${layouts[(stage * 7 + stage % 3) % layouts.length]} ${String(stage).padStart(2, '0')}`, middleCount };
  }
  let currentMap = buildCampaignMap(1);
  let NODES = currentMap.nodes;
  function useMapForState(stateValue = state) {
    const level = Math.max(1, Math.min(50, Math.floor(Number(stateValue?.level) || 1)));
    if (!currentMap || currentMap.level !== level) currentMap = buildCampaignMap(level);
    NODES = currentMap.nodes;
    return currentMap;
  }
  const COLORS = { p1: '#3179b9', p2: '#d66c46', neutral: '#8293a5' };
  const LABELS = { p1: 'Du', p2: 'Gegner', neutral: 'Neutral' };
  const RANKS = [
    { min: 0, name: 'Recruit' }, { min: 100, name: 'Private' }, { min: 250, name: 'Corporal' },
    { min: 450, name: 'Sergeant' }, { min: 700, name: 'Lieutenant' }, { min: 1000, name: 'Captain' }, { min: 1400, name: 'Marshal' }
  ];

  let cfg = null, active = false, frameId = 0, lastTime = 0, pollTimer = 0, publishTimer = 0;
  let room = null, userId = null, mySide = 'p1', botMode = false, botNextAt = 0;
  let state = null, selectedSource = null, selectedTarget = null, selectedSources = [], lastActionIds = new Set(), lastPublish = 0;
  let roomPollBusy = false, roomPublishBusy = false;
  let resultRecorded = false, gameMessage = '', serverResultPending = false, serverResultDone = false;
  let pointerDrag = null, lastPointerSource = null, lastPointerHandledAt = 0;
  let localProfile = loadProfile();

  function loadProfile() {
    try {
      const p = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (p && typeof p === 'object') return { points: Math.max(0, Number(p.points) || 0), wins: Math.max(0, Number(p.wins) || 0), losses: Math.max(0, Number(p.losses) || 0), unlockedLevel: Math.max(1, Math.min(50, Math.floor(Number(p.unlockedLevel) || 1))), name: String(p.name || 'Spieler').slice(0, 20) };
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
  function showTowerView(view = 'menu', focus = '') {
    const game = view === 'game';
    const menu = $('towerMainMenu'), content = $('towerGameContent');
    if (menu) menu.hidden = game;
    if (content) content.hidden = !game;
    if (game && focus) {
      const target = focus === 'campaign' ? $('towerCampaignGrid') : focus === 'online' ? $('towerCreatePrivate') : focus === 'rank' ? $('towerLeaderboard') : null;
      if (target) global.setTimeout(() => target.scrollIntoView?.({ behavior: 'smooth', block: 'center' }), 70);
    }
  }
  function initialState(level = 1) {
    const stage = Math.max(1, Math.min(50, Math.floor(Number(level) || 1)));
    const map = buildCampaignMap(stage); currentMap = map; NODES = map.nodes;
    const towers = map.nodes.map((node, index) => {
      const type = (stage * 3 + index * 2) % 5;
      if (index === 0) return { owner: 'p1', troops: 12, troopsGenerated: 12, troopCap: troopCapFor(stage, 1), type, level: 1, productionProgress: 0 };
      if (index === map.nodes.length - 1) { const troops = 12 + Math.floor(stage * .55); return { owner: 'p2', troops, troopsGenerated: troops, troopCap: Math.max(troops, troopCapFor(stage, 1) + Math.floor(stage * .3)), type, level: 1, productionProgress: 0 }; }
      const difficulty = 5 + Math.floor(stage * .72) + (index % 3) * 3;
      const level = Math.min(5, 1 + Math.floor(stage / 13) + (index % 2));
      return { owner: 'neutral', troops: difficulty, troopsGenerated: difficulty, troopCap: Math.max(difficulty, troopCapFor(stage, level)), type, level, productionProgress: 0 };
    });
    return {
      level: stage, mapTitle: map.title, towers,
      moves: [], projectiles: [], elapsed: 0, production: 0, winner: null, status: 'playing', actionSeq: 0
    };
  }
  function edgesFor(stateValue = state) { return useMapForState(stateValue).edges; }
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
    const tower = state.towers[node];
    if (!tower) return;
    if (tower.owner === mySide) {
      if (selectedSources.includes(node)) {
        if (selectedSources.length > 1) selectedSources = selectedSources.filter(value => value !== node);
        else selectedSources = [];
      } else if (selectedSources.length && selectedSources.some(source => Boolean(pathBetween(source, node, mySide)))) {
        selectedSources.push(node);
      } else selectedSources = [node];
      selectedSource = selectedSources[0] ?? null; selectedTarget = null; sound('select');
      tell(selectedSources.length > 1
        ? `${selectedSources.length} Truppenquellen verbunden: ${selectedSources.map(i => NODES[i].name).join(' · ')}. Ziehe jetzt auf einen Ziel-Turm.`
        : selectedSource === null ? 'Auswahl aufgehoben.' : `Quelle: ${NODES[selectedSource].name}. Du kannst weitere eigene Türme auswählen und anschließend ein Ziel ziehen.`);
      renderBoard(); updateUi(); return;
    }
    if (!selectedSources.length) { tell('Wähle zuerst einen oder mehrere eigene Türme aus.', 'error'); return; }
    const routes = selectedSources.filter(source => canSend(mySide, source, node));
    if (!routes.length) { tell('Kein freier Weg: Das Ziel muss über eigene Zwischentürme erreichbar sein.', 'error'); return; }
    selectedTarget = node; sound('target'); renderBoard(); updateUi();
    tell(`${routes.length} Quelle(n) → ${NODES[node].name}. Beim Ziehen werden automatisch 50 % der Truppen jeder Quelle gesendet.`);
  }
  async function sendHalfFromSources(sources, target) {
    const valid = [...new Set(sources)].filter(source => canSend(mySide, source, target));
    if (!valid.length) { tell('Keine ausgewählte Truppenquelle kann dieses Ziel erreichen.', 'error'); return; }
    let sent = 0;
    for (const from of valid) {
      const available = Math.max(0, Math.floor(Number(state?.towers?.[from]?.troops) || 0));
      const count = Math.floor(available / 2);
      if (count < 1) continue;
      await sendAction({ type: 'send', from, to: target, count, keepSelection: true });
      sent += count;
    }
    selectedSources = []; selectedSource = null; selectedTarget = null;
    if (sent) tell(`${sent} Truppen aus ${valid.length} Türmen sind gemeinsam unterwegs.`, 'success');
    render(); updateUi();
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
    if (!tower || tower.owner !== side || tower.level >= MAX_TOWER_LEVEL || tower.upgradeTimer > 0 || tower.pendingLevel) return false;
    const cost = upgradeCostFor(tower.level);
    if (tower.troops < cost + 1) return false;
    tower.troops -= cost;
    tower.productionProgress = 0;
    tower.pendingLevel = tower.level + 1;
    tower.upgradeTimer = 3.6;
    tower.building = true;
    sound(side === mySide ? 'towerUpgrade' : 'enemyUpgrade');
    return true;
  }
  function resolveMove(move) {
    const target = state.towers[move.to]; if (!target) return false;
    const previousOwner = target.owner;
    const survivors = Math.max(0, Math.floor(Number(move.count) || 0));
    if (target.owner === move.owner) {
      target.troops += survivors;
      sound('troopsArrive');
      return false;
    }
    const defenders = Math.max(0, Math.floor(Number(target.troops) || 0));
    if (survivors > defenders) {
      target.owner = move.owner;
      target.troops = survivors - defenders;
      target.pendingLevel = null; target.upgradeTimer = 0; target.building = false; target.productionProgress = 0;
      // A captured tower starts with its surviving garrison and then refills
      // normally up to the tower's current capacity.
      target.troopsGenerated = target.troops;
      target.troopCap = Math.max(target.troops, troopCapFor(state.level, target.level));
    } else if (survivors === defenders) {
      target.owner = 'neutral';
      target.troops = 0; target.troopsGenerated = 0;
      target.pendingLevel = null; target.upgradeTimer = 0; target.building = false; target.productionProgress = 0;
    } else {
      target.troops = defenders - survivors;
    }
    const captured = previousOwner !== target.owner && target.owner === move.owner;
    sound(captured ? 'capture' : 'troopsArrive');
    return captured;
  }
  function checkWinner() {
    if (!state?.towers?.length) return null;
    // Never end a match while soldiers or arrows are still in flight. A last
    // surviving squad may capture a tower again, even after its owner lost all keeps.
    if ((state.moves || []).some(move => Number(move.count) > 0) || (state.projectiles || []).length) return null;
    const ownsP1 = state.towers.some(tower => tower.owner === 'p1');
    const ownsP2 = state.towers.some(tower => tower.owner === 'p2');
    if (!ownsP1) return 'p2';
    if (!ownsP2) return 'p1';
    if (state.towers.every(tower => tower.owner === 'p1')) return 'p1';
    if (state.towers.every(tower => tower.owner === 'p2')) return 'p2';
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
    const step = Math.min(.25, Math.max(0, dt));
    const completedBuilds = new Set();
    state.towers.forEach(tower => {
      const wasBuilding = Boolean(tower.pendingLevel && tower.upgradeTimer > 0);
      tower.upgradeTimer = Math.max(0, (Number(tower.upgradeTimer) || 0) - step);
      tower.shotCooldown = Math.max(0, (Number(tower.shotCooldown) || 0) - step);
      if (wasBuilding && tower.upgradeTimer <= 0 && tower.pendingLevel) {
        tower.level = Math.min(MAX_TOWER_LEVEL, Number(tower.pendingLevel) || tower.level + 1);
        tower.troopCap = Math.max(Number(tower.troops) || 0, troopCapFor(state.level, tower.level));
        tower.pendingLevel = null; tower.building = false; tower.upgradeFlash = .9;
        tower.productionProgress = 0;
        completedBuilds.add(tower);
        sound(tower.owner === mySide ? 'towerUpgrade' : 'enemyUpgrade');
      }
      tower.upgradeFlash = Math.max(0, (Number(tower.upgradeFlash) || 0) - step);
    });
    state.elapsed += step;
    // Each tower owns its own production clock. The clock stops while the
    // scaffold is up and restarts only after construction has fully completed.
    state.towers.forEach(tower => {
      if (tower.owner === 'neutral' || tower.pendingLevel || tower.upgradeTimer > 0 || completedBuilds.has(tower)) return;
      const cap = Math.max(1, Number(tower.troopCap) || troopCapFor(state.level, tower.level));
      // Production fills the current garrison, not a lifetime production quota.
      // Sending troops away therefore opens space for the tower to recruit again.
      const currentTroops = Math.max(0, Math.floor(Number(tower.troops) || 0));
      if (tower.troopsGenerated === undefined || tower.troopsGenerated === null) {
        tower.troopsGenerated = currentTroops;
      }
      tower.troopsGenerated = Math.max(0, Number(tower.troopsGenerated) || 0);
      const remainingProduction = Math.max(0, cap - currentTroops);
      if (remainingProduction <= 0) { tower.productionProgress = 0; return; }
      tower.productionProgress = Math.max(0, Number(tower.productionProgress) || 0) + step;
      if (tower.productionProgress >= 1) {
        const seconds = Math.floor(tower.productionProgress);
        tower.productionProgress -= seconds;
        const amount = Math.min(remainingProduction, Math.max(1, Number(tower.level) || 1) * seconds);
        tower.troops = currentTroops + amount;
        // Retained for compatibility with older saved/online states. This value
        // is informational only and never blocks future recruitment.
        tower.troopsGenerated += amount;
        if (tower.troops >= cap) tower.productionProgress = 0;
      }
    });
    state.moves.forEach((move, index) => {
      move.path ||= [move.from, move.to]; move.initialCount ||= move.count; move.elapsed = (Number(move.elapsed) || 0) + step;
      move.travelDuration ||= Number(move.duration) || 1.4; move.launchGap ??= .025; move.duration ||= move.travelDuration + Math.max(0, move.count - 1) * move.launchGap;
      move.id ||= `legacy-${state.actionSeq || 0}-${index}`;
      move.progress = Math.min(1, move.elapsed / move.duration);
    });
    // Every non-friendly (or neutral) tower automatically fires cartoon arrows at
    // nearby marching units. Hits remove exactly one visible soldier from the squad.
    state.towers.forEach((tower, index) => {
      if ((Number(tower.shotCooldown) || 0) > 0 || tower.pendingLevel || tower.upgradeTimer > 0) return;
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
      const towerHeight = 78 + Math.max(1, Number(tower.level) || 1) * 5.2;
      state.projectiles.push({ id: `arrow-${++state.actionSeq}`, moveId: target.move.id, targetIndex: target.soldierIndex, fromX: node.x + (tower.owner === 'p1' ? 2 : -2), fromY: node.y - towerHeight + 37, toX: target.soldier.x, toY: target.soldier.y - 6, progress: 0, duration: .34 });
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
    const stage = Math.max(1, Number(state.level) || 1);
    const power = Math.min(1, (stage - 1) / 49);
    const sources = state.towers.map((tower, index) => ({ tower, index }))
      .filter(item => item.tower.owner === 'p2' && item.tower.troops >= 7 + Math.floor(power * 5))
      .sort((a, b) => b.tower.troops - a.tower.troops);
    if (!sources.length) return;
    const source = sources[0];
    const options = neighborsOf(source.index).filter(index => state.towers[index].owner !== 'p2');
    if (!options.length) {
      const own = state.towers.findIndex(t => t.owner === 'p2' && t.level < MAX_TOWER_LEVEL && t.troops >= 24 + Math.floor(power * 25));
      if (own >= 0 && Math.random() > .15 + (1 - power) * .25) applyUpgrade('p2', own);
      return;
    }
    const targets = options.map(index => ({ index, tower: state.towers[index] })).sort((a, b) => {
      const score = item => (item.tower.owner === 'p1' ? 100 : 0) + item.tower.level * 2 + item.tower.troops * (item.tower.owner === 'p1' ? 1 : .45);
      return score(a) - score(b);
    });
    const target = targets[Math.min(targets.length - 1, Math.floor(Math.random() * (power > .72 ? Math.min(2, targets.length) : targets.length)))].index;
    const ratio = .38 + power * .40 + Math.random() * (.13 - power * .05);
    const count = Math.max(2, Math.floor(source.tower.troops * Math.min(.88, ratio)));
    applySend('p2', source.index, target, count);
  }
  async function rpc(name, body) {
    if (!cfg?.api) throw new Error('Die Supabase-Spielverbindung ist nicht verfügbar.');
    return rowOf(await cfg.api(`rpc/${name}`, { method: 'POST', body, prefer: 'return=representation' }));
  }
  function renderBoard() {
    const svg = $('towerBoard'); if (!svg || !state) return;
    useMapForState(state);
    const chunks = [
      `<defs>
        <linearGradient id="towerStoneBody" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3ead4"/><stop offset=".48" stop-color="#c6b99f"/><stop offset="1" stop-color="#697783"/></linearGradient>
        <linearGradient id="towerStoneFront" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#eee5d1"/><stop offset="1" stop-color="#8d9aa0"/></linearGradient>
        <linearGradient id="towerRoof" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8299a9"/><stop offset="1" stop-color="#263e54"/></linearGradient>
        <filter id="castleShadow" x="-40%" y="-40%" width="180%" height="190%"><feDropShadow dx="0" dy="8" stdDeviation="5" flood-color="#091622" flood-opacity=".48"/></filter>
        <linearGradient id="towerSceneShade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#071522" stop-opacity=".18"/><stop offset="1" stop-color="#081b24" stop-opacity=".42"/></linearGradient>
      </defs>`,
      `<image href="./tower-battlefield.webp?v=165" x="0" y="0" width="940" height="500" preserveAspectRatio="xMidYMid slice"/>`,
      `<rect x="0" y="0" width="940" height="500" fill="url(#towerSceneShade)"/>`,
      `<path d="M0 430 Q170 392 310 424 T610 422 T940 405 V500 H0Z" fill="#17302d" opacity=".26"/>`
    ];
    // Stone roads connect the castles; their glowing dashed centre makes legal routes clear.
    edgesFor().forEach(([a, b]) => {
      const A = NODES[a], B = NODES[b];
      chunks.push(`<line class="towerPathBase" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/><line class="towerPath" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/><line class="towerPathGlow" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/>`);
    });
    // The photorealistic battlefield is the environment; architecture and routes are live SVG objects.
    const mapTheme = currentMap.theme;
    // Every captured point is a single, fully formed watchtower. Its silhouette,
    // stonework, battlements and archer gallery change as the tower is upgraded.
    const badgeChunks = [];
    state.towers.forEach((tower, index) => {
      const node = NODES[index], selected = selectedSources.includes(index) || index === selectedSource || index === selectedTarget;
      const ownerColor = COLORS[tower.owner] || COLORS.neutral;
      const banner = tower.owner === 'p1' ? '#2b78bd' : tower.owner === 'p2' ? '#d95f43' : '#8293a5';
      const level = Math.max(1, Math.min(MAX_TOWER_LEVEL, Number(tower.level) || 1));
      const height = 74 + level * 7.2;
      const top = -height;
      const width = 23 + level * 1.42;
      const towerType = Math.abs(Number(tower.type ?? ((currentMap.level + index * 2) % 5))) % 5;
      const shellShapes = [
        `<path d="M-${width+8} 48 Q-${width+3} 35 -${width-1} 20 L-${width-2} ${top+24} Q0 ${top-5} ${width-2} ${top+24} L${width-1} 20 Q${width+3} 35 ${width+8} 48 Q0 64 -${width+8} 48Z" fill="url(#towerStoneBody)" stroke="#46535a" stroke-width="3"/>`,
        `<path d="M-${width+5} 49 L-${width+width*.24} 29 L-${width} ${top+22} L${width} ${top+22} L${width+width*.24} 29 L${width+5} 49 L0 64Z" fill="url(#towerStoneBody)" stroke="#45535d" stroke-width="3"/><path d="M-${width+width*.55} 22 L-${width+width*.38} ${top+22} H${width+width*.38} L${width+width*.55} 22" fill="none" stroke="#ede4cf" stroke-width="3"/>`,
        `<path d="M-${width+3} 48 Q-${width+1} 29 -${width-1} 18 L-${width-4} ${top+25} Q0 ${top+6} ${width-4} ${top+25} L${width-1} 18 Q${width+1} 29 ${width+3} 48Z" fill="url(#towerStoneBody)" stroke="#46535a" stroke-width="3"/><path d="M-${width+12} ${top+34} Q0 ${top+18} ${width+12} ${top+34}" fill="none" stroke="#78583d" stroke-width="5"/>`,
        `<path d="M-${width+16} 48 L-${width+width*.75} 23 L-${width-1} ${top+27} Q0 ${top-2} ${width-1} ${top+27} L${width+width*.75} 23 L${width+16} 48 L0 65Z" fill="url(#towerStoneBody)" stroke="#46535a" stroke-width="3"/><path d="M-${width+8} 30 L-${width+2} 42 M${width+8} 30 L${width+2} 42" stroke="#e3d8c3" stroke-width="3"/>`,
        `<path d="M-${width-2} 49 L-${width-8} 12 L-${width-5} ${top+23} Q0 ${top-12} ${width-5} ${top+23} L${width-8} 12 L${width-2} 49 L0 63Z" fill="url(#towerStoneBody)" stroke="#46535a" stroke-width="3"/><path d="M-${width-7} ${top+38} Q0 ${top+22} ${width-7} ${top+38}" fill="none" stroke="#d6bd82" stroke-width="4"/>`
      ];
      const shell = shellShapes[towerType];
      const archer = `
        <path d="M-15 ${top+19} Q0 ${top+4} 15 ${top+19} L14 ${top+51} H-14Z" fill="#101f29" stroke="#d7d0bc" stroke-width="2.5"/>
        <g class="towerArcherInside">
          <path d="M-7 ${top+48} L-6 ${top+30} Q0 ${top+23} 6 ${top+30} L7 ${top+48}Z" fill="${banner}" stroke="#273b49" stroke-width="1.1"/>
          <circle cx="0" cy="${top+25}" r="4.7" fill="#d5a77e" stroke="#614735" stroke-width="1"/>
          <path d="M5 ${top+27} Q15 ${top+34} 6 ${top+43} M5 ${top+27} L6 ${top+43}" fill="none" stroke="#c59c61" stroke-width="1.8"/>
          <path d="M4 ${top+36} L13 ${top+32}" stroke="#68492e" stroke-width="1.6"/>
        </g>
        <path d="M-15 ${top+19} Q0 ${top+4} 15 ${top+19}" fill="none" stroke="#e5dbc6" stroke-width="3"/>
      `;
      const body = `
        <ellipse cx="0" cy="49" rx="${width+12}" ry="12" fill="#091a1f" opacity=".38"/>
        ${shell}
        <path d="M-${width-4} 35 L-${width-3} ${top+26} Q0 ${top+5} ${width-3} ${top+26} L${width-4} 35Z" fill="url(#towerStoneFront)" opacity=".78"/>
        <path d="M-${width-2} ${top+27} Q0 ${top+7} ${width-2} ${top+27}" fill="none" stroke="#f1e8d4" stroke-width="3"/>
        <path d="M-${width-3} 9 H${width-3} M-${width-4} 25 H${width-4} M-${width-5} 40 H${width-5}" stroke="#7a807d" stroke-width="1.5" opacity=".72"/>
        <path d="M-10 48 V${top+56} M10 48 V${top+56}" stroke="#777f7e" stroke-width="2" opacity=".55"/>
        <path d="M-${width+8} 45 Q0 58 ${width+8} 45" fill="none" stroke="#e6d9c0" stroke-width="4"/>
        ${archer}
      `;
      // Each tier is a coherent architectural redesign of the same single tower.
      // There are no stacked cubes or loose block props.
      const parapet = level <= 2 ? `
        <path d="M-${width+3} ${top+24} Q0 ${top+7} ${width+3} ${top+24} L${width+2} ${top+12} Q0 ${top-2} -${width-2} ${top+12} L-${width+3} ${top+24}Z" fill="#cfc9b7" stroke="#566067" stroke-width="2.6"/>
        <path d="M-${width-2} ${top+10} H${width-2}" stroke="#f2ead9" stroke-width="3"/>
        <path d="M-18 ${top+11} V${top+2} H-10 V${top+11} M-4 ${top+8} V${top-1} H4 V${top+8} M10 ${top+11} V${top+2} H18 V${top+11}" fill="#cfc9b7" stroke="#566067" stroke-width="2"/>` : '';
      const balcony = level >= 3 ? `
        <path d="M-${width+14} ${top+31} Q0 ${top+12} ${width+14} ${top+31} L${width+13} ${top+38} Q0 ${top+21} -${width-13} ${top+38}Z" fill="#b9b2a1" stroke="#59656a" stroke-width="2.5"/>
        <path d="M-${width+12} ${top+39} V${top+48} M${width+12} ${top+39} Q0 ${top+23} ${width+12} ${top+39}" fill="none" stroke="#e7ddc9" stroke-width="2.2"/>` : '';
      const roof = level < 4 ? '' : level < 6 ? `
        <path d="M-${width+8} ${top+19} L0 ${top-28} L${width+8} ${top+19}Z" fill="url(#towerRoof)" stroke="#354a58" stroke-width="3"/>
        <path d="M-13 ${top+2} Q0 ${top-8} 13 ${top+2}" fill="none" stroke="#e4e6df" stroke-width="2.5"/>
        <path d="M0 ${top-28} V${top-44}" stroke="#59472c" stroke-width="2.5"/>
        <path d="M1 ${top-43} Q18 ${top-38} 23 ${top-31} Q12 ${top-29} 1 ${top-34}Z" fill="${banner}" stroke="#fff0d0" stroke-width="1.5"/>` : `
        <path d="M-${width+11} ${top+20} Q0 ${top-7} ${width+11} ${top+20} L0 ${top-49}Z" fill="url(#towerRoof)" stroke="#344b58" stroke-width="3.2"/>
        <path d="M-${width+12} ${top+20} Q0 ${top-2} ${width+12} ${top+20}" fill="none" stroke="#e7d6a5" stroke-width="4"/>
        <path d="M0 ${top-49} V${top-64}" stroke="#60472c" stroke-width="3"/>
        <path d="M1 ${top-63} Q22 ${top-57} 28 ${top-49} Q15 ${top-46} 1 ${top-52}Z" fill="#edc85f" stroke="#fff1bb" stroke-width="2"/><path d="M-18 ${top+19} Q0 ${top+5} 18 ${top+19}" fill="none" stroke="#e6c46c" stroke-width="4"/>`;
      const architectureAccent = towerType === 0
        ? `<path d="M-${width+6} ${top+35} Q0 ${top+17} ${width+6} ${top+35}" fill="none" stroke="#8a6c45" stroke-width="3"/>`
        : towerType === 1
          ? `<path d="M-${width+5} 24 L-${width+15} 42 L-${width+9} 49 M${width+5} 24 L${width+15} 42 L${width+9} 49" fill="none" stroke="#d8c69f" stroke-width="4"/><path d="M-${width+2} ${top+27} H${width+2}" stroke="#657885" stroke-width="4"/>`
          : towerType === 2
            ? `<path d="M-${width+15} ${top+38} Q0 ${top+22} ${width+15} ${top+38} M-${width+16} ${top+42} Q0 ${top+26} ${width+16} ${top+42}" fill="none" stroke="#80593b" stroke-width="3"/>`
            : towerType === 3
              ? `<path d="M-${width+17} 18 L-${width+24} 42 L-${width+14} 52 M${width+17} 18 L${width+24} 42 L${width+14} 52" fill="none" stroke="#d3c7ac" stroke-width="4"/><path d="M-${width+12} 27 H${width+12}" stroke="#f0dfbd" stroke-width="3"/>`
              : `<path d="M-${width-3} ${top+44} Q0 ${top+27} ${width-3} ${top+44}" fill="none" stroke="#c7a45e" stroke-width="4"/><path d="M0 ${top-48} V${top-60}" stroke="#e4d6b8" stroke-width="2"/>`;
      const reinforced = level >= 5 ? `
        <path d="M-${width+3} 17 Q-${width+17} 23 -${width+14} 43 L-${width+7} 47 L-${width+1} 26Z M${width+3} 17 Q${width+17} 23 ${width+14} 43 L${width+7} 47 L${width+1} 26Z" fill="#687780" stroke="#d6d3c7" stroke-width="2"/>
        <path d="M-${width+8} 22 V42 M${width+8} 22 V42" stroke="#e5c46e" stroke-width="2.5"/>
        <path d="M-${width+2} 31 Q0 42 ${width+2} 31" fill="none" stroke="#e9dfc9" stroke-width="4"/>` : '';
      const crownBelt = level >= 7 ? `
        <path d="M-${width+7} ${top+45} Q0 ${top+30} ${width+7} ${top+45}" fill="none" stroke="#e2bd62" stroke-width="5"/>
        <path d="M-${width+5} 12 Q0 22 ${width+5} 12" fill="none" stroke="#e6d9bb" stroke-width="4"/>
        <path d="M-${width+12} ${top+19} L-${width+18} ${top+11} M${width+12} ${top+19} L${width+18} ${top+11}" stroke="#ddc27b" stroke-width="3" stroke-linecap="round"/>` : '';
      const upgradeScaffold = tower.pendingLevel ? `
        <g class="towerUpgradeScaffold">
          <path class="scaffoldWood" d="M-${width+22} 54 V${top-14} M${width+22} 54 V${top-14} M-${width+22} ${top+17} H${width+22} M-${width+22} ${top-14} H${width+22} M-${width+22} 18 L${width+22} ${top+17} M${width+22} 18 L-${width+22} ${top+17} M-10 ${top-16} H10"/>
          <path class="scaffoldMetal" d="M-${width+27} ${top-14} H${width+27} M-${width+27} 54 H${width+27} M-${width+22} ${top+17} L${width+22} ${top-14} M${width+22} ${top+17} L-${width+22} ${top-14}"/>
          <g class="towerHammer" transform="translate(${width+32} ${top+6})"><path d="M0 0 L-14 17" stroke="#4b3828" stroke-width="5.5" stroke-linecap="round"/><path d="M-22 8 L-6 -6 L2 2 L-14 17Z" fill="#cbd4d8" stroke="#46535b" stroke-width="2.5"/><path d="M-18 6 L-8 -3" stroke="#fff" stroke-width="1.5"/></g>
          <text class="towerUpgradeText" x="0" y="-${height+34}">BAU</text>
        </g>` : '';
      chunks.push(`<g class="towerNode${selected ? ' selected' : ''}" data-tower="${index}" tabindex="0" role="button" aria-label="${node.name}, ${LABELS[tower.owner]}, ${Math.floor(tower.troops)} Truppen, Level ${level}" transform="translate(${node.x} ${node.y})">
        <path class="towerHitArea" d="M-65 77 L-58 -100 Q-58 -122 0 -129 Q58 -122 58 -100 L65 77 Q0 99 -65 77Z" fill="transparent" stroke="none" pointer-events="all"/>
        <path class="towerSelectHalo" d="M-58 58 L-50 -54 Q-43 -91 0 -102 Q43 -91 50 -54 L58 58 Q0 82 -58 58Z" fill="transparent" stroke="transparent" pointer-events="none"/>
        <ellipse cx="0" cy="72" rx="48" ry="10" fill="#233c2c" opacity=".25"/>
        <g filter="url(#castleShadow)">
          ${body}
          ${architectureAccent}
          ${reinforced}
          ${crownBelt}
          ${parapet}
          ${balcony}
          ${roof}
          <path d="M0 ${top+10} V${top-16}" stroke="#4c3a2a" stroke-width="2.4"/><path d="M1 ${top-15} Q15 ${top-11} 20 ${top-5} Q8 ${top-3} 1 ${top-7}Z" fill="${banner}" stroke="#fff0d0" stroke-width="1.4"/>
        </g>
        ${upgradeScaffold}
        ${tower.upgradeFlash > 0 ? `<circle cx="0" cy="${top+8}" r="${22 + (1-tower.upgradeFlash)*18}" fill="none" stroke="#ffe49a" stroke-width="3" opacity="${tower.upgradeFlash}"/>` : ''}
      </g>`);
      // Badges are rendered after all towers, so a nearby tower can never hide troop count or level.
      badgeChunks.push(`<g class="towerCounterOverlay" transform="translate(${node.x} ${node.y+68})"><rect x="-28" y="-12" width="56" height="24" rx="12" fill="#fff9dd" stroke="#3d5148" stroke-width="2.6"/><text x="0" y="5" fill="#183b35" font-family="system-ui,sans-serif" font-size="17" font-weight="1000" text-anchor="middle" dominant-baseline="middle">${Math.min(999, Math.floor(tower.troops))}</text></g>`);
      badgeChunks.push(`<g class="towerLevelOverlay" transform="translate(${node.x} ${node.y+top-24})"><rect x="-31" y="-10" width="62" height="20" rx="10" fill="#142f42" stroke="#f3d28b" stroke-width="2.4"/><text x="0" y="4" fill="#fff1c7" font-family="system-ui,sans-serif" font-size="9" font-weight="1000" text-anchor="middle" dominant-baseline="middle" letter-spacing=".35">LEVEL ${level}</text></g>`);
    });
    chunks.push(...badgeChunks);
    if (selectedSources.length > 1) {
      for (let i = 1; i < selectedSources.length; i++) {
        const A = NODES[selectedSources[i - 1]], B = NODES[selectedSources[i]];
        chunks.push(`<line class="towerMultiSourceLink" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/>`);
      }
    }
    if (selectedTarget !== null && selectedSources.length) {
      selectedSources.filter(source => canSend(mySide, source, selectedTarget)).forEach(source => {
        const A=NODES[source], B=NODES[selectedTarget];
        chunks.push(`<line class="towerTargetPreview" x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}"/>`);
      });
    }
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
    set('towerPlayerRankMini', rankFor(localProfile.points).toUpperCase());
    const playerNameInput = $('towerPlayerName'); if (playerNameInput && playerNameInput.dataset.initialized !== 'yes') { playerNameInput.value = cleanName(localProfile.name); playerNameInput.dataset.initialized = 'yes'; }
    set('towerSelected', selectedSources.length > 1 ? `${selectedSources.length} Truppenquellen` : selectedSource === null ? 'Kein Turm' : NODES[selectedSource].name);
    const send = $('towerSendButton'), upgrade = $('towerUpgradeButton');
    const source = selectedSource === null ? null : state?.towers?.[selectedSource];
    const validSources = selectedSources.filter(index => selectedTarget !== null && canSend(mySide, index, selectedTarget));
    if (send) send.disabled = !state || !validSources.length;
    if (upgrade) {
      const cost = source ? upgradeCostFor(source.level) : 0;
      upgrade.disabled = selectedSources.length !== 1 || !source || source.owner !== mySide || source.level >= MAX_TOWER_LEVEL || Boolean(source.pendingLevel) || source.troops < cost + 1;
      upgrade.textContent = source?.pendingLevel
        ? 'Turm wird ausgebaut …'
        : selectedSources.length > 1
          ? 'Zum Verbessern 1 Turm auswählen'
          : source
            ? (source.level >= MAX_TOWER_LEVEL ? `MAX. LEVEL ${MAX_TOWER_LEVEL}` : source.troops < cost + 1 ? `Noch ${cost + 1 - source.troops} Truppen nötig` : `Turm verbessern · ${cost} Truppen`)
            : 'Turm verbessern';
    }
    const slider = $('towerSendCount');
    if (slider) {
      const max = source ? Math.max(1, source.troops - 1) : 1;
      slider.max = String(max); if (Number(slider.value) > max) slider.value = String(max);
      set('towerSendCountLabel', `${slider.value} Truppen`);
    }
    const battleStatus = state?.status === 'finished' ? (state.winner === mySide ? 'Sieg' : 'Niederlage') : room ? (room.status === 'waiting' ? 'Wartet auf Gegner' : 'Online-Partie') : botMode ? `Bot · Level ${state?.level || 1}` : 'Bereit';
    set('towerBattleStatus', battleStatus); set('towerMapState', battleStatus);
    const levelSelect = $('towerLevelSelect');
    if (levelSelect) {
      if (levelSelect.dataset.generated !== '50') {
        levelSelect.replaceChildren();
        for (let level = 1; level <= 50; level++) { const option = document.createElement('option'); option.value = String(level); option.textContent = `Level ${level} · ${buildCampaignMap(level).title}`; levelSelect.append(option); }
        levelSelect.dataset.generated = '50';
      }
      Array.from(levelSelect.options).forEach(option => { option.disabled = Number(option.value) > (localProfile.unlockedLevel || 1); });
      if (state?.status === 'playing' || state?.status === 'preview') levelSelect.value = String(state.level);
      else if (state?.status === 'finished' && botMode && state.winner === mySide && localProfile.unlockedLevel > Number(state.level || 1)) levelSelect.value = String(localProfile.unlockedLevel);
      else if (Number(levelSelect.value) > (localProfile.unlockedLevel || 1)) levelSelect.value = String(localProfile.unlockedLevel || 1);
    }
    const levelGrid = $('towerCampaignGrid');
    if (levelGrid) {
      const chosenLevel = Number(levelSelect?.value || state?.level || 1);
      const gridKey = `${localProfile.unlockedLevel}|${chosenLevel}`;
      if (levelGrid.dataset.renderKey !== gridKey) {
        levelGrid.dataset.renderKey = gridKey; levelGrid.replaceChildren();
        for (let level = 1; level <= 50; level++) {
          const button = document.createElement('button'); button.type = 'button';
          button.className = `towerLevelTile${level === chosenLevel ? ' selected' : ''}${level > (localProfile.unlockedLevel || 1) ? ' locked' : ''}`;
          button.disabled = level > (localProfile.unlockedLevel || 1);
          button.textContent = button.disabled ? `🔒 ${level}` : String(level);
          button.setAttribute('aria-label', button.disabled ? `Level ${level} gesperrt` : `Level ${level} auswählen`);
          button.addEventListener('click', () => { if (level > (localProfile.unlockedLevel || 1) || room) return; levelSelect.value = String(level); selectedSource = null; selectedTarget = null; previewCampaignLevel(level); });
          levelGrid.append(button);
        }
      }
    }
    const campaignName = $('towerCampaignMapName');
    if (campaignName) { const map = state ? useMapForState(state) : buildCampaignMap(Number(levelSelect?.value || 1)); campaignName.textContent = `Level ${map.level} · ${map.title} · ${map.theme.name}`; }
    const start = $('towerBotStart'); if (start) {
      const nextUnlocked = state?.status === 'finished' && state.winner === mySide && botMode && localProfile.unlockedLevel > Number(state.level || 1);
      start.textContent = nextUnlocked ? `Nächstes Level ${localProfile.unlockedLevel} starten` : botMode ? 'Neue Bot-Partie' : 'Gegen Bot starten';
    }
  }
  async function submitCampaignResult(name, level) {
    if (!cfg?.api || !cfg?.getSession) throw new Error('Online-Verbindung nicht eingerichtet.');
    const session = await cfg.getSession();
    if (!session?.user?.id) throw new Error('Melde dich an, damit dein Spielername in der Online-Rangliste gespeichert werden kann.');
    const points = 100 + Math.max(1, Math.min(50, level)) * 15;
    await rpc('arcade_record_tower_campaign_result', { p_name: cleanName(name), p_level: Math.max(1, Math.min(50, level)), p_points: points });
    refreshLeaderboard();
    tell(`Level ${level} gewonnen und in die Rangliste eingetragen.`, 'success');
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
    if (won) { localProfile.wins += 1; localProfile.points += 25; localProfile.unlockedLevel = Math.max(localProfile.unlockedLevel || 1, Math.min(50, Number(state.level || 1) + 1)); gameMessage = localProfile.unlockedLevel > Number(state.level || 1) ? `Sieg! Level ${localProfile.unlockedLevel} wurde freigeschaltet.` : 'Sieg! Du steigst in der Rangliste auf.'; sound('victory'); if (localProfile.unlockedLevel > previousUnlockedLevel) global.setTimeout(() => sound('rankUp'), 550); }
    else { localProfile.losses += 1; localProfile.points = Math.max(0, localProfile.points - 10); gameMessage = 'Partie verloren. Mit einer neuen Strategie kannst du zurückkommen.'; sound('defeat'); }
    const name = cleanName($('towerPlayerName')?.value || localProfile.name); localProfile.name = name;
    saveProfile();
    if (won && botMode && Number(state.level) < 50 && localProfile.unlockedLevel > Number(state.level)) {
      const levelSelect = $('towerLevelSelect'); if (levelSelect) levelSelect.value = String(localProfile.unlockedLevel);
      const grid = $('towerCampaignGrid'); if (grid) grid.dataset.renderKey = '';
    }
    tell(gameMessage, won ? 'success' : '');
    if (room && userId) {
      const completedRoom = { ...room };
      const completedState = JSON.parse(JSON.stringify(state));
      publishOnlineResult(completedRoom, completedState, name, won);
    } else if (botMode && won) {
      submitCampaignResult(name, Number(state.level) || 1).catch(error => {
        console.warn('Kampagnen-Ergebnis konnte nicht eingetragen werden:', error);
        tell('Sieg lokal gespeichert. Für die Online-Rangliste musst du angemeldet sein und die Ranglisten-SQL einmal in Supabase ausführen.', 'error');
      });
    }
  }
  function advanceRemoteVisuals(dt) {
    if (!room || userId === room.host_id || !state || state.status !== 'playing') return;
    const step = Math.min(.05, Math.max(0, dt));
    (state.moves || []).forEach(move => {
      move.elapsed = Math.max(0, Number(move.elapsed) || 0) + step;
      move.duration ||= (Number(move.travelDuration) || 1.4) + Math.max(0, Number(move.initialCount || move.count) - 1) * (Number(move.launchGap) || .025) + .08;
      move.progress = Math.min(1, move.elapsed / move.duration);
    });
    (state.projectiles || []).forEach(projectile => {
      projectile.progress = Math.min(1, (Number(projectile.progress) || 0) + step / Math.max(.12, Number(projectile.duration) || .34));
    });
  }
  function gameTick(dt, timestamp) {
    if (!active || !state) return;
    if (botMode && state.status === 'playing' && timestamp > botNextAt) { botMove(); const stagePower = Math.min(1, (Number(state.level) - 1) / 49); botNextAt = timestamp + (3200 - stagePower * 1350) + Math.random() * (1900 - stagePower * 700); }
    if (botMode || (room && room.status === 'playing' && userId === room.host_id)) simulate(dt);
    else advanceRemoteVisuals(dt);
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
  function previewCampaignLevel(level) {
    if (room || botMode && state?.status === 'playing') return;
    state = initialState(Math.max(1, Math.min(localProfile.unlockedLevel || 1, Number(level) || 1)));
    state.status = 'preview'; botMode = false; selectedSource = null; selectedTarget = null; selectedSources = [];
    render(); updateUi();
  }
  function startBotGame() {
    showTowerView('game', 'campaign');
    global.SchreibbotArcadeAudio?.unlock?.();
    if (room) { tell('Verlasse zuerst deine Online-Lobby, bevor du eine Bot-Partie startest.', 'error'); return; }
    stopOnlineSync(); room = null; botMode = true; mySide = 'p1'; const selectedLevel = Number($('towerLevelSelect')?.value || 1); state = initialState(Math.min(localProfile.unlockedLevel || 1, Math.max(1, Math.min(50, selectedLevel))));
    selectedSource = null; selectedTarget = null; selectedSources = []; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear(); botNextAt = performance.now() + 1800;
    sound('towerStart'); tell('Bot-Partie gestartet. Erobere die neutralen Türme und greife anschließend die gegnerische Basis an.', 'success'); render();
  }
  async function createRoom(isPublic) {
    showTowerView('game', 'online');
    if (room) { tell('Du bist bereits in einer Turm-Lobby. Verlasse sie zuerst.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      const created = await rpc('arcade_create_game_room', { p_game: 'tower', p_code: cfg.randomCode(), p_name: cleanName($('towerPlayerName')?.value), p_is_public: Boolean(isPublic), p_state: initialState(Math.min(localProfile.unlockedLevel || 1, Math.max(1, Math.min(50, Number($('towerLevelSelect')?.value || 1))))) });
      room = created; botMode = false; mySide = 'p1'; state = room.state || initialState(); useMapForState(state); sound('towerStart');
      selectedSource = null; selectedTarget = null; selectedSources = []; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear();
      $('towerRoom')?.removeAttribute('hidden'); $('towerRoomCode').textContent = room.code;
      tell(isPublic ? 'Öffentliche Turm-Lobby erstellt. Warte auf einen Gegner.' : 'Turm-Lobby erstellt. Teile den Code mit deinem Gegner.', 'success');
      if (active) startOnlineSync(); render();
    } catch (error) { tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function joinRoom(value) {
    showTowerView('game', 'online');
    if (room) { tell('Du bist bereits in einer Turm-Lobby. Verlasse sie zuerst.', 'error'); return; }
    const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { tell('Bitte gib einen sechsstelligen Raumcode ein.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      room = await rpc('arcade_join_game_room', { p_game: 'tower', p_code: code, p_name: cleanName($('towerPlayerName')?.value) });
      sound('towerStart');
      botMode = false; mySide = room.host_id === userId ? 'p1' : 'p2'; state = room.state || initialState(); useMapForState(state);
      selectedSource = null; selectedTarget = null; selectedSources = []; resultRecorded = false; serverResultPending = false; serverResultDone = false; lastActionIds.clear();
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
    pollTimer = window.setInterval(pollRoom, 150);
    publishTimer = window.setInterval(publishState, 180);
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
    if (!room || !active || roomPollBusy) return;
    roomPollBusy = true;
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
          useMapForState(state);
          detectRemoteStateSounds(previousState, state);
        }
      } else if (room.status === 'finished') {
        state = room.state || state; if (state?.winner && !resultRecorded) finishGame();
      }
      render();
    } catch (error) { console.warn('Turm-Spiel konnte nicht synchronisiert werden:', error); }
    finally { roomPollBusy = false; }
  }
  async function publishState() {
    if (!room || !state || room.status !== 'playing' || userId !== room.host_id || state.status !== 'playing' || roomPublishBusy) return;
    const now = Date.now(); if (now - lastPublish < 150) return; lastPublish = now; roomPublishBusy = true;
    try { await rpc('arcade_publish_game_state', { p_code: room.code, p_state: state, p_ack_actions: [] }); }
    catch (error) { console.warn('Turm-Spielstand konnte nicht gesendet werden:', error); }
    finally { roomPublishBusy = false; }
  }
  async function sendAction(action) {
    if (!state || state.status !== 'playing' || (room && room.status !== 'playing')) return false;
    const keepSelection = Boolean(action.keepSelection);
    const full = { ...action }; delete full.keepSelection;
    if (full.type === 'send' && !canSend(mySide, Number(full.from), Number(full.to))) return false;
    if (full.type === 'upgrade' && (selectedSources.length !== 1 || Number(full.tower) !== selectedSource)) return false;
    if (!room || botMode || userId === room.host_id) {
      const applied = applyAction(full, mySide);
      if (!applied) { tell('Diese Aktion ist gerade nicht möglich. Prüfe Truppen und verbundene Wege.', 'error'); return false; }
      if (full.type === 'send' && !keepSelection) {
        selectedSource = null; selectedTarget = null; selectedSources = [];
        tell('Truppen unterwegs. Wähle weitere Türme oder beobachte den Angriff.', 'success');
      }
      render(); return true;
    }
    try {
      await rpc('arcade_submit_game_action', { p_code: room.code, p_action: full });
      if (full.type === 'send' && !keepSelection) { selectedSource = null; selectedTarget = null; selectedSources = []; sound('troopsSend'); }
      tell('Befehl an den Spielserver gesendet.'); render(); return true;
    } catch (error) { tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); return false; }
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
    const old = room; stopOnlineSync(); room = null; state = null; botMode = false; selectedSource = null; selectedTarget = null; selectedSources = []; resultRecorded = false;
    $('towerRoom')?.setAttribute('hidden', '');
    if (old?.code) { try { await rpc('arcade_leave_game_room', { p_code: old.code }); } catch (error) { console.warn('Turm-Lobby konnte nicht verlassen werden:', error); } }
    tell('Du hast die Turm-Lobby verlassen.'); render();
  }
  function bindUi() {
    $('towerMenuCampaign')?.addEventListener('click', () => showTowerView('game', 'campaign'));
    $('towerMenuBot')?.addEventListener('click', () => startBotGame());
    $('towerMenuOnline')?.addEventListener('click', () => showTowerView('game', 'online'));
    $('towerMenuRank')?.addEventListener('click', () => showTowerView('game', 'rank'));
    $('towerBackToMenu')?.addEventListener('click', () => {
      if (room && room.status === 'playing' || botMode && state?.status === 'playing') { tell('Beende oder verlasse zuerst die laufende Partie.', 'error'); return; }
      showTowerView('menu');
    });
    $('towerLevelSelect')?.addEventListener('change', () => { const selected = Number($('towerLevelSelect').value || 1); if (selected > (localProfile.unlockedLevel || 1)) $('towerLevelSelect').value = String(localProfile.unlockedLevel || 1); if ($('towerCampaignGrid')) $('towerCampaignGrid').dataset.renderKey = ''; previewCampaignLevel(Number($('towerLevelSelect').value || 1)); });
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
      if (!selectedSources.includes(source)) {
        const canJoin = selectedSources.some(existing => Boolean(pathBetween(existing, source, mySide)));
        selectedSources = canJoin ? [...selectedSources, source] : [source];
      }
      selectedSource = selectedSources[0] ?? source; selectedTarget = null;
      pointerDrag = { source, sources: [...selectedSources], pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false };
      sound('select');
      tell(`${selectedSources.length} eigene Quelle(n) ausgewählt. Ziehe über weitere eigene Türme und lasse auf einem Gegner- oder neutralen Turm los.`);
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
      if (target !== null && state.towers[target]?.owner === mySide && !pointerDrag.sources.includes(target)) {
        const canJoin = pointerDrag.sources.some(source => Boolean(pathBetween(source, target, mySide)));
        if (canJoin) { pointerDrag.sources.push(target); selectedSources = [...pointerDrag.sources]; selectedSource = selectedSources[0]; }
      }
      const valid = target !== null && state.towers[target]?.owner !== mySide
        ? pointerDrag.sources.some(source => canSend(mySide, source, target)) : false;
      selectedTarget = valid ? target : null;
      renderBoard(); updateUi(); event.preventDefault();
    });
    const finishDrag = event => {
      if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
      const drag = pointerDrag; pointerDrag = null; lastPointerSource = drag.source; lastPointerHandledAt = performance.now();
      const target = indexAtPoint(event);
      const moved = drag.moved;
      if (moved && target !== null && state.towers[target]?.owner !== mySide && drag.sources.some(source => canSend(mySide, source, target))) {
        selectedSources = [...drag.sources]; selectedSource = selectedSources[0]; selectedTarget = target;
        sendHalfFromSources(drag.sources, target);
      } else if (moved && target !== null && state.towers[target]?.owner === mySide && canSend(mySide, drag.source, target)) {
        const count = Math.floor((Number(state.towers[drag.source].troops) || 0) / 2);
        sendAction({ type: 'send', from: drag.source, to: target, count });
      } else if (moved) { selectedTarget = null; tell('Kein erreichbares Ziel. Wähle verbundene Türme und ziehe auf eine gegnerische oder neutrale Stellung.', 'error'); render(); }
      else { selectedSources = [...drag.sources]; selectedSource = selectedSources[0] ?? null; selectedTarget = null; render(); updateUi(); }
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
    $('towerSendButton')?.addEventListener('click', () => {
      if (selectedSources.length > 1) sendHalfFromSources(selectedSources, selectedTarget);
      else { const count = Number($('towerSendCount')?.value || 1); sendAction({ type: 'send', from: selectedSource, to: selectedTarget, count }); }
    });
    $('towerUpgradeButton')?.addEventListener('click', () => sendAction({ type: 'upgrade', tower: selectedSource }));
    $('towerSendCount')?.addEventListener('input', () => updateUi());
  }
  async function refreshLeaderboard() {
    const box = $('towerLeaderboard'); if (!box) return;
    try {
      const requests = await Promise.allSettled([
        cfg.api('rpc/arcade_list_tower_campaign_leaderboard', { method: 'POST', body: {}, prefer: 'return=representation' }),
        cfg.api('rpc/arcade_list_tower_leaderboard', { method: 'POST', body: {}, prefer: 'return=representation' })
      ]);
      const campaignRows = requests[0].status === 'fulfilled'
        ? (Array.isArray(requests[0].value) ? requests[0].value : requests[0].value ? [requests[0].value] : []).map(row => ({
            ...row, rank_name: `Level ${row.highest_level || 1}`, rank_points: Number(row.score || 0), wins: Number(row.wins || 0)
          })) : [];
      const matchRows = requests[1].status === 'fulfilled'
        ? (Array.isArray(requests[1].value) ? requests[1].value : requests[1].value ? [requests[1].value] : []) : [];
      const rows = [...campaignRows, ...matchRows].sort((a, b) => Number(b.rank_points || 0) - Number(a.rank_points || 0) || Number(b.wins || 0) - Number(a.wins || 0)).slice(0, 25);
      if (!rows.length && requests.every(result => result.status === 'rejected')) throw requests[0].reason || requests[1].reason || new Error('Rangliste nicht erreichbar.');
      box.replaceChildren();
      if (!rows.length) { const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Noch keine Ranglisteneinträge.'; box.append(empty); return; }
      rows.forEach((row, index) => {
        const div = document.createElement('div'); div.className = 'towerRankRow';
        const pos = document.createElement('span'); pos.textContent = `#${index + 1}`;
        const name = document.createElement('div'); const strong = document.createElement('strong'); strong.textContent = row.display_name || 'Spieler'; const small = document.createElement('small'); small.textContent = `${row.rank_name || rankFor(Number(row.rank_points) || 0)} · ${row.wins || 0} Siege`; name.append(strong, small);
        const points = document.createElement('em'); points.textContent = `${Number(row.rank_points || 0).toLocaleString('de-DE')} Punkte`;
        div.append(pos, name, points); box.append(div);
      });
    } catch (error) { box.replaceChildren(); const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Rangliste wird nach der Supabase-Einrichtung verfügbar.'; box.append(empty); }
  }
  function init(options) {
    cfg = options || {}; bindUi(); showTowerView('menu');
    if (!state) { state = initialState(1); state.status = 'preview'; }
    render(); updateUi();
    const params = new URLSearchParams(location.search); const code = params.get('turm');
    if (code && $('towerJoinCode')) { $('towerJoinCode').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); showTowerView('game', 'online'); }
    refreshLeaderboard();
  }
  global.SchreibbotTowerGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshLeaderboard, refreshPublicRooms };
})(window);
