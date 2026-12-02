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
      moves: [], elapsed: 0, production: 0, winner: null, status: 'playing', actionSeq: 0
    };
  }
  function edgesFor(stateValue = state) { const level = Math.max(1, Math.min(5, Math.floor(Number(stateValue?.level) || 1))); return LEVEL_EDGES[level] || LEVEL_EDGES[1]; }
  function connected(a, b) { return edgesFor().some(([x, y]) => (x === a && y === b) || (x === b && y === a)); }
  function canSend(side, from, to) {
    const a = state?.towers?.[from], b = state?.towers?.[to];
    return Number.isInteger(from) && Number.isInteger(to) && from !== to && connected(from, to) && a?.owner === side && b && a.troops >= 2 && state.status === 'playing';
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
    if (!connected(selectedSource, node)) {
      tell('Diese Türme sind nicht direkt verbunden. Wähle einen Turm mit Wegverbindung.', 'error'); return;
    }
    selectedTarget = node; sound('target'); renderBoard(); tell(`${NODES[selectedSource].name} → ${NODES[node].name}. Du kannst hier angreifen oder eigene Truppen verschieben. Wähle die Truppenzahl und sende.`);
  }
  function applySend(side, from, to, count) {
    if (!canSend(side, from, to)) return false;
    const source = state.towers[from];
    const amount = Math.max(1, Math.min(Math.floor(Number(count) || 1), source.troops - 1));
    if (amount < 1) return false;
    source.troops -= amount;
    state.moves.push({ from, to, owner: side, count: amount, progress: 0, duration: 1.15 + Math.abs(NODES[from].x - NODES[to].x) / 800 });
    sound(side === mySide ? 'troopsSend' : 'enemySend');
    return true;
  }
  function applyUpgrade(side, index) {
    const tower = state?.towers?.[index];
    if (!tower || tower.owner !== side || tower.level >= 5) return false;
    const cost = 6 + tower.level * 5;
    if (tower.troops < cost + 1) return false;
    tower.troops -= cost; tower.level += 1;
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
  function simulate(dt) {
    if (!state || state.status !== 'playing') return;
    const step = Math.min(.25, Math.max(0, dt));
    state.elapsed += step; state.production += step;
    if (state.production >= 1) {
      const seconds = Math.floor(state.production); state.production -= seconds;
      state.towers.forEach(tower => { if (tower.owner !== 'neutral') tower.troops += tower.level * seconds; });
    }
    state.moves.forEach(move => { move.progress += step / move.duration; });
    const complete = state.moves.filter(move => move.progress >= 1);
    state.moves = state.moves.filter(move => move.progress < 1);
    complete.forEach(resolveMove);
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
      `<path d="M0 82 Q170 12 330 88 T660 70 T940 82 L940 0 L0 0Z" fill="#b7dca0" opacity=".55"/>`,
      `<path d="M0 405 Q160 345 300 415 T610 397 T940 410 L940 500 L0 500Z" fill="#367e55" opacity=".25"/>`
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
    // Troops travel as little moving shielded units with their army count.
    state.moves.forEach(move => {
      const A = NODES[move.from], B = NODES[move.to], t = Math.max(0, Math.min(1, move.progress));
      const x = A.x + (B.x - A.x) * t, y = A.y + (B.y - A.y) * t;
      const color = COLORS[move.owner] || '#fff';
      chunks.push(`<g class="towerMarchingTroops" transform="translate(${x} ${y})"><ellipse cx="0" cy="13" rx="19" ry="6" fill="#17352b" opacity=".23"/><circle cx="-7" cy="-7" r="5" fill="#f0c99a"/><path d="M-13 0 Q-7 -5 -1 0 L2 12 L-15 12Z" fill="${color}" stroke="#283b49" stroke-width="1.6"/><path d="M8 -15 L8 11" stroke="#563c29" stroke-width="2.5"/><path d="M9 -14 L22 -10 L9 -4Z" fill="${color}" stroke="#fff" stroke-width="1"/><path d="M-5 4 L1 0 L6 5 L1 12 L-5 10Z" fill="#e8d7a8" stroke="#6c5135" stroke-width="1.2"/></g><g transform="translate(${x} ${y-28})"><rect x="-18" y="-9" width="36" height="19" rx="9" fill="#fff" stroke="#3d5365" stroke-width="1.2"/><text x="0" y="4" text-anchor="middle" font-size="11" font-weight="1000" fill="#21384d">${Math.min(999, move.count)}</text></g>`);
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
        <g filter="url(#castleShadow)" transform="scale(.50)">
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
        <g transform="translate(0 70)"><rect class="towerCountBadge" x="-34" y="-13" width="68" height="27" rx="13"/><text class="towerCount" x="0" y="5">${Math.min(999, Math.floor(tower.troops))}</text></g>
        <g transform="translate(48 -52)"><circle r="17" class="towerLevelBadge"/><text class="towerLevel" x="0" y="5">${tower.level}</text></g>
        <text class="towerLabel" x="0" y="96">${node.name}</text>
      </g>`);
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
      selectedTarget = target !== null && target !== pointerDrag.source && connected(pointerDrag.source, target) ? target : null;
      renderBoard(); updateUi(); event.preventDefault();
    });
    const finishDrag = event => {
      if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
      const drag = pointerDrag; pointerDrag = null; lastPointerSource = drag.source; lastPointerHandledAt = performance.now();
      const target = indexAtPoint(event);
      const moved = drag.moved;
      if (moved && target !== null && target !== drag.source && connected(drag.source, target)) {
        selectedSource = drag.source; selectedTarget = target;
        const count = Number($('towerSendCount')?.value || Math.max(1, Math.floor((state.towers[drag.source].troops - 1) * .5)));
        sendAction({ type: 'send', from: drag.source, to: target, count });
      } else if (moved) { selectedTarget = null; tell('Ziehe Truppen auf einen direkt verbundenen Ziel-Turm.'); render(); }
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
