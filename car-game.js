/* Schreibbot game 5: Hill Rider / Ghost Racing.
 * Physics and progression are local; online races relay only each player's position
 * through authenticated Supabase RPCs. No third-party game SDK or secret key is used.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const sound = name => { const audio = global.SchreibbotArcadeAudio; audio?.unlock?.(); return audio?.play(name); };
  const SAVE_KEY = 'schreibbot-hill-rider-v1';
  // One displayed metre occupies more world pixels than before. This calibrates the odometer
  // to the visible track motion without making the scenery look slower.
  const DISTANCE_SCALE = 0.50;
  const PX_PER_METER = 7.2 / DISTANCE_SCALE;
  const WORLD_SCALE_RATIO = PX_PER_METER / 7.2;
  const MAX_UPGRADE_LEVEL = 50;
  const COIN_GROUP_GAP_M = 205;
  const COIN_VALUE = 1;
  const VIEW_CAR_X = 440;
  // Wheel centres are 82 design-pixels apart and the car is drawn at 1.42x scale.
  const WHEEL_BASE_M = (82 * 1.42) / PX_PER_METER;
  const OBSTACLE_GAP_M = 92;
  const FEATURE_GAP_M = 315;
  const LOOP_RADIUS_PX = 168;
  // The stunt occupies one projected diameter in the scrolling world.
  // The car's vertical arc is computed separately so displayed metres stay tied to visible travel.
  const LOOP_SPAN_M = (Math.PI * 2 * LOOP_RADIUS_PX) / PX_PER_METER;
  const LOOP_BODY_RADIUS = LOOP_RADIUS_PX;
  const speedToKmh = value => Math.round((Number(value) || 0) * 3.6 * DISTANCE_SCALE);
  const CARS = {
    jeep: { name: 'Jeep', rarity: 'Starter', color: '#3478a8', maxSpeed: 55, accel: 1.0, grip: 1.0, stability: 1.0, shape: 'jeep' },
    bmw: { name: 'BMW', rarity: 'Gewöhnlich', color: '#263d65', maxSpeed: 59, accel: 1.06, grip: 1.02, stability: 1.02, shape: 'sedan' },
    porsche: { name: 'Porsche', rarity: 'Selten', color: '#d8ad34', maxSpeed: 63, accel: 1.14, grip: 1.12, stability: .98, shape: 'coupe' },
    lambo: { name: 'Lamborghini', rarity: 'Episch', color: '#8bbf35', maxSpeed: 68, accel: 1.22, grip: .92, stability: .88, shape: 'super' },
    bugatti: { name: 'Bugatti', rarity: 'Legendär', color: '#3265d5', maxSpeed: 72, accel: 1.25, grip: 1.16, stability: 1.08, shape: 'hyper' }
  };
  const DEFAULT_UPGRADES = { speed: 0, tank: 0, tires: 0, suspension: 0 };
  const UPGRADE_INFO = {
    speed: { title: 'Motor', icon: '⚙️', base: 6 },
    tank: { title: 'Tank', icon: '⛽', base: 5 },
    tires: { title: 'Reifen', icon: '🛞', base: 5 },
    suspension: { title: 'Federung', icon: '〰️', base: 5 }
  };
  const CHARACTER_DEFAULTS = { visible: true, head: 'normal', skin: 'medium', hair: 'dark', hairStyle: 'short', hat: 'none', jacket: 'blue', pants: 'dark', shoes: 'white' };
  const CHARACTER_OPTIONS = {
    head: { normal: 'normal', round: 'round', square: 'square' },
    skin: { light: '#f0c7a6', medium: '#d9a47e', tan: '#b97855', deep: '#754b3a' },
    hair: { dark: '#28242b', brown: '#6f4227', blonde: '#d9b45f', red: '#a94b32', blue: '#5078b9' },
    hairStyle: { short: 'short', spiky: 'spiky', long: 'long', curly: 'curly', none: 'none' },
    jacket: { blue: '#2879bd', red: '#bf493f', green: '#428566', black: '#2d333b', yellow: '#d6a53c', purple: '#815ba8' },
    pants: { dark: '#303b4b', blue: '#345a87', grey: '#737d88', tan: '#a57c50' },
    shoes: { white: '#f1f3f4', black: '#20252b', red: '#c84a45', yellow: '#e8c34b' }
  };

  let cfg = null;
  let canvas = null, ctx = null;
  let active = false, running = false, raf = 0, lastFrame = 0, lastUi = 0;
  let gas = false, brake = false, leanBack = false, leanForward = false, gameTime = 0, paused = false;
  let room = null, userId = null, roomPoll = 0, publishTimer = 0, raceFinished = false, raceStarted = false;
  let opponent = null, opponentId = null, raceMessage = '', lastProfileSave = 0;
  let opponentVisualMeters = null, opponentVisualAngle = null, opponentReceivedAt = 0;
  let roomPollBusy = false, positionPublishBusy = false;
  let crateRevealTimer = 0;
  let profile = loadProfile();
  let run = freshRun();

  function loadProfile() {
    const defaults = { coins: 0, diamonds: 0, totalMeters: 0, stuntPoints: 0, stunts: 0, carUpgrades: {}, upgrades: { speed: 0, stability: 0, tank: 0, suspension: 0 }, character: { ...CHARACTER_DEFAULTS }, unlocked: ['jeep'], selected: 'jeep', wins: 0, runs: 0 };
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') {
        Object.keys(CARS).forEach(id => defaults.carUpgrades[id] = { ...DEFAULT_UPGRADES });
        return defaults;
      }
      const selected = CARS[saved.selected] ? saved.selected : 'jeep';
      const legacy = { ...(saved.upgrades || {}) };
      const carUpgrades = {};
      Object.keys(CARS).forEach(id => {
        const source = saved.carUpgrades && typeof saved.carUpgrades[id] === 'object'
          ? saved.carUpgrades[id]
          : (id === selected ? legacy : {});
        const upgrades = { ...DEFAULT_UPGRADES, ...source };
        if (source.tires == null && source.stability != null) upgrades.tires = source.stability;
        delete upgrades.stability;
        Object.keys(DEFAULT_UPGRADES).forEach(key => upgrades[key] = Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(Number(upgrades[key]) || 0))));
        carUpgrades[id] = upgrades;
      });
      const result = { ...defaults, ...saved, selected, carUpgrades, character: { ...CHARACTER_DEFAULTS, ...(saved.character || {}) }, upgrades: { ...legacy } };
      result.unlocked = Array.isArray(saved.unlocked) ? saved.unlocked.filter(id => CARS[id]) : ['jeep'];
      if (!result.unlocked.includes('jeep')) result.unlocked.unshift('jeep');
      if (!CARS[result.selected] || !result.unlocked.includes(result.selected)) result.selected = 'jeep';
      ['coins', 'diamonds', 'totalMeters', 'stuntPoints', 'stunts', 'wins', 'runs'].forEach(key => result[key] = Math.max(0, Number(result[key]) || 0));
      return result;
    } catch {
      Object.keys(CARS).forEach(id => defaults.carUpgrades[id] = { ...DEFAULT_UPGRADES });
      return defaults;
    }
  }
  function currentUpgrades(id = profile.selected) {
    if (!profile.carUpgrades) profile.carUpgrades = {};
    if (!profile.carUpgrades[id]) profile.carUpgrades[id] = { ...DEFAULT_UPGRADES };
    return profile.carUpgrades[id];
  }
  function saveProfile() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(profile)); }
    catch (error) { console.warn('Auto-Spielstand konnte nicht gespeichert werden:', error); }
    updateUi();
  }
  function freshRun() {
    return { meters: 0, speed: 0, bodyY: null, velocityY: 0, angle: 0, angularVelocity: 0, leanAngle: 0, wheelAngle: 0, fuel: maxFuel(), collected: new Set(), obstaclesHit: new Set(), obstacleDynamics: new Map(), featuresDone: new Set(), seed: 1, crash: false, airborne: false, airTime: 0, loop: null, gap: null, failedStunt: null, stuntFlash: 0, lastStunt: '–', nextDiamondAt: 1000, lastMeters: 0 };
  }
  function rowOf(value) { return Array.isArray(value) ? value[0] : value; }
  function cleanName(value) { return String(value || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 20) || 'Spieler'; }
  function tell(message, kind = '') {
    const el = $('carGameStatus');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('error', kind === 'error');
    el.classList.toggle('success', kind === 'success');
  }
  function terrainY(meters, seed = run.seed) {
    const x = Number(meters) || 0;
    const phase = (seed % 997) * .013;
    const challenge = Math.min(1.45, Math.max(0, x / 4300));
    const broad = Math.sin(x * .010 * WORLD_SCALE_RATIO + phase) * (28 + challenge * 13);
    const medium = Math.sin(x * .026 * WORLD_SCALE_RATIO + phase * 2.4) * (13 + challenge * 7);
    const short = Math.sin(x * .061 * WORLD_SCALE_RATIO + phase * 4.2) * (5 + challenge * 3);
    const ridge = Math.sin(x * .0034 * WORLD_SCALE_RATIO + phase * .6) * (19 + challenge * 11);
    return 500 + broad * 1.1 + medium * 1.08 + short * .9 + ridge;
  }
  function deterministic(index, salt = 0) {
    const n = Math.sin((index + 1) * 127.1 + (salt + 1) * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function difficultyAt(meters = run.meters) {
    // The endless free-drive mode ramps up gradually; online races keep the original pattern.
    return room ? 0 : Math.min(1.65, Math.max(0, Number(meters) || 0) / 3600);
  }
  function featureAt(index) {
    const x = 235 + index * FEATURE_GAP_M + deterministic(index, run.seed + 92) * 30;
    const difficulty = difficultyAt(x);
    let kinds = room ? ['bridge', 'ramp', 'loop'] : ['bridge', 'ramp', 'loop', 'gap', 'doubleRamp'];
    if (!room && difficulty > .28) kinds = [...kinds, 'hill'];
    const pick = Math.floor(deterministic(index, run.seed + 91) * kinds.length);
    const type = kinds[pick];
    return {
      id: `feature-${index}`, index, x, type,
      gapWidthM: 8.5 + difficulty * 3.9,
      hillHeight: 176 + difficulty * 58
    };
  }
  function obstacleAt(index) {
    const difficulty = difficultyAt(68 + index * OBSTACLE_GAP_M);
    const spacingOffset = Math.min(12, difficulty * 7);
    const rawX = 68 + index * (OBSTACLE_GAP_M - spacingOffset) + deterministic(index, run.seed) * 20;
    // Never place a collidable obstacle inside a gap where the track does not exist.
    const clearOfGaps = position => {
      let x = position;
      const around = Math.max(0, Math.floor((x - 235) / FEATURE_GAP_M));
      for (let f = Math.max(0, around - 1); f <= around + 1; f++) {
        const feature = featureAt(f);
        if (feature.type !== 'gap') continue;
        const start = feature.x - feature.gapWidthM / 2 - 2.5;
        const end = feature.x + feature.gapWidthM / 2 + 2.5;
        if (x >= start && x <= end) x = end + 1.8;
      }
      return x;
    };
    const x = clearOfGaps(rawX);
    const kind = deterministic(index, run.seed + 8);
    let type = room
      ? (kind > .72 ? 'tree' : kind > .34 ? 'rock' : 'log')
      : (kind > .82 ? 'tree' : kind > .58 ? 'rock' : kind > .42 ? 'log' : kind > .28 ? 'barrel' : kind > .16 ? 'tire' : 'mud');
    if (!room && difficulty > .55 && deterministic(index, run.seed + 38) > .62) type = 'stump';
    const scale = (.85 + deterministic(index, run.seed + 15) * .5) * (1 + difficulty * .16);
    const obstacle = { id: `obstacle-${index}`, index, x, type, scale };
    if (!room && difficulty > .72 && index % 6 === 2) {
      obstacle.pair = { id: `obstacle-${index}-pair`, index: `${index}-pair`, x: clearOfGaps(x + 13.5), type: 'rock', scale: .8 + difficulty * .12 };
    }
    return obstacle;
  }
  function isStaticStone(obstacle) { return obstacle?.type === 'rock'; }
  function featureSurfaceY(meters, feature, base) {
    const d = difficultyAt(feature.x);
    if (feature.type === 'bridge') {
      const span = 18.2;
      const t = (meters - (feature.x - span / 2)) / span;
      if (t >= 0 && t <= 1) return base - Math.sin(Math.PI * t) * 66;
    }
    if (feature.type === 'ramp') {
      const start = feature.x - 5.3, end = feature.x + 5.8;
      if (meters >= start && meters <= end) return base - ((meters - start) / (end - start)) * (91 + d * 25);
    }
    if (feature.type === 'doubleRamp') {
      const firstStart = feature.x - 8.0, firstEnd = feature.x - .7;
      const secondStart = feature.x + 6.7, secondEnd = feature.x + 12.0;
      if (meters >= firstStart && meters <= firstEnd) return base - ((meters - firstStart) / (firstEnd - firstStart)) * (108 + d * 25);
      if (meters >= secondStart && meters <= secondEnd) return base - ((meters - secondStart) / (secondEnd - secondStart)) * (56 + d * 16);
    }
    if (feature.type === 'hill') {
      const half = 13.5;
      const t = (meters - (feature.x - half)) / (half * 2);
      if (t >= 0 && t <= 1) return base - Math.pow(Math.sin(Math.PI * t), .82) * feature.hillHeight;
    }
    if (feature.type === 'gap') {
      const lipStart = feature.x - feature.gapWidthM / 2 - 2.4;
      const lipEnd = feature.x - feature.gapWidthM / 2;
      if (meters >= lipStart && meters <= lipEnd) {
        const t = (meters - lipStart) / (lipEnd - lipStart);
        return base - Math.sin(t * Math.PI / 2) * (22 + d * 5);
      }
    }
    return base;
  }
  function trackSurfaceY(meters, seed = run.seed) {
    const base = terrainY(meters, seed);
    const around = Math.floor((meters - 235) / FEATURE_GAP_M);
    let surface = base;
    for (let i = Math.max(0, around - 2); i <= around + 2; i++) {
      const feature = featureAt(i);
      const candidate = featureSurfaceY(meters, feature, base);
      surface = Math.min(surface, candidate);
    }
    return surface;
  }
  function gapAt(meters) {
    const around = Math.max(0, Math.floor((meters - 235) / FEATURE_GAP_M));
    for (let i = Math.max(0, around - 1); i <= around + 1; i++) {
      const feature = featureAt(i);
      if (feature.type !== 'gap') continue;
      const start = feature.x - feature.gapWidthM / 2;
      const end = feature.x + feature.gapWidthM / 2;
      if (meters >= start && meters <= end) return { feature, start, end };
    }
    return null;
  }
  function slopeAt(meters) {
    return (trackSurfaceY(meters + .8, run.seed) - trackSurfaceY(meters - .8, run.seed)) / (1.6 * PX_PER_METER);
  }
  function coinAt(index, part) {
    const groupX = 142 + index * COIN_GROUP_GAP_M;
    return { id: `${index}-${part}`, x: groupX + part * 8.5, yOffset: 112 + Math.sin(part * .8) * 13 };
  }
  function selectedCar() { return CARS[profile.selected] || CARS.jeep; }
  function maxFuel() { return 100 + currentUpgrades().tank * 8; }
  function maxSpeed() { return (selectedCar().maxSpeed + currentUpgrades().speed * 1.25); }
  function upgradeCost(type) {
    const level = currentUpgrades()[type] || 0;
    const base = UPGRADE_INFO[type]?.base || 200;
    return Math.round(base + level * .08 + level * level * .00045);
  }
  function buyUpgrade(type) {
    if (!UPGRADE_INFO[type]) return;
    const upgrades = currentUpgrades();
    const level = upgrades[type] || 0;
    const cost = upgradeCost(type);
    if (level >= MAX_UPGRADE_LEVEL) { tell('Maximalstufe erreicht.', 'error'); return; }
    if (profile.coins < cost) { tell('Nicht genug Coins.', 'error'); return; }
    profile.coins -= cost;
    upgrades[type] = level + 1;
    run.fuel = maxFuel();
    saveProfile(); sound('upgrade'); tell('Upgrade eingebaut.', 'success');
  }
  function chooseCar(id) {
    if (!profile.unlocked.includes(id) || !CARS[id]) return;
    profile.selected = id;
    run.fuel = maxFuel();
    saveProfile(); sound('carSelect'); tell('Fahrzeug ausgewählt.', 'success');
  }
  function closeCrateModal() {
    if (crateRevealTimer) global.clearTimeout(crateRevealTimer);
    crateRevealTimer = 0;
    const modal = $('carLootOverlay');
    if (modal) { modal.classList.remove('opening', 'revealed'); modal.hidden = true; }
    updateUi();
  }
  function openCrate() {
    if (profile.diamonds < 1) { tell('Dir fehlt noch ein Diamant. Du bekommst einen pro 1.000 gefahrene Meter.', 'error'); return; }
    const modal = $('carLootOverlay');
    if (!modal || !modal.hidden) return;
    profile.diamonds -= 1;
    const roll = Math.random();
    let reward;
    // Most crates contain modest game currency; cars are a rare bonus.
    if (roll < .84) {
      reward = { type: 'coins', amount: 8 + Math.floor(Math.random() * 13), title: 'Coin-Belohnung', copy: 'Ein kleiner Coin-Vorrat für deine Werkstatt.' };
    } else {
      const carRoll = Math.random();
      const id = carRoll < .56 ? 'bmw' : carRoll < .82 ? 'porsche' : carRoll < .95 ? 'lambo' : 'bugatti';
      const already = profile.unlocked.includes(id);
      const duplicateCoins = id === 'bugatti' ? 30 : id === 'lambo' ? 20 : id === 'porsche' ? 15 : 10;
      reward = already ? { type: 'coins', amount: duplicateCoins, title: 'Doppeltes Auto', copy: `Du besitzt den ${CARS[id].name} bereits. Dafür gibt es Ersatz-Coins.` } : { type: 'car', id, title: `${CARS[id].rarity}!`, copy: `${CARS[id].name} wurde dauerhaft für deine Garage freigeschaltet.` };
    }
    saveProfile(); sound('crate');
    modal.hidden = false; modal.classList.remove('revealed');
    const rewardTitle = $('carLootRewardTitle'), rewardCopy = $('carLootRewardCopy');
    if (rewardTitle) rewardTitle.textContent = 'Kiste wird geöffnet …';
    if (rewardCopy) rewardCopy.textContent = 'Die Belohnung wird aufgedeckt.';
    const closeButton = $('carLootClose'); if (closeButton) closeButton.disabled = true;
    modal.classList.remove('opening'); void modal.offsetWidth; modal.classList.add('opening');
    const chest = $('carLootChest'); if (chest) chest.classList.remove('open');
    const prize = $('carLootPrize'); if (prize) { prize.textContent = '✨'; prize.className = 'carLootPrize'; }
    if (crateRevealTimer) global.clearTimeout(crateRevealTimer);
    crateRevealTimer = global.setTimeout(() => {
      crateRevealTimer = 0;
      if (reward.type === 'coins') {
        profile.coins += reward.amount; sound('coin');
        if (prize) { prize.textContent = '🪙'; prize.className = 'carLootPrize coins'; }
        if (rewardTitle) rewardTitle.textContent = `+${reward.amount} Coins`;
      } else {
        profile.unlocked.push(reward.id); sound(reward.id === 'bugatti' || reward.id === 'lambo' ? 'rareCar' : 'carSelect');
        if (prize) { prize.textContent = reward.id === 'bmw' ? '🚘' : '🏎️'; prize.className = 'carLootPrize car'; }
        if (rewardTitle) rewardTitle.textContent = `${reward.title} ${CARS[reward.id].name}`;
      }
      if (rewardCopy) rewardCopy.textContent = reward.copy;
      chest?.classList.add('open');
      if (closeButton) closeButton.disabled = false; modal.classList.remove('opening'); modal.classList.add('revealed');
      saveProfile();
      tell(reward.type === 'coins' ? `${reward.amount} Coins aus der Kiste erhalten.` : `${CARS[reward.id].name} freigeschaltet!`, 'success');
    }, 920);
    updateUi();
  }
  function startRun(seed) {
    global.SchreibbotArcadeAudio?.unlock?.();
    run = freshRun();
    if (room) raceStarted = true;
    run.seed = Number.isFinite(Number(seed)) ? Number(seed) : Math.floor(Math.random() * 100000);
    run.fuel = maxFuel(); run.bodyY = trackSurfaceY(0, run.seed) - 86;
    run.nextDiamondAt = Math.max(1, 1000 - (Math.floor(profile.totalMeters) % 1000));
    running = true; paused = false; raceFinished = false; profile.runs += 1;
    $('carPauseOverlay')?.setAttribute('hidden', ''); $('carTouchControls')?.removeAttribute('hidden'); saveProfile();
    sound('engineStart');
    if (room) sound('raceStart');
    tell(room ? 'Rennen gestartet.' : 'Fahrt gestartet.', 'success');
  }
  function pauseRun() {
    if (!running) return;
    running = false; paused = true; gas = false; brake = false; leanBack = false; leanForward = false;
    global.SchreibbotArcadeAudio?.stopEngine();
    $('carGas')?.classList.remove('isPressed'); $('carBrake')?.classList.remove('isPressed');
    $('carTouchControls')?.setAttribute('hidden', '');
    $('carPauseOverlay')?.removeAttribute('hidden');
    updateUi();
  }
  function resumeRun() {
    if (!paused) return;
    paused = false; running = true;
    $('carTouchControls')?.removeAttribute('hidden');
    $('carPauseOverlay')?.setAttribute('hidden', '');
    tell('Weiter.'); updateUi();
  }
  function endRun(reason) {
    running = false; paused = false; gas = false; brake = false; leanBack = false; leanForward = false;
    $('carPauseOverlay')?.setAttribute('hidden', ''); $('carTouchControls')?.removeAttribute('hidden');
    global.SchreibbotArcadeAudio?.stopEngine();
    if (reason && reason.toLowerCase().includes('umgekippt')) sound('crash');
    saveProfile();
    const gasButton = $('carGas'), brakeButton = $('carBrake');
    gasButton?.classList.remove('isPressed'); brakeButton?.classList.remove('isPressed');
    if (reason) tell(reason, reason.includes('Glückwunsch') ? 'success' : '');
  }
  function advanceDistance(delta) {
    if (!(delta > 0)) return;
    const before = Math.floor(profile.totalMeters / 1000);
    profile.totalMeters += delta;
    const after = Math.floor(profile.totalMeters / 1000);
    if (after > before) {
      profile.diamonds += after - before;
      run.nextDiamondAt += (after - before) * 1000;
      sound('diamond');
      tell('Diamant erhalten.', 'success');
    }
  }
  function updateObstacleDynamics(dt) {
    if (!run.obstacleDynamics) run.obstacleDynamics = new Map();
    for (const [index, object] of run.obstacleDynamics) {
      if (object.settled) continue;
      object.vy += 430 * dt;
      object.offsetY += object.vy * dt;
      object.offsetX += object.vx * dt;
      object.rotation += object.spin * dt;
      if (object.offsetY >= 0) {
        object.offsetY = 0;
        object.vy *= -.2;
        object.vx *= .68;
        object.spin *= .58;
      }
      if (Math.abs(object.vx) < .12 && Math.abs(object.vy) < 7 && Math.abs(object.spin) < .16) {
        object.settled = true; object.vx = 0; object.vy = 0; object.spin = 0;
      }
    }
  }

  function obstacleMetrics(obstacle) {
    const s = obstacle.scale || 1;
    const shape = {
      rock: { width: 48, height: 39, required: 7.5, stationary: true },
      tree: { width: 54, height: 100, required: 19, stationary: false },
      log: { width: 64, height: 18, required: 6.5, stationary: false },
      barrel: { width: 30, height: 38, required: 8.5, stationary: false },
      tire: { width: 46, height: 28, required: 8, stationary: false },
      stump: { width: 38, height: 34, required: 8.5, stationary: false },
      mud: { width: 70, height: 7, required: 0, stationary: true }
    }[obstacle.type] || { width: 48, height: 32, required: 8, stationary: true };
    return { ...shape, width: shape.width * s, height: shape.height * s, required: shape.required * (1 + Math.max(0, s - 1) * .35) };
  }

  function stepPhysics(dt) {
    if (!running) return;
    const wasAirborne = Boolean(run.airborne);
    const car = selectedCar();
    const upgrades = currentUpgrades();
    const terrainSlope = slopeAt(run.meters);
    const throttle = gas ? 1 : 0;
    const braking = brake ? 1 : 0;
    const lean = (leanBack ? -1 : 0) + (leanForward ? 1 : 0);
    const max = maxSpeed();
    const tireLevel = upgrades.tires || 0;
    const suspensionLevel = upgrades.suspension || 0;
    const stability = Math.min(.76, tireLevel * .052) + (car.stability - 1) * .22;
    const acceleration = (13.2 + upgrades.speed * .72) * car.accel * (1 + Math.min(.18, tireLevel * .003));
    const drag = .16 + run.speed * .012;
    run.speed += (throttle * acceleration - braking * (17 + tireLevel * .3) - drag - terrainSlope * run.speed * .48) * dt;
    run.speed = Math.max(0, Math.min(max, run.speed));

    const distance = run.speed * dt * DISTANCE_SCALE;
    const previousMeters = run.meters;
    run.meters += distance;
    advanceDistance(distance);
    run.fuel = Math.max(0, run.fuel - dt * (.13 + throttle * .30 + run.speed * .017));
    if (run.fuel <= 0) { endRun('Tank leer.'); return; }
    run.leanAngle += (lean * .43 - run.leanAngle) * Math.min(1, dt * 7.5);

    // Looping: the ring is part of the track. Distance along it is determined by
    // actual throttle/brake speed, so the player can stop or slow down anywhere.
    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = firstFeature; i < firstFeature + 5; i++) {
      const feature = featureAt(i);
      if (feature.type !== 'loop' || run.featuresDone.has(feature.id)) continue;
      if (previousMeters <= feature.x && run.meters >= feature.x) {
        run.featuresDone.add(feature.id);
        run.loop = { progress: 0, featureX: feature.x, startMeters: feature.x, spanMeters: LOOP_SPAN_M, targetY: terrainY(feature.x, run.seed) };
        run.velocityY = 0;
        sound('loop');
      }
    }

    // Ramps are physical track surfaces; suspension and gravity determine the response.
    // A cliff is empty space, not an automatic jump. The car leaves the last solid
    // ground with momentum, then gravity, gas, braking and player tilt determine the arc.
    if (!run.loop && !run.gap) {
      const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
      const frontCurrent = run.meters + WHEEL_BASE_M * .52;
      const search = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M));
      for (let i = Math.max(0, search - 1); i <= search + 1; i++) {
        const feature = featureAt(i);
        if (feature.type !== 'gap') continue;
        const start = feature.x - feature.gapWidthM / 2;
        const end = feature.x + feature.gapWidthM / 2;
        if (frontPrevious < start && frontCurrent >= start) {
          run.gap = { start, end, featureId: feature.id, landed: false };
          run.airborne = true;
          run.airTime = 0;
          sound('jump');
          break;
        }
      }
    }

    if (run.loop) {
      const previousBodyY = run.bodyY;
      const phase = Math.max(0, Math.min(1, (run.meters - run.loop.startMeters) / run.loop.spanMeters));
      run.loop.progress = phase;
      const theta = Math.PI / 2 - Math.PI * 2 * phase;
      run.bodyY = run.loop.targetY - 86 - LOOP_BODY_RADIUS + LOOP_BODY_RADIUS * Math.sin(theta);
      run.velocityY = (run.bodyY - previousBodyY) / Math.max(.001, dt);
      run.angle = theta - Math.PI / 2;
      run.angularVelocity = 0;
      run.airborne = false;
      if (phase >= 1) {
        profile.stunts += 1;
        profile.stuntPoints += 100;
        run.lastStunt = '★ +100';
        run.loop = null;
        run.bodyY = trackSurfaceY(run.meters, run.seed) - 86;
        run.velocityY = 0;
        run.angle = 0;
        run.airborne = false;
        run.stuntFlash = 1.8;
        sound('land');
        saveProfile();
      }
    } else if (run.gap) {
      run.velocityY += 620 * dt;
      run.bodyY += run.velocityY * dt;
      run.angularVelocity += (lean * 2.3 - run.angularVelocity * 1.15) * dt;
      run.angle += run.angularVelocity * dt;
      run.airborne = true;
      run.airTime += dt;
      const rearPastEdge = run.meters - WHEEL_BASE_M * .52 >= run.gap.end;
      if (rearPastEdge) {
        const landingY = trackSurfaceY(run.gap.end + .35, run.seed);
        if (run.bodyY + 75 > landingY + 42) {
          run.gap = null;
          sound('crash');
          endRun('In die Lava gefallen.');
          return;
        }
        run.gap = null;
        profile.stunts += 1;
        profile.stuntPoints += 80;
        run.lastStunt = '★ +80';
        run.stuntFlash = 1.6;
        sound('land');
      } else if (run.bodyY > 980) {
        run.gap = null;
        sound('crash');
        endRun('In die Lava gefallen.');
        return;
      }
    } else {
      const rearGround = trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed);
      const frontGround = trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed);
      const groundY = (rearGround + frontGround) / 2;
      const targetY = groundY - 86;
      if (run.bodyY === null) run.bodyY = targetY + 18;
      const slopeAngle = Math.atan2(frontGround - rearGround, WHEEL_BASE_M * PX_PER_METER);
      const springRest = targetY + 8;
      const penetration = Math.max(0, run.bodyY - springRest);
      const spring = 54 + suspensionLevel * 2.0;
      const damping = 10.2 + suspensionLevel * .52;
      let ay = 620;
      if (penetration > 0) ay -= penetration * spring + Math.max(0, run.velocityY) * damping;
      run.velocityY += ay * dt;
      run.bodyY += run.velocityY * dt;
      const maxBodyY = groundY - 75 + 28;
      if (run.bodyY > maxBodyY) {
        const excess = run.bodyY - maxBodyY;
        run.bodyY = maxBodyY;
        if (run.velocityY > 0) run.velocityY = -Math.min(280, run.velocityY * (.32 + Math.min(.22, suspensionLevel * .008)) + excess * 3.2);
      }
      run.airborne = run.bodyY < targetY + 1;
      if (run.airborne) run.airTime += dt;
      if (!wasAirborne && run.airborne && run.speed > 6) sound('jump');
      else if (wasAirborne && !run.airborne) {
        sound('land');
        if (run.airTime > .55) {
          const rating = run.airTime > 1.7 ? 3 : run.airTime > 1.05 ? 2 : 1;
          profile.stunts += 1;
          profile.stuntPoints += rating * 25;
          run.stuntFlash = 2.2;
          run.lastStunt = `${'★'.repeat(rating)} +${rating * 25}`;
        }
        run.airTime = 0;
      }
      const tiltTarget = Math.max(-1.0, Math.min(1.0, slopeAngle * (1.08 - stability) + (throttle ? -.03 : 0) + (braking ? .055 : 0) + run.leanAngle));
      run.angularVelocity += ((tiltTarget - run.angle) * (7.2 + suspensionLevel * .46) - run.angularVelocity * (3.7 + tireLevel * .72)) * dt;
      run.angle += run.angularVelocity * dt;
    }

    // World objects have measurable collision bounds. The front wheel meets their
    // collider first; speed and object height decide whether the suspension can climb it.
    const obstacleIndex = Math.floor((run.meters - 68) / (OBSTACLE_GAP_M - 12));
    for (let i = Math.max(0, obstacleIndex - 2); i <= obstacleIndex + 2; i++) {
      if (i < 0) continue;
      const baseObstacle = obstacleAt(i);
      const objects = [baseObstacle, ...(baseObstacle.pair ? [baseObstacle.pair] : [])];
      for (let part = 0; part < objects.length; part++) {
        const obstacle = objects[part];
        const hitKey = part ? obstacle.id : i;
        if (run.obstaclesHit.has(hitKey)) continue;
        const metrics = obstacleMetrics(obstacle);
        const halfWidthM = metrics.width / (2 * PX_PER_METER);
        const wheelRadiusM = 25 / PX_PER_METER;
        const contactStart = obstacle.x - halfWidthM - wheelRadiusM - WHEEL_BASE_M * .52;
        const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
        const frontCurrent = run.meters + WHEEL_BASE_M * .52;
        const contacted = previousMeters < contactStart && frontCurrent >= obstacle.x - halfWidthM - wheelRadiusM;
        if (!contacted) continue;
        const obstacleGround = trackSurfaceY(obstacle.x, run.seed);
        const obstacleTop = obstacleGround - metrics.height;
        const carBottom = run.bodyY + 75;
        if (run.airborne && carBottom < obstacleTop - 5) { run.obstaclesHit.add(hitKey); continue; }
        if (obstacle.type === 'mud') {
          run.obstaclesHit.add(hitKey);
          run.speed *= .78;
          run.velocityY -= 6;
          sound('bump');
          continue;
        }
        if (run.speed < metrics.required) {
          run.speed = 0;
          run.meters = Math.min(run.meters, contactStart - .05);
          run.angle = Math.min(.95, run.angle + .22);
          run.angularVelocity = 0;
          sound('crash');
          endRun('Nicht geschafft.');
          return;
        }
        run.obstaclesHit.add(hitKey);
        sound('bump');
        if (!metrics.stationary) {
          const object = {
            offsetX: 0, offsetY: 0,
            vx: (obstacle.type === 'tree' ? 1.5 : 2.0) + run.speed * .12,
            vy: obstacle.type === 'tree' ? -48 : obstacle.type === 'barrel' ? -88 : -72,
            rotation: 0, spin: obstacle.type === 'tree' ? .92 : 1.55, settled: false
          };
          run.obstacleDynamics.set(hitKey, object);
          if (obstacle.type === 'tree') sound('treeFall');
        }
        const bounce = Math.sqrt(2 * 620 * Math.max(10, metrics.height)) * .34;
        run.velocityY = Math.min(run.velocityY, -bounce - run.speed * .45 - suspensionLevel * .7);
        run.bodyY -= Math.min(16, metrics.height * .18);
        run.speed *= Math.max(.78, .96 - suspensionLevel * .003);
        run.angularVelocity += (deterministic(i, run.seed + 30) - .5) * (1.05 - Math.min(.7, tireLevel * .055));
        run.airborne = true;
        run.airTime = 0;
      }
    }

    // Five collectible coins per group.
    const coinIndex = Math.floor((run.meters - 70) / COIN_GROUP_GAP_M);
    for (let i = Math.max(0, coinIndex - 1); i <= coinIndex + 1; i++) {
      for (let part = 0; part < 5; part++) {
        const coin = coinAt(i, part);
        if (run.collected.has(coin.id) || Math.abs(run.meters - coin.x) > .95) continue;
        const coinY = terrainY(coin.x, run.seed) - coin.yOffset;
        if (Math.abs((run.bodyY + 18) - coinY) < 92) { run.collected.add(coin.id); profile.coins += COIN_VALUE; sound('coin'); }
      }
    }

    run.wheelAngle += run.speed * dt * .82;
    run.stuntFlash = Math.max(0, (run.stuntFlash || 0) - dt);
    updateObstacleDynamics(dt);
    const groundNow = trackSurfaceY(run.meters, run.seed);
    const wheelGroundPenetration = run.bodyY + 75 - groundNow;
    if (!run.loop && !run.gap && (Math.abs(run.angle) > 1.58 || wheelGroundPenetration > 58)) {
      run.crash = true;
      run.speed = 0;
      endRun('Auto umgekippt.');
    }
    if (room && room.status === 'playing' && run.meters >= 1000 && !raceFinished) finishRace();
  }

  function drawTree(x, y, scale = 1, fallen = false, variant = 0) {
    ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
    if (fallen) {
      ctx.rotate(.02);
      ctx.fillStyle = '#765037'; ctx.strokeStyle = '#4d382b'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.roundRect(-39, -8, 78, 16, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#4d382b'; ctx.beginPath(); ctx.arc(39, 0, 8, 0, Math.PI * 2); ctx.fill();
      ctx.restore(); return;
    }
    const trunk = ctx.createLinearGradient(-6, 0, 7, 0); trunk.addColorStop(0, '#4d3327'); trunk.addColorStop(.5, '#986642'); trunk.addColorStop(1, '#5d3c2b');
    ctx.fillStyle = trunk; ctx.fillRect(-6, -47, 12, 49);
    ctx.strokeStyle = 'rgba(255,220,170,.35)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-2, -39); ctx.lineTo(-2, -8); ctx.stroke();
    const greens = variant % 2 ? ['#1e6448', '#2e8053', '#4b9b5b', '#78b76c'] : ['#1c5a43', '#28764b', '#438c4f', '#70a95e'];
    for (let i = 0; i < 4; i++) {
      const top = -116 + i * 21, width = 17 + i * 6;
      ctx.fillStyle = greens[i]; ctx.beginPath();
      ctx.moveTo(0, top); ctx.quadraticCurveTo(-width * .5, top + 18, -width - 7, top + 43);
      ctx.quadraticCurveTo(-width * .35, top + 39, -width * .25, top + 48);
      ctx.quadraticCurveTo(0, top + 40, width * .25, top + 48);
      ctx.quadraticCurveTo(width * .35, top + 39, width + 7, top + 43);
      ctx.quadraticCurveTo(width * .5, top + 18, 0, top); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(221,255,205,.18)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-width * .35, top + 36); ctx.quadraticCurveTo(-3, top + 19, 0, top + 4); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(255,255,255,.16)'; ctx.beginPath(); ctx.ellipse(-10, -83, 6, 13, -.3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawFeature(feature, w) {
    const activeLoop = feature.type === 'loop' && run.loop && run.loop.featureX === feature.x;
    const x = activeLoop ? VIEW_CAR_X : VIEW_CAR_X + (feature.x - run.meters) * PX_PER_METER;
    if (x < -300 || x > w + 300) return;
    const y = terrainY(feature.x, run.seed);
    const worldX = meters => VIEW_CAR_X + (meters - run.meters) * PX_PER_METER;
    const surfaceY = meters => trackSurfaceY(meters, run.seed);
    ctx.save();
    if (feature.type === 'bridge') {
      const left = feature.x - 9.1, right = feature.x + 9.1;
      for (let m = left + 1; m < right; m += 2.2) {
        const bx = worldX(m), by = surfaceY(m);
        ctx.strokeStyle = '#49382c'; ctx.lineWidth = 9;
        ctx.beginPath(); ctx.moveTo(bx, by + 3); ctx.lineTo(bx, Math.min(720, by + 92)); ctx.stroke();
        ctx.strokeStyle = 'rgba(217,180,130,.75)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(bx - 2, by + 7); ctx.lineTo(bx - 2, Math.min(716, by + 87)); ctx.stroke();
      }
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#422f27'; ctx.lineWidth = 36; ctx.beginPath();
      for (let m = left; m <= right; m += .25) {
        const px = worldX(m), py = surfaceY(m) + 2;
        if (m === left) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke(); ctx.strokeStyle = '#a9794f'; ctx.lineWidth = 26; ctx.stroke();
      ctx.strokeStyle = '#e0bd88'; ctx.lineWidth = 2.4;
      for (let m = left + .8; m <= right - .4; m += 1.1) {
        const px = worldX(m), py = surfaceY(m);
        ctx.beginPath(); ctx.moveTo(px, py - 9); ctx.lineTo(px, py + 9); ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(255,238,203,.8)'; ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(worldX(left + .4), surfaceY(left + .4) - 13); ctx.lineTo(worldX(right - .4), surfaceY(right - .4) - 13); ctx.stroke();
    } else if (feature.type === 'ramp' || feature.type === 'doubleRamp') {
      const drawRamp = (startM, endM) => {
        const startX = worldX(startM), endX = worldX(endM);
        const startY = surfaceY(startM), endY = surfaceY(endM);
        ctx.beginPath();
        for (let m = startM; m <= endM; m += .25) {
          const px = worldX(m), py = surfaceY(m);
          if (m === startM) ctx.moveTo(px, py + 9); else ctx.lineTo(px, py + 9);
        }
        ctx.lineTo(endX, endY + 27); ctx.lineTo(startX, startY + 27); ctx.closePath();
        const ramp = ctx.createLinearGradient(startX, startY, endX, endY + 24);
        ramp.addColorStop(0, '#d6a36b'); ramp.addColorStop(.55, '#a76b43'); ramp.addColorStop(1, '#65402d');
        ctx.fillStyle = ramp; ctx.fill();
        ctx.strokeStyle = '#f3d09a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(startX + 4, startY - 5); ctx.lineTo(endX - 3, endY - 5); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.28)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(startX + 17, startY + 2); ctx.lineTo(endX - 10, endY - 8); ctx.stroke();
      };
      if (feature.type === 'ramp') drawRamp(feature.x - 5.3, feature.x + 5.8);
      else {
        drawRamp(feature.x - 8, feature.x - .7);
        drawRamp(feature.x + 6.7, feature.x + 12);
      }
    } else if (feature.type === 'hill') {
      const left = feature.x - 13.5, right = feature.x + 13.5;
      ctx.beginPath();
      for (let m = left; m <= right; m += .3) {
        const px = worldX(m), py = surfaceY(m);
        if (m === left) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.lineTo(worldX(right), 720); ctx.lineTo(worldX(left), 720); ctx.closePath();
      const hill = ctx.createLinearGradient(0, y - feature.hillHeight, 0, 720);
      hill.addColorStop(0, '#9b8661'); hill.addColorStop(.22, '#718a57'); hill.addColorStop(.65, '#567c46'); hill.addColorStop(1, '#354f34');
      ctx.fillStyle = hill; ctx.fill();
      ctx.strokeStyle = '#b7c58c'; ctx.lineWidth = 5; ctx.beginPath();
      for (let m = left; m <= right; m += .3) {
        const px = worldX(m), py = surfaceY(m) - 2;
        if (m === left) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      for (let n = 0; n < 8; n++) {
        const m = left + 1.8 + n * 3.2, px = worldX(m), py = surfaceY(m) + 3;
        ctx.fillStyle = n % 2 ? '#756f60' : '#93866d'; ctx.beginPath();
        ctx.moveTo(px - 15, py + 7); ctx.lineTo(px - 8, py - 8); ctx.lineTo(px + 5, py - 12); ctx.lineTo(px + 17, py + 6); ctx.closePath(); ctx.fill();
      }
    } else if (feature.type === 'gap') {
      const half = feature.gapWidthM * PX_PER_METER / 2;
      const leftX = worldX(feature.x) - half, rightX = worldX(feature.x) + half;
      const leftY = surfaceY(feature.x - feature.gapWidthM / 2), rightY = surfaceY(feature.x + feature.gapWidthM / 2);
      const pit = ctx.createLinearGradient(0, Math.min(leftY, rightY), 0, 720);
      pit.addColorStop(0, '#52251b'); pit.addColorStop(.18, '#b83c18'); pit.addColorStop(.48, '#ff7620'); pit.addColorStop(.74, '#9d2812'); pit.addColorStop(1, '#170f12');
      ctx.fillStyle = pit; ctx.beginPath(); ctx.moveTo(leftX, leftY - 3); ctx.lineTo(rightX, rightY - 3); ctx.lineTo(rightX + 28, 720); ctx.lineTo(leftX - 28, 720); ctx.closePath(); ctx.fill();
      const glow = ctx.createRadialGradient((leftX + rightX) / 2, Math.min(leftY, rightY) + 120, 4, (leftX + rightX) / 2, Math.min(leftY, rightY) + 160, 260);
      glow.addColorStop(0, 'rgba(255,190,57,.58)'); glow.addColorStop(1, 'rgba(255,90,20,0)');
      ctx.fillStyle = glow; ctx.fillRect(leftX - 80, Math.min(leftY, rightY), rightX - leftX + 160, 420);
      ctx.strokeStyle = '#f6a05a'; ctx.lineWidth = 8; ctx.beginPath();
      ctx.moveTo(leftX, leftY - 2); ctx.lineTo(leftX + 5, leftY + 17);
      ctx.moveTo(rightX - 5, rightY + 17); ctx.lineTo(rightX, rightY - 2); ctx.stroke();
    } else if (feature.type === 'loop') {
      const radius = LOOP_RADIUS_PX;
      const centreY = y - radius;
      const ring = ctx.createLinearGradient(x - radius, centreY - radius, x + radius, centreY + radius);
      ring.addColorStop(0, '#b87942'); ring.addColorStop(.45, '#f4d28e'); ring.addColorStop(1, '#87512f');
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#1b2a34'; ctx.lineWidth = 52; ctx.beginPath(); ctx.arc(x, centreY, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#62412f'; ctx.lineWidth = 40; ctx.stroke();
      ctx.strokeStyle = ring; ctx.lineWidth = 29; ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,.72)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, centreY, radius - 14, Math.PI + .12, -.12, false); ctx.stroke();
      ctx.strokeStyle = 'rgba(21,40,52,.65)'; ctx.lineWidth = 13; ctx.beginPath(); ctx.arc(x, centreY, radius - 1, 0, Math.PI * 2); ctx.stroke();
      const supportY = y + 132;
      for (const side of [-1, 1]) {
        const sx = x + side * radius * .64;
        ctx.strokeStyle = '#3e332b'; ctx.lineWidth = 17; ctx.beginPath(); ctx.moveTo(sx, y - 2); ctx.lineTo(sx, supportY); ctx.stroke();
        ctx.strokeStyle = '#c9a477'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(sx - 3, y + 1); ctx.lineTo(sx - 3, supportY - 2); ctx.stroke();
        ctx.fillStyle = '#533c2b'; ctx.fillRect(sx - 28, supportY - 1, 56, 10);
      }
      for (let stripe = -3; stripe <= 3; stripe++) {
        ctx.fillStyle = stripe % 2 ? '#f5e1b4' : '#263b4a';
        ctx.fillRect(x + stripe * 22 - 4, centreY - radius - 3, 8, 24);
      }
    }
    ctx.restore();
  }
  function drawLoopForeground() {
    if (!run.loop) return;
    const radius = LOOP_RADIUS_PX;
    const baseY = terrainY(run.loop.featureX, run.seed);
    const centreY = baseY - radius;
    ctx.save();
    // The lower half is the near/front side. Painting it after the vehicle creates
    // the requested depth illusion: the car disappears behind the loop on its return.
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#1d3443'; ctx.lineWidth = 50; ctx.beginPath(); ctx.arc(VIEW_CAR_X, centreY, radius, .07, Math.PI - .07); ctx.stroke();
    ctx.strokeStyle = '#80502f'; ctx.lineWidth = 39; ctx.beginPath(); ctx.arc(VIEW_CAR_X, centreY, radius, .07, Math.PI - .07); ctx.stroke();
    const rail = ctx.createLinearGradient(VIEW_CAR_X - radius, centreY, VIEW_CAR_X + radius, baseY);
    rail.addColorStop(0, '#f7d27b'); rail.addColorStop(.5, '#fff7d9'); rail.addColorStop(1, '#a85f2c');
    ctx.strokeStyle = rail; ctx.lineWidth = 28; ctx.beginPath(); ctx.arc(VIEW_CAR_X, centreY, radius, .07, Math.PI - .07); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(VIEW_CAR_X, centreY, radius - 13, .12, Math.PI - .12); ctx.stroke();
    ctx.restore();
  }
  function drawGem(x, y, size = 17) {
    ctx.save(); ctx.translate(x, y);
    ctx.shadowColor = '#47e9ff'; ctx.shadowBlur = 24;
    const g = ctx.createLinearGradient(-size, -size, size, size); g.addColorStop(0, '#f1ffff'); g.addColorStop(.35, '#6cf3ff'); g.addColorStop(1, '#268bd3');
    ctx.fillStyle = g; ctx.strokeStyle = '#e4ffff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, -size); ctx.lineTo(size * .82, -size * .25); ctx.lineTo(size * .58, size * .72); ctx.lineTo(0, size); ctx.lineTo(-size * .58, size * .72); ctx.lineTo(-size * .82, -size * .25); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.shadowBlur = 0; ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.beginPath(); ctx.moveTo(0, -size + 3); ctx.lineTo(0, size - 3); ctx.moveTo(-size * .6, -size * .22); ctx.lineTo(size * .6, -size * .22); ctx.stroke();
    ctx.restore();
  }
  function drawTrack(w, h) {
    const startM = Math.max(0, run.meters - VIEW_CAR_X / PX_PER_METER - 12);
    const endM = run.meters + (w - VIEW_CAR_X) / PX_PER_METER + 18;
    const step = .35;
    const firstM = Math.floor(startM / step) * step;
    ctx.beginPath();
    for (let m = firstM; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed);
      if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 30, h + 30); ctx.lineTo(-30, h + 30); ctx.closePath();
    const grass = ctx.createLinearGradient(0, 430, 0, h);
    grass.addColorStop(0, '#72b95c'); grass.addColorStop(.28, '#438c4f'); grass.addColorStop(1, '#24553a');
    ctx.fillStyle = grass; ctx.fill();

    // Road follows the very same world surface used by the physics.
    ctx.beginPath();
    for (let m = firstM; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed);
      if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#4e3b2c'; ctx.lineWidth = 36; ctx.stroke();
    ctx.strokeStyle = '#a77b4e'; ctx.lineWidth = 26; ctx.stroke();
    ctx.strokeStyle = 'rgba(233,196,139,.55)'; ctx.lineWidth = 2.2; ctx.stroke();
    // Centre markings are fixed to world coordinates, so they do not crawl along the road.
    ctx.strokeStyle = '#e0bd88'; ctx.lineWidth = 2.6; ctx.lineCap = 'round';
    const markStart = Math.floor(startM / 8) * 8;
    for (let markM = markStart; markM <= endM; markM += 8) {
      const x1 = VIEW_CAR_X + (markM - run.meters) * PX_PER_METER;
      const x2 = VIEW_CAR_X + (markM + 2.8 - run.meters) * PX_PER_METER;
      const y1 = trackSurfaceY(markM, run.seed) - 1, y2 = trackSurfaceY(markM + 2.8, run.seed) - 1;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.strokeStyle = '#8fbd62'; ctx.lineWidth = 4; ctx.beginPath();
    for (let m = firstM; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed) + 18;
      if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // The gap is empty space, not a painted ramp. Its lava pit is drawn as a world object.
    const gapFirst = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = gapFirst; i < gapFirst + 6; i++) {
      const feature = featureAt(i); if (feature.type !== 'gap') continue;
      const half = feature.gapWidthM * PX_PER_METER / 2;
      const left = VIEW_CAR_X + (feature.x - run.meters) * PX_PER_METER - half;
      const right = VIEW_CAR_X + (feature.x - run.meters) * PX_PER_METER + half;
      if (right < -30 || left > w + 30) continue;
      const leftY = trackSurfaceY(feature.x - feature.gapWidthM / 2, run.seed);
      const rightY = trackSurfaceY(feature.x + feature.gapWidthM / 2, run.seed);
      const pit = ctx.createLinearGradient(0, Math.min(leftY, rightY), 0, h);
      pit.addColorStop(0, '#52251b'); pit.addColorStop(.2, '#c33d15'); pit.addColorStop(.5, '#ff7620'); pit.addColorStop(1, '#170f12');
      ctx.fillStyle = pit; ctx.beginPath(); ctx.moveTo(left, leftY - 4); ctx.lineTo(right, rightY - 4); ctx.lineTo(right + 22, h); ctx.lineTo(left - 22, h); ctx.closePath(); ctx.fill();
    }

    // Layered trees and grass stay in the moving world while the alpine image stays scenic.
    for (let m = Math.floor(startM / 36) * 36; m <= endM; m += 36) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed) - 6;
      drawTree(x + 28, y - 9, .72 + deterministic(Math.round(m / 36), run.seed + 71) * .32, false, Math.round(m / 36));
    }
    for (let m = Math.floor(startM / 2) * 2; m <= endM; m += 2) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed) + 10;
      const blade = 5 + deterministic(Math.round(m), run.seed + 44) * 8;
      ctx.strokeStyle = deterministic(Math.round(m), run.seed + 46) > .5 ? '#b5db75' : '#2d7545'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 3, y - blade); ctx.moveTo(x + 1, y); ctx.lineTo(x + 5, y - blade * .8); ctx.stroke();
    }

    // Real visible world objects. Main rocks are buried and never receive dynamics.
    const drawObstacle = (obstacle, key, index) => {
      const dynamics = run.obstacleDynamics?.get(key);
      const staticRock = isStaticStone(obstacle);
      const x = VIEW_CAR_X + (obstacle.x - run.meters + (dynamics?.offsetX || 0)) * PX_PER_METER;
      if (x < -110 || x > w + 110) return;
      const y = trackSurfaceY(obstacle.x, run.seed) + (staticRock ? 5 : (dynamics?.offsetY || 0));
      const size = obstacle.scale || 1;
      ctx.save(); ctx.translate(x, y);
      if (!staticRock) ctx.rotate(dynamics?.rotation || 0);
      if (obstacle.type === 'rock') {
        const rock = ctx.createLinearGradient(-20, -40, 18, 8);
        rock.addColorStop(0, '#e1e7e8'); rock.addColorStop(.42, '#8a9ba1'); rock.addColorStop(1, '#45545b');
        ctx.fillStyle = rock; ctx.strokeStyle = '#35474d'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(-25 * size, 8); ctx.lineTo(-22 * size, -21 * size); ctx.lineTo(-8 * size, -39 * size); ctx.lineTo(17 * size, -34 * size); ctx.lineTo(28 * size, -10 * size); ctx.lineTo(23 * size, 9); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.52)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-13 * size, -23 * size); ctx.lineTo(-4 * size, -32 * size); ctx.stroke();
      } else if (obstacle.type === 'tree') {
        drawTree(0, -4, 1.12 * size, false, Number(index) || 0);
      } else if (obstacle.type === 'mud') {
        ctx.fillStyle = '#503e32'; ctx.strokeStyle = '#3a302a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(0, 2, 35 * size, 8 * size, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.fillStyle = 'rgba(151,184,158,.65)'; ctx.beginPath(); ctx.ellipse(-10, -1, 11 * size, 3 * size, -.1, 0, Math.PI * 2); ctx.fill();
      } else if (obstacle.type === 'barrel') {
        ctx.fillStyle = '#b64d32'; ctx.strokeStyle = '#553b2f'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-13 * size, -31 * size, 26 * size, 38 * size, 7); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#d6c6a2'; ctx.fillRect(-14 * size, -24 * size, 28 * size, 4); ctx.fillRect(-14 * size, -8 * size, 28 * size, 4);
      } else if (obstacle.type === 'tire') {
        ctx.fillStyle = '#202b32'; ctx.strokeStyle = '#59636a'; ctx.lineWidth = 4; ctx.beginPath(); ctx.ellipse(0, -7, 22 * size, 15 * size, -.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#99a2a5'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(0, -7, 9 * size, 6 * size, -.1, 0, Math.PI * 2); ctx.stroke();
      } else if (obstacle.type === 'stump') {
        ctx.fillStyle = '#80552f'; ctx.strokeStyle = '#513a27'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-17 * size, -29 * size, 34 * size, 34 * size, 5); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#d2ad71'; ctx.beginPath(); ctx.ellipse(0, -29 * size, 17 * size, 6 * size, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else {
        ctx.rotate(-.08); ctx.fillStyle = '#765037'; ctx.strokeStyle = '#4d382b'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-30 * size, -9 * size, 60 * size, 18 * size, 8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#e4c28e'; ctx.beginPath(); ctx.arc(29 * size, 0, 7 * size, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    };
    const firstObstacle = Math.max(0, Math.floor((run.meters - 68) / (OBSTACLE_GAP_M - 12)) - 1);
    for (let i = firstObstacle; i < firstObstacle + 13; i++) {
      const obstacle = obstacleAt(i);
      drawObstacle(obstacle, i, i);
      if (obstacle.pair) drawObstacle(obstacle.pair, obstacle.pair.id, obstacle.pair.index);
    }

    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = firstFeature; i < firstFeature + 6; i++) drawFeature(featureAt(i), w);

    const groups = Math.max(0, Math.floor((run.meters - 70) / COIN_GROUP_GAP_M) - 1);
    for (let i = groups; i < groups + 10; i++) for (let part = 0; part < 5; part++) {
      const coin = coinAt(i, part); if (run.collected.has(coin.id)) continue;
      const x = VIEW_CAR_X + (coin.x - run.meters) * PX_PER_METER;
      if (x < -25 || x > w + 25) continue;
      const y = terrainY(coin.x, run.seed) - coin.yOffset;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.sin(gameTime * 3 + part) * .12);
      const shine = ctx.createLinearGradient(-9, -11, 9, 11); shine.addColorStop(0, '#fff4af'); shine.addColorStop(.5, '#ffc83d'); shine.addColorStop(1, '#d98b17');
      ctx.fillStyle = shine; ctx.strokeStyle = '#9b6513'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(0, 0, 10, 13, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#fff4bf'; ctx.lineWidth = 2; ctx.beginPath(); ctx.ellipse(-2, -1, 3, 7, 0, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
    }
    const diamondX = VIEW_CAR_X + (run.nextDiamondAt - run.meters) * PX_PER_METER;
    if (diamondX > -40 && diamondX < w + 40) drawGem(diamondX, terrainY(run.nextDiamondAt, run.seed) - 128, 22);
    if (room) {
      const finishX = VIEW_CAR_X + (1000 - run.meters) * PX_PER_METER;
      if (finishX > -100 && finishX < w + 100) {
        const groundY = terrainY(1000, run.seed); ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 10;
        ctx.fillStyle = '#263d50'; ctx.fillRect(finishX - 7, groundY - 170, 15, 174); ctx.fillRect(finishX + 84, groundY - 170, 15, 174);
        ctx.shadowBlur = 0; ctx.fillStyle = '#e9f0f3'; ctx.fillRect(finishX - 7, groundY - 178, 106, 20);
        ctx.fillStyle = '#fff'; ctx.fillRect(finishX + 3, groundY - 164, 85, 52);
        for (let row = 0; row < 4; row++) for (let col = 0; col < 7; col++) if ((row + col) % 2 === 0) { ctx.fillStyle = '#152534'; ctx.fillRect(finishX + 3 + col * 12.15, groundY - 164 + row * 13, 12.15, 13); }
        ctx.fillStyle = '#173b5b'; ctx.font = '1000 23px system-ui'; ctx.textAlign = 'center'; ctx.fillText('ZIEL', finishX + 46, groundY - 189);
        ctx.fillStyle = '#fff'; ctx.font = '900 14px system-ui'; ctx.fillText('1.000 M', finishX + 46, groundY - 94);
        ctx.restore();
      }
    }
  }
  function drawWheel(x, y, tireLevel = 0) {
    const radius = 22 + Math.min(4, tireLevel * .075);
    ctx.save(); ctx.translate(x, y); ctx.rotate(run.wheelAngle);
    const tire = ctx.createRadialGradient(-5, -6, 3, 0, 0, radius + 1);
    tire.addColorStop(0, '#58616a'); tire.addColorStop(.34, '#303943'); tire.addColorStop(.84, '#111920'); tire.addColorStop(1, '#05090d');
    ctx.fillStyle = tire; ctx.beginPath(); ctx.arc(0, 0, radius, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#090f14'; ctx.lineWidth = 3.2; ctx.stroke();
    ctx.strokeStyle = tireLevel >= 15 ? '#c1cbd2' : '#87939a'; ctx.lineWidth = 2.5;
    const treadCount = 14 + Math.min(8, Math.floor(tireLevel / 6));
    for (let i = 0; i < treadCount; i++) {
      ctx.rotate(Math.PI * 2 / treadCount); ctx.beginPath(); ctx.moveTo(0, -radius + 4); ctx.lineTo(0, -radius + .5); ctx.stroke();
    }
    const rim = ctx.createRadialGradient(-4, -5, 2, 0, 0, radius * .62);
    rim.addColorStop(0, '#f4f7f8'); rim.addColorStop(.38, tireLevel >= 20 ? '#e5c46e' : '#aebbc4'); rim.addColorStop(1, tireLevel >= 35 ? '#6d7ce2' : '#4b5c68');
    ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(0, 0, radius * .62, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#dce4e8'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = tireLevel >= 35 ? '#263c80' : '#5c6e7c';
    for (let i = 0; i < 8; i++) { ctx.rotate(Math.PI / 4); ctx.beginPath(); ctx.roundRect(-1.5, -radius * .48, 3, radius * .34, 1); ctx.fill(); }
    ctx.fillStyle = '#273744'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#dbe5e9'; ctx.beginPath(); ctx.arc(-1.2, -1.5, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawSpring(x, y, suspensionLevel = 0) {
    const rise = 12 + Math.min(7, suspensionLevel * .14);
    ctx.save();
    ctx.strokeStyle = '#253541'; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y - rise - 4); ctx.lineTo(x, y + rise + 4); ctx.stroke();
    ctx.strokeStyle = suspensionLevel >= 25 ? '#f0b64d' : suspensionLevel >= 10 ? '#d94f46' : '#bdc6cc';
    ctx.lineWidth = 3.2; ctx.beginPath();
    const coils = 5 + Math.min(3, Math.floor(suspensionLevel / 12));
    for (let i = 0; i <= coils * 2; i++) {
      const py = y - rise + (rise * 2) * i / (coils * 2);
      const px = x + (i % 2 ? 5 : -5);
      if (i === 0) ctx.moveTo(x, py); else ctx.lineTo(px, py);
    }
    ctx.stroke(); ctx.restore();
  }
  function drawTank(upgrades) {
    const level = upgrades.tank || 0;
    const scale = .68 + Math.min(1.25, level * .026);
    const tier = level >= 40 ? 'ultra' : level >= 10 ? 'gold' : 'steel';
    const colors = {
      steel: ['#b8c5cc', '#526675', '#e5edf0'],
      gold: ['#fff0a3', '#a9791e', '#e1b54c'],
      ultra: ['#f1cbff', '#61458d', '#90b7ff']
    }[tier];
    const width = 17 + Math.min(18, level * .32), height = 15 + Math.min(12, level * .22);
    ctx.save(); ctx.translate(-48, -19); ctx.scale(scale, scale);
    const tank = ctx.createLinearGradient(-width / 2, -height, width / 2, height);
    tank.addColorStop(0, colors[0]); tank.addColorStop(.48, colors[2]); tank.addColorStop(1, colors[1]);
    ctx.fillStyle = tank; ctx.strokeStyle = '#283b48'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(-width / 2, -height / 2, width, height, 4); ctx.fill(); ctx.stroke();
    ctx.fillStyle = colors[1]; ctx.fillRect(-width * .22, -height * .66, width * .44, 4);
    ctx.strokeStyle = 'rgba(255,255,255,.62)'; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(-width * .3, -height * .22); ctx.lineTo(width * .24, -height * .22); ctx.stroke();
    if (tier === 'ultra') { ctx.shadowColor = '#9b7aff'; ctx.shadowBlur = 12; ctx.strokeStyle = '#e6ccff'; ctx.lineWidth = 1.5; ctx.stroke(); ctx.shadowBlur = 0; }
    ctx.restore();
  }
  function drawEngine(upgrades) {
    const level = upgrades.speed || 0;
    const tier = level >= 40 ? ['#d6c6ff', '#684ea1'] : level >= 20 ? ['#e9bd57', '#78521f'] : level >= 10 ? ['#a8c9d5', '#355b73'] : ['#7a8a91', '#303c45'];
    ctx.save(); ctx.translate(50, -18);
    ctx.fillStyle = '#28343c'; ctx.beginPath(); ctx.roundRect(-15, -7, 31, 16, 4); ctx.fill();
    const casing = ctx.createLinearGradient(-12, -14, 14, 12);
    casing.addColorStop(0, tier[0]); casing.addColorStop(1, tier[1]);
    ctx.fillStyle = casing; ctx.strokeStyle = '#172630'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.roundRect(-13, -15, 27 + Math.min(12, level * .16), 17, 4); ctx.fill(); ctx.stroke();
    const vents = 2 + Math.min(4, Math.floor(level / 9));
    ctx.strokeStyle = 'rgba(20,35,43,.76)'; ctx.lineWidth = 2;
    for (let i = 0; i < vents; i++) { const vx = -8 + i * (22 / Math.max(1, vents - 1)); ctx.beginPath(); ctx.moveTo(vx, -11); ctx.lineTo(vx, -3); ctx.stroke(); }
    if (level >= 10) { ctx.fillStyle = tier[0]; ctx.fillRect(-4, -21, 14, 7); ctx.strokeStyle = '#1c2932'; ctx.lineWidth = 2; ctx.strokeRect(-4, -21, 14, 7); }
    if (level >= 25) { ctx.fillStyle = '#dbe7ed'; ctx.fillRect(7, -22, 9, 8); ctx.fillStyle = '#263843'; ctx.fillRect(8, -20, 7, 3); }
    ctx.restore();
  }
  function drawDriver() {
    const character = profile.character || CHARACTER_DEFAULTS;
    if (!character.visible) return;
    const hair = CHARACTER_OPTIONS.hair[character.hair] || CHARACTER_OPTIONS.hair.dark;
    const hairStyle = CHARACTER_OPTIONS.hairStyle[character.hairStyle] || 'short';
    const skin = CHARACTER_OPTIONS.skin[character.skin] || CHARACTER_OPTIONS.skin.medium;
    const headShape = character.head || 'normal';
    const jacket = CHARACTER_OPTIONS.jacket[character.jacket] || CHARACTER_OPTIONS.jacket.blue;
    const pants = CHARACTER_OPTIONS.pants[character.pants] || CHARACTER_OPTIONS.pants.dark;
    const shoes = CHARACTER_OPTIONS.shoes[character.shoes] || CHARACTER_OPTIONS.shoes.white;
    ctx.save();
    ctx.fillStyle = '#29364a'; ctx.beginPath(); ctx.moveTo(-14, -12); ctx.quadraticCurveTo(-8, -24, 5, -24); ctx.lineTo(22, -9); ctx.lineTo(17, 0); ctx.lineTo(-8, -1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = pants; ctx.beginPath(); ctx.moveTo(-8, -15); ctx.lineTo(5, -13); ctx.lineTo(23, 1); ctx.lineTo(16, 5); ctx.lineTo(-4, -5); ctx.closePath(); ctx.fill();
    ctx.fillStyle = shoes; ctx.beginPath(); ctx.roundRect(13, -1, 16, 7, 3); ctx.fill(); ctx.strokeStyle = '#1f2933'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = jacket; ctx.beginPath(); ctx.moveTo(-13, -41); ctx.quadraticCurveTo(-4, -47, 7, -39); ctx.lineTo(14, -21); ctx.lineTo(5, -11); ctx.lineTo(-11, -18); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = shadeColor(jacket, -38); ctx.lineWidth = 2; ctx.stroke();
    ctx.strokeStyle = jacket; ctx.lineWidth = 6; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(3, -34); ctx.quadraticCurveTo(16, -29, 24, -23); ctx.stroke();
    ctx.fillStyle = skin; ctx.beginPath(); ctx.arc(25, -22, 4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = skin; ctx.fillRect(-3, -49, 8, 10); ctx.beginPath();
    if (headShape === 'round') ctx.arc(1, -56, 13, 0, Math.PI * 2);
    else if (headShape === 'square') ctx.roundRect(-11, -69, 25, 26, 6);
    else ctx.ellipse(1, -56, 12, 14, -.08, 0, Math.PI * 2);
    ctx.fill(); ctx.strokeStyle = 'rgba(86,50,37,.45)'; ctx.lineWidth = 1; ctx.stroke();
    if (hairStyle !== 'none') {
      ctx.fillStyle = hair;
      if (hairStyle === 'spiky') {
        ctx.beginPath(); ctx.moveTo(-11, -57); ctx.lineTo(-14, -69); ctx.lineTo(-5, -65); ctx.lineTo(-1, -77); ctx.lineTo(5, -66); ctx.lineTo(13, -72); ctx.lineTo(14, -57); ctx.lineTo(8, -62); ctx.quadraticCurveTo(0, -67, -8, -59); ctx.closePath(); ctx.fill();
      } else if (hairStyle === 'long') {
        ctx.beginPath(); ctx.moveTo(-11, -57); ctx.quadraticCurveTo(-14, -74, 0, -73); ctx.quadraticCurveTo(15, -73, 14, -57); ctx.lineTo(15, -34); ctx.quadraticCurveTo(8, -39, 8, -48); ctx.lineTo(7, -62); ctx.quadraticCurveTo(0, -66, -8, -59); ctx.lineTo(-10, -40); ctx.quadraticCurveTo(-17, -48, -11, -57); ctx.closePath(); ctx.fill();
      } else if (hairStyle === 'curly') {
        [[-9,-64,7],[-2,-70,8],[7,-68,8],[13,-61,6],[-13,-58,5],[2,-61,7]].forEach(([hx,hy,r]) => { ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fill(); });
      } else {
        ctx.beginPath(); ctx.moveTo(-10, -57); ctx.quadraticCurveTo(-12, -72, 0, -72); ctx.quadraticCurveTo(14, -73, 14, -59); ctx.lineTo(8, -63); ctx.quadraticCurveTo(0, -66, -8, -59); ctx.closePath(); ctx.fill();
      }
    }
    ctx.fillStyle = '#3a302c'; ctx.beginPath(); ctx.arc(7, -57, 1.4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(105,62,47,.65)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(10, -52); ctx.lineTo(14, -50); ctx.stroke();
    if (character.hat && character.hat !== 'none') {
      const hatColors = { cap: '#bf493f', beanie: '#375a87', helmet: '#e5b841' };
      ctx.fillStyle = hatColors[character.hat] || '#375a87';
      if (character.hat === 'cap') { ctx.beginPath(); ctx.arc(1, -65, 12, Math.PI, Math.PI * 2); ctx.lineTo(17, -63); ctx.quadraticCurveTo(10, -58, 2, -60); ctx.closePath(); ctx.fill(); }
      else { ctx.beginPath(); ctx.arc(1, -64, 13, Math.PI, Math.PI * 2); ctx.lineTo(14, -57); ctx.lineTo(-11, -57); ctx.closePath(); ctx.fill(); if (character.hat === 'helmet') { ctx.strokeStyle = '#f7e5a5'; ctx.lineWidth = 2; ctx.stroke(); } }
    }
    ctx.restore();
  }
  function drawCar(x, y, angle, car, ghost = false, carId = profile.selected) {
    const upgrades = carId === null ? DEFAULT_UPGRADES : currentUpgrades(carId);
    const tireLevel = upgrades.tires || 0;
    const suspensionLevel = upgrades.suspension || 0;
    const engineLevel = upgrades.speed || 0;
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(1.42, 1.42);
    if (ghost) ctx.globalAlpha = .32;
    const color = car.color;
    ctx.fillStyle = 'rgba(8,19,25,.32)'; ctx.beginPath(); ctx.ellipse(0, 39, 84, 13, 0, 0, Math.PI * 2); ctx.fill();
    // Wheels and visible springs sit below the roofless body.
    drawWheel(-49, 30, tireLevel); drawWheel(49, 30, tireLevel);
    drawSpring(-49, 14, suspensionLevel); drawSpring(49, 14, suspensionLevel);
    const body = ctx.createLinearGradient(0, -46, 0, 28);
    body.addColorStop(0, shadeColor(color, 46)); body.addColorStop(.18, color); body.addColorStop(.58, shadeColor(color, -9)); body.addColorStop(1, shadeColor(color, -45));
    ctx.fillStyle = body; ctx.strokeStyle = '#172832'; ctx.lineWidth = 3.2; ctx.beginPath();
    if (car.shape === 'jeep') {
      ctx.moveTo(-82, 15); ctx.quadraticCurveTo(-84, -1, -67, -15); ctx.lineTo(-40, -20); ctx.lineTo(-25, -39); ctx.quadraticCurveTo(-19, -46, -7, -45); ctx.lineTo(17, -43); ctx.lineTo(34, -20); ctx.lineTo(62, -17); ctx.quadraticCurveTo(81, -12, 84, 4); ctx.lineTo(79, 19); ctx.lineTo(-67, 25); ctx.closePath();
    } else if (car.shape === 'sedan') {
      ctx.moveTo(-82, 14); ctx.quadraticCurveTo(-83, -1, -62, -13); ctx.lineTo(-35, -19); ctx.lineTo(-17, -40); ctx.quadraticCurveTo(-9, -46, 7, -43); ctx.lineTo(28, -22); ctx.lineTo(63, -16); ctx.quadraticCurveTo(83, -10, 85, 7); ctx.lineTo(77, 20); ctx.lineTo(-70, 24); ctx.closePath();
    } else if (car.shape === 'coupe') {
      ctx.moveTo(-84, 14); ctx.quadraticCurveTo(-81, -2, -58, -14); ctx.lineTo(-30, -20); ctx.lineTo(-9, -43); ctx.quadraticCurveTo(3, -49, 21, -39); ctx.lineTo(42, -19); ctx.lineTo(67, -14); ctx.quadraticCurveTo(87, -7, 86, 8); ctx.lineTo(76, 21); ctx.lineTo(-70, 24); ctx.closePath();
    } else {
      ctx.moveTo(-85, 13); ctx.quadraticCurveTo(-81, -4, -56, -14); ctx.lineTo(-28, -19); ctx.lineTo(-7, -37); ctx.quadraticCurveTo(11, -46, 31, -34); ctx.lineTo(52, -18); ctx.lineTo(70, -13); ctx.quadraticCurveTo(88, -7, 87, 8); ctx.lineTo(75, 21); ctx.lineTo(-70, 24); ctx.closePath();
    }
    ctx.fill(); ctx.stroke();
    // Open cockpit, seat, visible driver and a low windscreen (no roof or side windows).
    ctx.fillStyle = '#172630'; ctx.beginPath(); ctx.roundRect(-22, -25, 42, 24, 7); ctx.fill();
    ctx.fillStyle = '#30495a'; ctx.beginPath(); ctx.roundRect(-17, -27, 24, 13, 5); ctx.fill();
    drawTank(upgrades);
    drawDriver();
    ctx.strokeStyle = '#233b4a'; ctx.lineWidth = 5; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(12, -20); ctx.lineTo(22, -46); ctx.lineTo(28, -46); ctx.lineTo(34, -17); ctx.stroke();
    ctx.strokeStyle = 'rgba(222,246,255,.85)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(20, -42); ctx.lineTo(28, -20); ctx.stroke();
    drawEngine(upgrades);
    ctx.fillStyle = '#182731'; ctx.beginPath(); ctx.roundRect(58, -5, 20, 16, 4); ctx.fill();
    ctx.strokeStyle = '#b7c8ce'; ctx.lineWidth = 1.7; ctx.beginPath(); ctx.moveTo(62, -2); ctx.lineTo(62, 8); ctx.moveTo(67, -2); ctx.lineTo(67, 8); ctx.moveTo(72, -2); ctx.lineTo(72, 8); ctx.stroke();
    // Arches, door seam, sill and headlights define a recognisable car silhouette.
    ctx.strokeStyle = shadeColor(color, -48); ctx.lineWidth = 5.5; ctx.beginPath(); ctx.arc(-49, 16, 25, Math.PI * 1.08, Math.PI * 1.92); ctx.arc(49, 16, 25, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.fillStyle = '#182630'; ctx.beginPath(); ctx.roundRect(-70, 18, 140, 7, 3); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.43)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-54, -12); ctx.quadraticCurveTo(7, -24, 54, -12); ctx.stroke();
    ctx.strokeStyle = 'rgba(14,32,43,.62)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-8, -14); ctx.lineTo(-4, 16); ctx.moveTo(34, -15); ctx.lineTo(39, 12); ctx.stroke();
    ctx.fillStyle = '#111c24'; ctx.beginPath(); ctx.roundRect(68, 0, 15, 12, 3); ctx.fill();
    ctx.strokeStyle = '#aabac2'; ctx.lineWidth = 1.3; for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.moveTo(71 + i * 4, 2); ctx.lineTo(71 + i * 4, 9); ctx.stroke(); }
    ctx.fillStyle = '#fff6d8'; ctx.shadowColor = '#fff2b0'; ctx.shadowBlur = 9; ctx.beginPath(); ctx.roundRect(76, -9, 8, 7, 2); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = '#df554c'; ctx.beginPath(); ctx.roundRect(-82, -7, 8, 7, 2); ctx.fill();
    ctx.strokeStyle = '#d6e0e2'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-68, 22); ctx.lineTo(68, 22); ctx.stroke();
    if (engineLevel >= 10) {
      const exhaustColor = engineLevel >= 35 ? '#e4d7ff' : '#c4d2d8';
      ctx.strokeStyle = '#293943'; ctx.lineWidth = 5; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-79, 9); ctx.lineTo(-91, 9); ctx.moveTo(-77, 16); ctx.lineTo(-90, 16); ctx.stroke();
      ctx.strokeStyle = exhaustColor; ctx.lineWidth = 2.3;
      ctx.beginPath(); ctx.moveTo(-88, 8); ctx.lineTo(-92, 8); ctx.moveTo(-87, 15); ctx.lineTo(-91, 15); ctx.stroke();
    }
    if (engineLevel >= 25) { ctx.strokeStyle = 'rgba(255,223,135,.86)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(33, -14); ctx.lineTo(57, -14); ctx.stroke(); }
    // The suspension coils are redrawn in the foreground so the upgrade remains visible.
    drawSpring(-49, 14, suspensionLevel); drawSpring(49, 14, suspensionLevel);
    ctx.restore();
  }
  function drawCarPreview(preview, car, carId) {
    if (!preview) return;
    const previousCtx = ctx, previewCtx = preview.getContext('2d');
    if (!previewCtx) return;
    ctx = previewCtx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, preview.width, preview.height);
    const backdrop = ctx.createLinearGradient(0, 0, 0, preview.height);
    backdrop.addColorStop(0, '#193d54'); backdrop.addColorStop(1, '#0c2030');
    ctx.fillStyle = backdrop; ctx.fillRect(0, 0, preview.width, preview.height);
    ctx.save(); const scale = Math.min(preview.width / 280, preview.height / 110) * .60;
    ctx.translate(preview.width / 2, preview.height * .52); ctx.scale(scale, scale);
    drawCar(0, 0, 0, car, false, carId); ctx.restore(); ctx = previousCtx;
  }
  function shadeColor(hex, amount) {
    const value = String(hex || '#3478a8').replace('#', '');
    const n = parseInt(value.length === 3 ? value.split('').map(ch => ch + ch).join('') : value, 16) || 0x3478a8;
    const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amount));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amount));
    const b = Math.max(0, Math.min(255, (n & 255) + amount));
    return `rgb(${r},${g},${b})`;
  }

  let environmentImage = null;
  let environmentLoadStarted = false;
  function loadEnvironmentImage() {
    if (environmentLoadStarted || typeof global.Image !== 'function') return;
    environmentLoadStarted = true;
    environmentImage = new global.Image();
    environmentImage.decoding = 'async';
    environmentImage.src = './hill-rider-environment.webp';
    environmentImage.onload = () => { if (active) render(); };
  }
  function drawBackground(w, h) {
    loadEnvironmentImage();
    if (environmentImage?.complete && environmentImage.naturalWidth > 0) {
      // Cover the game canvas without stretching the landscape. The photograph is
      // shared by Open End and online races; the track and all obstacles remain live.
      const scale = Math.max(w / environmentImage.naturalWidth, h / environmentImage.naturalHeight) * 1.04;
      const imageWidth = environmentImage.naturalWidth * scale;
      const imageHeight = environmentImage.naturalHeight * scale;
      const drift = Math.sin(gameTime * .045) * 12;
      const dx = (w - imageWidth) / 2 + drift;
      const dy = (h - imageHeight) / 2;
      ctx.save(); ctx.filter = 'saturate(1.12) contrast(1.05) brightness(1.025)';
      ctx.drawImage(environmentImage, dx, dy, imageWidth, imageHeight); ctx.restore();
    } else {
      const fallback = ctx.createLinearGradient(0, 0, 0, h);
      fallback.addColorStop(0, '#9ccbe0'); fallback.addColorStop(.52, '#d6d5aa'); fallback.addColorStop(1, '#6d9360');
      ctx.fillStyle = fallback; ctx.fillRect(0, 0, w, h);
    }
    // Cinematic atmospheric layers integrate the moving foreground with the image.
    const upperShade = ctx.createLinearGradient(0, 0, 0, 240);
    upperShade.addColorStop(0, 'rgba(8,24,43,.22)'); upperShade.addColorStop(1, 'rgba(8,24,43,0)');
    ctx.fillStyle = upperShade; ctx.fillRect(0, 0, w, 240);
    const valleyHaze = ctx.createLinearGradient(0, 300, 0, h);
    valleyHaze.addColorStop(0, 'rgba(220,237,221,0)');
    valleyHaze.addColorStop(.52, 'rgba(226,237,218,.08)');
    valleyHaze.addColorStop(1, 'rgba(30,57,38,.22)');
    ctx.fillStyle = valleyHaze; ctx.fillRect(0, 300, w, h - 300);
  }
  function drawAmbient(w, h) {
    const t = gameTime;
    // Occasional small birds crossing the sky.
    const birdCycle = (t * 18) % (w + 130) - 70;
    const birdY = 126 + Math.sin(t * 1.9) * 12;
    ctx.save(); ctx.translate(birdCycle, birdY); ctx.strokeStyle = '#344b60'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-9, 2); ctx.quadraticCurveTo(-3, -7 - Math.sin(t * 7) * 4, 0, 1); ctx.quadraticCurveTo(4, -7 + Math.sin(t * 7) * 4, 10, 2); ctx.stroke(); ctx.restore();
    // A plane passes through every ~28 seconds; it is decoration only.
    const planeCycle = (t % 28) / 28;
    if (planeCycle < .55) {
      const x = planeCycle / .55 * (w + 220) - 110, y = 88 + Math.sin(t * .22) * 15;
      ctx.save(); ctx.translate(x, y); ctx.scale(1.05, 1.05); ctx.fillStyle = '#f7fbff'; ctx.strokeStyle = '#5c7590'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-25, 0); ctx.lineTo(24, 0); ctx.lineTo(31, 4); ctx.lineTo(20, 7); ctx.lineTo(-20, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-2, 0); ctx.lineTo(-14, -12); ctx.lineTo(4, -5); ctx.lineTo(17, 0); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
    }
  }
  function drawGhost(w, dt = .016) {
    if (!opponent || !room || room.status !== 'playing') return;
    const authoritativeMeters = Math.max(0, Number(opponent.distance) || 0);
    const elapsed = Math.min(.32, Math.max(0, (performance.now() - opponentReceivedAt) / 1000));
    const projectedMeters = authoritativeMeters + Math.max(0, Math.min(28, Number(opponent.speed) || 0)) * DISTANCE_SCALE * elapsed;
    if (opponentVisualMeters === null) opponentVisualMeters = projectedMeters;
    else opponentVisualMeters += (projectedMeters - opponentVisualMeters) * (1 - Math.exp(-dt * 11));
    const targetAngle = Number(opponent.angle) || 0;
    if (opponentVisualAngle === null) opponentVisualAngle = targetAngle;
    const angleDelta = Math.atan2(Math.sin(targetAngle - opponentVisualAngle), Math.cos(targetAngle - opponentVisualAngle));
    opponentVisualAngle += angleDelta * (1 - Math.exp(-dt * 12));
    const otherMeters = opponentVisualMeters;
    const delta = otherMeters - run.meters;
    const ghostX = VIEW_CAR_X + delta * PX_PER_METER;
    const car = CARS[opponent.car] || CARS.jeep;
    if (ghostX > 35 && ghostX < w - 35) {
      const y = terrainY(otherMeters, run.seed) - 86 + 24;
      drawCar(ghostX, y, opponentVisualAngle, car, true, null);
      ctx.save(); ctx.globalAlpha = .68; ctx.fillStyle = '#20384f'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText('GEGNER', ghostX, y - 47); ctx.restore();
    } else {
      const edgeX = ghostX < 35 ? 38 : w - 38;
      const dir = ghostX < 35 ? -1 : 1;
      ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.beginPath(); ctx.arc(edgeX, 92, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d54b3c'; ctx.beginPath(); ctx.moveTo(edgeX + dir * 12, 92); ctx.lineTo(edgeX - dir * 8, 82); ctx.lineTo(edgeX - dir * 8, 102); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#20384f'; ctx.font = 'bold 10px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`${Math.abs(Math.round(delta))} m`, edgeX, 125); ctx.restore();
    }
  }
  function render(dt = .016) {
    if (!ctx || !canvas) return;
    const w = 1440, h = 720;
    ctx.clearRect(0, 0, w, h);
    drawBackground(w, h); drawAmbient(w, h); drawTrack(w, h);
    const ground = (trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed) + trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed)) / 2;
    drawGhost(w, dt);
    let carX = VIEW_CAR_X, carY = run.bodyY ?? ground - 86, carAngle = run.angle;
    if (run.loop) {
      const phase = Math.max(0, Math.min(1, run.loop.progress || 0));
      const theta = Math.PI / 2 - Math.PI * 2 * phase;
      carX = VIEW_CAR_X + LOOP_BODY_RADIUS * Math.cos(theta);
      carY = run.loop.targetY - 86 - LOOP_BODY_RADIUS + LOOP_BODY_RADIUS * Math.sin(theta);
      carAngle = theta - Math.PI / 2;
    }
    const hiddenBehindLoop = Boolean(run.loop && run.loop.progress > .75 && run.loop.progress < .985);
    ctx.save(); if (hiddenBehindLoop) ctx.globalAlpha = .18;
    drawCar(carX, carY, carAngle, selectedCar(), false);
    ctx.restore();
    drawLoopForeground();
    if (run.stuntFlash > 0) {
      const alpha = Math.min(1, run.stuntFlash * 1.8);
      ctx.save(); ctx.globalAlpha = alpha;
      ctx.fillStyle = 'rgba(10,31,45,.78)'; ctx.beginPath(); ctx.roundRect(965, 175, 270, 88, 18); ctx.fill();
      ctx.fillStyle = '#ffe27b'; ctx.font = '1000 42px system-ui'; ctx.textAlign = 'center'; ctx.fillText('★', 1100, 232); ctx.restore();
    }
    if (!running && !room && !paused) {
      ctx.fillStyle = 'rgba(10,31,45,.24)'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.beginPath(); ctx.roundRect(485, 285, 470, 120, 26); ctx.fill();
      ctx.fillStyle = '#173a50'; ctx.font = '1000 33px system-ui'; ctx.textAlign = 'center'; ctx.fillText(run.crash ? 'FAHRT BEENDET' : 'BEREIT FÜR DIE NÄCHSTE FAHRT', 720, 337);
      ctx.font = '600 19px system-ui'; ctx.fillText('START', 720, 374);
    } else if (room && room.status === 'waiting') {
      ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.roundRect(490, 300, 460, 92, 24); ctx.fill(); ctx.fillStyle = '#1c3953'; ctx.font = '1000 26px system-ui'; ctx.textAlign = 'center'; ctx.fillText('WARTE AUF DEN ZWEITEN FAHRER …', 720, 343); ctx.font = '16px system-ui'; ctx.fillText('Warten …', 720, 374);
    }
  }
  function updateUi() {
    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    set('carMetersHud', Math.floor(run.meters).toLocaleString('de-DE') + ' m');
    set('carSpeedHud', speedToKmh(run.speed) + ' km/h');
    set('carCoinsHud', profile.coins.toLocaleString('de-DE'));
    set('carDiamondsHud', '◇ ' + profile.diamonds.toLocaleString('de-DE'));
    set('carShopCoins', profile.coins.toLocaleString('de-DE'));
    set('carShopDiamonds', profile.diamonds.toLocaleString('de-DE'));
    set('carMenuCoins', profile.coins.toLocaleString('de-DE'));
    set('carMenuDiamonds', profile.diamonds.toLocaleString('de-DE'));
    set('carSelectedName', selectedCar().name);
    set('carTotalMeters', Math.floor(profile.totalMeters).toLocaleString('de-DE') + ' m');
    set('carRaceOpponent', opponent ? `${Math.floor(Number(opponent.distance) || 0)} m` : (room?.status === 'waiting' ? 'Wartet' : '–'));
    set('carFuelHudValue', Math.round(run.fuel / maxFuel() * 100) + ' %');
    set('carSoundVolumeValue', Math.round((global.SchreibbotArcadeAudio?.getVolume?.() ?? .62) * 100) + ' %');
    const fuel = $('carFuelFill');
    if (fuel) {
      const percent = Math.max(0, Math.min(100, run.fuel / maxFuel() * 100));
      fuel.style.width = '100%';
      fuel.style.setProperty('height', `${percent}%`, 'important');
      fuel.style.background = percent <= 20 ? 'linear-gradient(0deg,#c83232,#ff796b)' : percent <= 45 ? 'linear-gradient(0deg,#d58b23,#ffd064)' : 'linear-gradient(0deg,#159a66,#bbd84c)';
      fuel.parentElement?.setAttribute('aria-valuenow', String(Math.round(percent)));
      fuel.parentElement?.setAttribute('aria-valuetext', `${Math.round(percent)} Prozent Tankfüllung`);
      fuel.parentElement?.classList.toggle('lowFuel', percent <= 20);
    }
    const pauseButton = $('carPauseButton'); if (pauseButton) { pauseButton.disabled = !running; pauseButton.title = 'Pause'; }
    const pedals = $('carTouchControls'); if (pedals) { if (paused) pedals.setAttribute('hidden', ''); else pedals.removeAttribute('hidden'); }
    const startButton = $('carStartButton'); if (startButton) startButton.disabled = running || paused || Boolean(room && (room.status === 'playing' || room.status === 'waiting'));
    const newRunButton = $('carNewRunButton'); if (newRunButton) newRunButton.disabled = Boolean(room);
    const actions = $('carStageActions'); if (actions) actions.hidden = running || paused || Boolean(room);
    const resume = $('carResumeButton'); if (resume) resume.disabled = !paused;
    const pauseNewRun = $('carPausedNewRunButton'); if (pauseNewRun) pauseNewRun.disabled = Boolean(room);

    const garage = $('carGarage');
    if (garage) {
      const garageKey = JSON.stringify([profile.selected, profile.unlocked, profile.carUpgrades, profile.character]);
      if (garage.dataset.renderKey !== garageKey) {
        garage.dataset.renderKey = garageKey;
        garage.replaceChildren();
        Object.entries(CARS).forEach(([id, car]) => {
          const unlocked = profile.unlocked.includes(id);
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'carGarageItem' + (profile.selected === id ? ' selected' : '') + (!unlocked ? ' locked' : '');
          button.setAttribute('aria-label', unlocked ? `${car.name} auswählen` : `${car.name}, gesperrt`);
          const art = document.createElement('canvas'); art.className = 'carGaragePreview'; art.width = 300; art.height = 112; art.setAttribute('aria-hidden', 'true');
          const title = document.createElement('strong'); title.textContent = unlocked ? car.name : `🔒 ${car.name}`;
          const meta = document.createElement('small'); meta.textContent = profile.selected === id ? 'Ausgewählt' : (unlocked ? 'Auswählen' : 'In Kiste finden');
          button.append(art, title, meta);
          button.disabled = !unlocked;
          button.addEventListener('click', () => chooseCar(id));
          garage.append(button);
          drawCarPreview(art, car, id);
        });
      }
    }

    const showcase = $('carGarageShowcase');
    if (showcase) {
      const showcaseKey = JSON.stringify([profile.selected, currentUpgrades(), profile.character]);
      if (showcase.dataset.renderKey !== showcaseKey) {
        showcase.dataset.renderKey = showcaseKey;
        drawCarPreview(showcase, selectedCar(), profile.selected);
      }
    }

    const upgradesContainer = $('carUpgrades');
    if (upgradesContainer) {
      const upgradeKey = JSON.stringify([profile.selected, currentUpgrades(), profile.coins]);
      if (upgradesContainer.dataset.renderKey !== upgradeKey) {
        upgradesContainer.dataset.renderKey = upgradeKey;
        upgradesContainer.replaceChildren();
        Object.entries(UPGRADE_INFO).forEach(([type, info]) => {
          const level = currentUpgrades()[type] || 0;
          const price = upgradeCost(type);
          const button = document.createElement('button');
          button.type = 'button';
          button.className = `carUpgrade carUpgrade-${type}`;
          button.disabled = level >= MAX_UPGRADE_LEVEL || profile.coins < price;
          button.setAttribute('aria-label', `${info.title}, Stufe ${level} von ${MAX_UPGRADE_LEVEL}, ${price} Coins`);
          const icon = document.createElement('span'); icon.className = 'carUpgradeIcon'; icon.textContent = info.icon; icon.setAttribute('aria-hidden', 'true');
          const name = document.createElement('strong'); name.textContent = info.title;
          const meter = document.createElement('span'); meter.className = 'carUpgradeMeter';
          const fill = document.createElement('span'); fill.style.width = `${level / MAX_UPGRADE_LEVEL * 100}%`; meter.append(fill);
          const details = document.createElement('small'); details.textContent = level >= MAX_UPGRADE_LEVEL ? 'MAX' : `🪙 ${price.toLocaleString('de-DE')}`;
          button.append(icon, name, meter, details);
          button.addEventListener('click', () => buyUpgrade(type));
          upgradesContainer.append(button);
        });
      }
    }

    const character = { ...CHARACTER_DEFAULTS, ...(profile.character || {}) };
    const characterControls = {
      carCharacterHead: 'head', carCharacterSkin: 'skin', carCharacterHair: 'hair', carCharacterHairStyle: 'hairStyle',
      carCharacterHat: 'hat', carCharacterJacket: 'jacket', carCharacterPants: 'pants',
      carCharacterShoes: 'shoes'
    };
    Object.entries(characterControls).forEach(([id, key]) => { const el = $(id); if (el && el.value !== character[key]) el.value = character[key]; });
    const visible = $('carCharacterVisible'); if (visible) visible.checked = character.visible !== false;

    const crateButton = $('carOpenCrate');
    if (crateButton) {
      crateButton.disabled = profile.diamonds < 1 || Boolean($('carLootOverlay') && !$('carLootOverlay').hidden);
      crateButton.innerHTML = `<span>🎁</span> Kiste öffnen · 1 Diamant <small>(${profile.diamonds} verfügbar)</small>`;
    }
  }
  function frame(timestamp) {
    if (!active) { raf = 0; return; }
    const dt = lastFrame ? Math.min(.033, Math.max(.001, (timestamp - lastFrame) / 1000)) : .016;
    lastFrame = timestamp; gameTime += dt;
    if (running) stepPhysics(dt);
    global.SchreibbotArcadeAudio?.setEngine(running, run.speed, gas, brake);
    render(dt);
    if (timestamp - lastUi > 120) { updateUi(); lastUi = timestamp; }
    if (running && timestamp - lastProfileSave > 1000) { saveProfile(); lastProfileSave = timestamp; }
    raf = requestAnimationFrame(frame);
  }
  function setActive(value) {
    active = Boolean(value);
    if (active && !raf) { lastFrame = 0; raf = requestAnimationFrame(frame); }
    if (!active && raf) { cancelAnimationFrame(raf); raf = 0; lastFrame = 0; global.SchreibbotArcadeAudio?.stopEngine(); }
    if (active) { if (room) startRoomSync(); render(); updateUi(); }
  }
  function bindPedal(id, setter) {
    const button = $(id); if (!button) return;
    const down = event => { event.preventDefault(); global.SchreibbotArcadeAudio?.unlock?.(); setter(true); if (id === 'carBrake') sound('brake'); button.classList.add('isPressed'); try { button.setPointerCapture(event.pointerId); } catch {} };
    const up = event => { event.preventDefault(); setter(false); button.classList.remove('isPressed'); };
    button.addEventListener('pointerdown', down); button.addEventListener('pointerup', up); button.addEventListener('pointercancel', up); button.addEventListener('lostpointercapture', up);
    button.addEventListener('contextmenu', event => event.preventDefault());
  }
  function bindHold(id, setter) {
    const button = $(id); if (!button) return;
    const down = event => { event.preventDefault(); setter(true); button.classList.add('isPressed'); try { button.setPointerCapture(event.pointerId); } catch {} };
    const up = event => { event.preventDefault(); setter(false); button.classList.remove('isPressed'); };
    button.addEventListener('pointerdown', down); button.addEventListener('pointerup', up);
    button.addEventListener('pointercancel', up); button.addEventListener('lostpointercapture', up);
    button.addEventListener('contextmenu', event => event.preventDefault());
  }
  function setCarScreen(screen) {
    const valid = ['menu', 'play', 'race', 'garage', 'shop'];
    if (!valid.includes(screen)) screen = 'menu';
    if (room && !['play', 'race'].includes(screen)) {
      tell('Renne zuerst verlassen.', 'error');
      return;
    }
    if (running && !['play', 'race'].includes(screen)) pauseRun();
    const menu = $('carMainMenu'), nav = $('carGameNav');
    const stage = $('carGameStage'), status = $('carGameStatus'), workshop = $('carWorkshopSection'), raceSection = $('carRaceSection');
    if (menu) menu.hidden = screen !== 'menu';
    if (nav) nav.hidden = screen === 'menu';
    const header = $('carArcadeHeader'); if (header) header.hidden = true;
    if (stage) stage.hidden = !['play', 'race'].includes(screen);
    if (status) { status.hidden = !['play', 'race'].includes(screen); if (!['play', 'race'].includes(screen)) status.textContent = ''; }
    if (raceSection) raceSection.hidden = screen !== 'race';
    if (workshop) workshop.hidden = !['garage', 'shop'].includes(screen);
    const shopGrid = workshop?.querySelector('.carShopGrid'); if (shopGrid) shopGrid.hidden = screen !== 'shop';
    const garageOnly = [workshop?.querySelector('.carSelectedLine'), $('carGarageShowcase')?.parentElement, $('carGarage'), workshop?.querySelector('.carUpgradeHeading'), $('carUpgrades'), $('carCharacterSection')];
    garageOnly.forEach(el => { if (el) el.hidden = screen !== 'garage'; });
    const wallet = workshop?.querySelector('.carWallet'); if (wallet) wallet.hidden = false;
    const workshopTitle = $('carWorkshopTitle'); if (workshopTitle) workshopTitle.textContent = screen === 'shop' ? '🎁 Shop' : '🚙 Garage';
    const currentScreen = $('carCurrentScreen'); if (currentScreen) currentScreen.textContent = ({ play: 'OPEN END', race: 'RENNEN', garage: 'GARAGE', shop: 'SHOP' })[screen] || 'HILL RIDER';
    const menuCoins = $('carMenuCoins'); if (menuCoins) menuCoins.textContent = profile.coins.toLocaleString('de-DE');
    const menuDiamonds = $('carMenuDiamonds'); if (menuDiamonds) menuDiamonds.textContent = profile.diamonds.toLocaleString('de-DE');
    if (screen === 'play') tell('');
    if (screen === 'race') tell('');
    updateUi();
  }
  function bindUi() {
    document.querySelectorAll('[data-car-screen]').forEach(button => button.addEventListener('click', () => setCarScreen(button.dataset.carScreen)));
    bindPedal('carGas', value => { gas = value; if (value && !running && !room) startRun(); });
    bindPedal('carBrake', value => { brake = value; if (value && !running && !room) startRun(); });
    bindHold('carLeanBack', value => { leanBack = value; });
    bindHold('carLeanForward', value => { leanForward = value; });
    $('carStartButton')?.addEventListener('click', () => { if (!room) startRun(); });
    $('carPauseButton')?.addEventListener('click', pauseRun);
    $('carResumeButton')?.addEventListener('click', resumeRun);
    const startNewRun = () => { if (room) { tell('In einem Rennen kann der Lauf nicht einseitig neu gestartet werden.', 'error'); return; } startRun(); };
    $('carNewRunButton')?.addEventListener('click', startNewRun);
    $('carPausedNewRunButton')?.addEventListener('click', startNewRun);
    $('carOpenCrate')?.addEventListener('click', openCrate);
    $('carLootClose')?.addEventListener('click', closeCrateModal);
    $('carLootOverlay')?.addEventListener('click', event => { if (event.target === $('carLootOverlay') && $('carLootOverlay').classList.contains('revealed')) closeCrateModal(); });
    document.addEventListener('keydown', event => { if (event.key === 'Escape' && $('carLootOverlay') && !$('carLootOverlay').hidden && $('carLootOverlay').classList.contains('revealed')) closeCrateModal(); });
    $('carRaceCreate')?.addEventListener('click', () => createRoom(false));
    $('carRaceCreatePublic')?.addEventListener('click', () => createRoom(true));
    $('carRaceRefresh')?.addEventListener('click', refreshPublicRooms);
    $('carRaceJoin')?.addEventListener('click', () => joinRoom($('carRaceCode')?.value));
    $('carRaceCode')?.addEventListener('input', () => { $('carRaceCode').value = $('carRaceCode').value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); });
    $('carRaceCopy')?.addEventListener('click', copyRoomCode);
    $('carRaceLeave')?.addEventListener('click', leaveRoom);
    $('carRaceShare')?.addEventListener('click', shareRoom);
    document.addEventListener('keydown', event => {
      const stage = $('carGameStage');
      if (!active || !stage || stage.hidden) return;
      if (event.key === 'ArrowRight') gas = true;
      if (event.key === 'ArrowLeft' && !brake) { brake = true; sound('brake'); }
      if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'a') leanBack = true;
      if (event.key === 'ArrowDown' || event.key.toLowerCase() === 'd') leanForward = true;
    });
    document.addEventListener('keyup', event => {
      if (event.key === 'ArrowRight') gas = false;
      if (event.key === 'ArrowLeft') brake = false;
      if (event.key === 'ArrowUp' || event.key.toLowerCase() === 'a') leanBack = false;
      if (event.key === 'ArrowDown' || event.key.toLowerCase() === 'd') leanForward = false;
    });
    const characterFields = { carCharacterHead: 'head', carCharacterSkin: 'skin', carCharacterHair: 'hair', carCharacterHairStyle: 'hairStyle', carCharacterHat: 'hat', carCharacterJacket: 'jacket', carCharacterPants: 'pants', carCharacterShoes: 'shoes' };
    Object.entries(characterFields).forEach(([id, key]) => $(id)?.addEventListener('change', event => {
      profile.character = { ...CHARACTER_DEFAULTS, ...(profile.character || {}), [key]: event.target.value };
      saveProfile();
    }));
    $('carCharacterVisible')?.addEventListener('change', event => {
      profile.character = { ...CHARACTER_DEFAULTS, ...(profile.character || {}), visible: event.target.checked };
      saveProfile();
    });
    window.addEventListener('blur', () => { gas = false; brake = false; leanBack = false; leanForward = false; $('carGas')?.classList.remove('isPressed'); $('carBrake')?.classList.remove('isPressed'); $('carLeanBack')?.classList.remove('isPressed'); $('carLeanForward')?.classList.remove('isPressed'); saveProfile(); });
    window.addEventListener('pagehide', () => { saveProfile(); });
    setCarScreen('menu'); updateUi(); render();
  }
  async function rpc(name, body) {
    if (!cfg?.api) throw new Error('Die Supabase-Spielverbindung ist nicht verfügbar.');
    return rowOf(await cfg.api(`rpc/${name}`, { method: 'POST', body, prefer: 'return=representation' }));
  }
  function roomStateStart(seed) { return { seed, track_meters: 1000, start_at: null, players: {}, winner_id: null }; }
  async function createRoom(isPublic) {
    if (room) { tell('Du bist bereits in einem Autorennen-Raum. Verlasse ihn zuerst.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      const state = roomStateStart(Math.floor(Math.random() * 999999) + 1);
      const created = await rpc('arcade_create_game_room', { p_game: 'car', p_code: cfg.randomCode(), p_name: cleanName($('carRaceName')?.value), p_is_public: Boolean(isPublic), p_state: state });
      room = created; opponent = null; opponentId = null; opponentVisualMeters = null; opponentVisualAngle = null; opponentReceivedAt = 0; raceFinished = false; raceStarted = false; gas = false; brake = false;
      $('carRaceRoom')?.removeAttribute('hidden');
      $('carRaceRoomCode').textContent = room.code;
      tell(isPublic ? 'Öffentliche Rennlobby erstellt. Warte auf einen Mitfahrer.' : 'Private Rennlobby erstellt. Teile den Code mit deinem Mitfahrer.', 'success');
      startRoomSync(); updateUi();
    } catch (error) { tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function joinRoom(value) {
    if (room) { tell('Du bist bereits in einem Autorennen-Raum. Verlasse ihn zuerst.', 'error'); return; }
    const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 6) { tell('Bitte gib einen sechsstelligen Raumcode ein.', 'error'); return; }
    try {
      const session = await cfg.getSession(); userId = session?.user?.id;
      if (!userId) throw new Error('Deine Online-Anmeldung konnte nicht geladen werden.');
      room = await rpc('arcade_join_game_room', { p_game: 'car', p_code: code, p_name: cleanName($('carRaceName')?.value) });
      opponent = null; opponentId = null; opponentVisualMeters = null; opponentVisualAngle = null; opponentReceivedAt = 0; raceFinished = false; raceStarted = false;
      $('carRaceRoom')?.removeAttribute('hidden'); $('carRaceRoomCode').textContent = room.code;
      if (room.status === 'playing') startRun(room.state?.seed);
      tell(room.status === 'playing' ? 'Du bist im Rennen! Dein Gegner erscheint als durchsichtiger Wagen.' : 'Du bist beigetreten. Warte auf den zweiten Fahrer.', 'success');
      startRoomSync(); updateUi();
    } catch (error) { room = null; tell(cfg?.friendlyError ? cfg.friendlyError(error) : error.message, 'error'); }
  }
  async function refreshPublicRooms() {
    const box = $('carRacePublicRooms'); if (!box) return;
    box.replaceChildren(); const loading = document.createElement('div'); loading.className = 'publicLobbyEmpty'; loading.textContent = 'Suche offene Autorennen …'; box.append(loading);
    try {
      const listResult = await cfg.api('rpc/arcade_list_public_game_rooms', { method: 'POST', body: { p_game: 'car' }, prefer: 'return=representation' });
      const rows = Array.isArray(listResult) ? listResult : listResult ? [listResult] : [];
      box.replaceChildren();
      if (!Array.isArray(rows) || !rows.length) { const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = 'Gerade gibt es keine öffentliche Rennlobby. Erstelle selbst eine.'; box.append(empty); return; }
      rows.forEach(row => {
        const card = document.createElement('div'); card.className = 'publicLobbyCard';
        const info = document.createElement('div'); info.className = 'publicLobbyInfo';
        const title = document.createElement('strong'); title.textContent = `${row.host_name || 'Spieler'} · Autorennen`;
        const meta = document.createElement('small'); meta.textContent = `Raum ${row.code} · wartet auf 1 Mitfahrer`;
        info.append(title, meta); const button = document.createElement('button'); button.type = 'button'; button.className = 'primary'; button.textContent = 'Beitreten'; button.addEventListener('click', () => joinRoom(row.code)); card.append(info, button); box.append(card);
      });
    } catch (error) { box.replaceChildren(); const empty = document.createElement('div'); empty.className = 'publicLobbyEmpty'; empty.textContent = cfg?.friendlyError ? cfg.friendlyError(error) : error.message; box.append(empty); }
  }
  function startRoomSync() {
    stopRoomSync();
    if (!room || !active) return;
    // 4 Hz authoritative snapshots; drawGhost interpolates them every animation frame.
    roomPoll = window.setInterval(pollRoom, 250);
    publishTimer = window.setInterval(publishPosition, 250);
    pollRoom();
  }
  function stopRoomSync() {
    if (roomPoll) clearInterval(roomPoll); if (publishTimer) clearInterval(publishTimer);
    roomPoll = 0; publishTimer = 0;
  }
  async function pollRoom() {
    if (!room || !active || roomPollBusy) return;
    roomPollBusy = true;
    try {
      const latest = await rpc('arcade_get_game_room', { p_game: 'car', p_code: room.code });
      if (!latest) return;
      room = latest;
      const state = room.state || {};
      const players = state.players || {};
      opponentId = room.host_id === userId ? room.guest_id : room.host_id;
      const nextOpponent = opponentId ? players[opponentId] || null : null;
      if (nextOpponent) {
        const nextMeters = Math.max(0, Number(nextOpponent.distance) || 0);
        if (opponentVisualMeters === null) opponentVisualMeters = nextMeters;
        opponentReceivedAt = performance.now();
      } else { opponentVisualMeters = null; opponentVisualAngle = null; }
      opponent = nextOpponent;
      if (room.status === 'playing' && !raceStarted && !raceFinished) startRun(state.seed);
      if (room.status === 'finished' && !raceFinished) {
        raceFinished = true; running = false;
        const won = state.winner_id === userId;
        if (won) profile.wins += 1;
        saveProfile();
        raceMessage = won ? 'Rennen gewonnen! Glückwunsch!' : 'Rennen beendet. Dein Gegner war zuerst im Ziel.';
        sound(won ? 'raceWin' : 'raceLose');
        global.SchreibbotArcadeAudio?.stopEngine();
        tell(raceMessage, won ? 'success' : '');
      }
      updateUi();
    } catch (error) { console.warn('Autorennen-Synchronisierung fehlgeschlagen:', error); }
    finally { roomPollBusy = false; }
  }
  async function publishPosition() {
    if (!room || room.status !== 'playing' || raceFinished || !userId || positionPublishBusy) return;
    positionPublishBusy = true;
    try {
      await rpc('arcade_publish_player_state', { p_code: room.code, p_player_state: { distance: run.meters, speed: run.speed, angle: run.angle, car: profile.selected, finished: run.meters >= 1000, sent_at: new Date().toISOString() } });
    } catch (error) { console.warn('Rennposition konnte nicht gesendet werden:', error); }
    finally { positionPublishBusy = false; }
  }
  async function finishRace() {
    if (!room || raceFinished || !userId) return;
    raceFinished = true; running = false; paused = false; gas = false; brake = false; leanBack = false; leanForward = false;
    sound('finish');
    global.SchreibbotArcadeAudio?.stopEngine();
    profile.wins += 1; saveProfile();
    try {
      await rpc('arcade_publish_player_state', { p_code: room.code, p_player_state: { distance: run.meters, speed: run.speed, angle: run.angle, car: profile.selected, finished: true, sent_at: new Date().toISOString() } });
      await rpc('arcade_finish_game_room', { p_code: room.code, p_state: { winner_id: userId, winner_distance: run.meters, finished_at: new Date().toISOString() } });
    } catch (error) { console.warn('Rennende konnte nicht synchronisiert werden:', error); tell('Ziel erreicht, aber die Bestätigung über Supabase ist fehlgeschlagen. Prüfe die Verbindung und lade die Lobby erneut.', 'error'); return; }
    tell('🏁 Ziel erreicht! Du hast das Rennen gewonnen.', 'success');
  }
  async function copyRoomCode() {
    if (!room?.code) return;
    try { await navigator.clipboard.writeText(room.code); tell('Renncode kopiert: ' + room.code, 'success'); }
    catch { $('carRaceCode').value = room.code; $('carRaceCode').focus(); $('carRaceCode').select(); tell('Der Raumcode ist markiert. Kopiere ihn über dein Gerät.'); }
  }
  async function shareRoom() {
    if (!room?.code) return;
    const url = new URL(location.href); url.search = ''; url.hash = ''; url.searchParams.set('rennen', room.code);
    try { if (navigator.share) await navigator.share({ title: 'Schreibbot Autorennen', text: `Komm in mein Rennen. Code: ${room.code}`, url: url.toString() }); else { await navigator.clipboard.writeText(`${room.code} ${url.toString()}`); tell('Einladungslink kopiert.', 'success'); } }
    catch (error) { if (error?.name !== 'AbortError') tell('Teile diesen Raumcode: ' + room.code); }
  }
  async function leaveRoom() {
    const old = room; stopRoomSync(); room = null; opponent = null; opponentId = null; opponentVisualMeters = null; opponentVisualAngle = null; opponentReceivedAt = 0; raceFinished = false; raceStarted = false; running = false; gas = false; brake = false;
    $('carRaceRoom')?.setAttribute('hidden', '');
    if (old?.code) { try { await rpc('arcade_leave_game_room', { p_code: old.code }); } catch (error) { console.warn('Rennlobby konnte nicht verlassen werden:', error); } }
    tell('Du hast die Rennlobby verlassen.'); updateUi(); render();
  }
  function init(options) {
    cfg = options || {};
    canvas = $('carCanvas'); if (canvas) { const dpr = Math.max(1, Math.min(2.5, global.devicePixelRatio || 1)); canvas.width = Math.round(1440 * dpr); canvas.height = Math.round(720 * dpr); ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; }
    bindUi();
    const params = new URLSearchParams(location.search); const code = params.get('rennen');
    if (code && $('carRaceCode')) $('carRaceCode').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }
  global.SchreibbotCarGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshPublicRooms };
})(window);
