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
  const MAX_UPGRADE_LEVEL = 75;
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
  const speedToKmh = value => Math.round((Number(value) || 0) * 3.6 * 0.405);
  const CARS = {
    jeep: { name: 'Jeep', rarity: 'Starter', color: '#3478a8', maxSpeed: 86, accel: 1.0, grip: 1.0, stability: 1.0, shape: 'jeep' },
    bmw: { name: 'BMW', rarity: 'Gewöhnlich', color: '#263d65', maxSpeed: 93, accel: 1.06, grip: 1.02, stability: 1.02, shape: 'sedan' },
    porsche: { name: 'Porsche', rarity: 'Selten', color: '#d8ad34', maxSpeed: 100, accel: 1.14, grip: 1.12, stability: .98, shape: 'coupe' },
    lambo: { name: 'Lamborghini', rarity: 'Episch', color: '#8bbf35', maxSpeed: 107, accel: 1.22, grip: .92, stability: .88, shape: 'super' },
    bugatti: { name: 'Bugatti', rarity: 'Legendär', color: '#3265d5', maxSpeed: 114, accel: 1.25, grip: 1.16, stability: 1.08, shape: 'hyper' },
    formula: { name: 'Formula X', rarity: 'Rennklasse', color: '#d83c36', maxSpeed: 138, accel: 1.38, grip: 1.28, stability: 1.04, shape: 'formula', price: 1450 },
    motorbike: { name: 'Motocross-Bike', rarity: 'Offroad', color: '#e18a28', maxSpeed: 124, accel: 1.34, grip: 1.05, stability: .94, shape: 'motorbike', price: 980 },
    rally: { name: 'Rally Cross', rarity: 'Rally', color: '#d6d7dc', maxSpeed: 119, accel: 1.29, grip: 1.22, stability: 1.14, shape: 'rally', price: 1280 },
    pickup: { name: 'Trail Pickup', rarity: 'Offroad', color: '#a65b38', maxSpeed: 103, accel: 1.17, grip: 1.13, stability: 1.26, shape: 'pickup', price: 1180 },
    buggy: { name: 'Dune Buggy', rarity: 'Offroad', color: '#d8a52f', maxSpeed: 127, accel: 1.36, grip: 1.19, stability: .98, shape: 'buggy', price: 1580 },
    desertTruck: { name: 'Desert Truck', rarity: 'Offroad Pro', color: '#c76a34', maxSpeed: 132, accel: 1.32, grip: 1.24, stability: 1.28, shape: 'monster', price: 1900 },
    grandTourer: { name: 'Grand Tourer', rarity: 'Sport', color: '#6f8fc9', maxSpeed: 145, accel: 1.39, grip: 1.31, stability: 1.10, shape: 'van', price: 2180 },
    trailQuad: { name: 'Trail Quad', rarity: 'Motorsport', color: '#58a477', maxSpeed: 121, accel: 1.44, grip: 1.34, stability: 1.04, shape: 'quad', price: 1760 }
  };
  const BOSSES = [
    { name: 'Rookie Ralf', car: 'bmw', pace: 19.5, coins: 80 },
    { name: 'Dust Devil', car: 'jeep', pace: 21.0, coins: 100 },
    { name: 'Canyon Fox', car: 'porsche', pace: 23.0, coins: 120 },
    { name: 'Iron Lynx', car: 'lambo', pace: 25.0, coins: 140 },
    { name: 'Turbo Hawk', car: 'bugatti', pace: 27.5, coins: 165 },
    { name: 'Mud Titan', car: 'jeep', pace: 30.0, coins: 190 },
    { name: 'Night Racer', car: 'formula', pace: 33.0, coins: 220 },
    { name: 'Storm Rider', car: 'motorbike', pace: 36.0, coins: 260 },
    { name: 'Apex Machine', car: 'formula', pace: 39.0, coins: 320 },
    { name: 'The Final Boss', car: 'formula', pace: 42.0, coins: 500 }
  ];
  const DEFAULT_UPGRADES = { speed: 0, tank: 0, tires: 0, suspension: 0 };
  const UPGRADE_INFO = {
    speed: { title: 'Motor', icon: '⚙️', base: 6 },
    tank: { title: 'Tank', icon: '⛽', base: 5 },
    tires: { title: 'Reifen', icon: '🛞', base: 5 },
    suspension: { title: 'Federung', icon: '〰️', base: 5 }
  };
  const CHARACTER_DEFAULTS = { visible: true, head: 'normal', skin: 'medium', hair: 'dark', hairStyle: 'short', hat: 'none', jacket: 'blue', pants: 'dark', shoes: 'white' };
  const COSMETIC_LOOKS = [
    { id: 'neon', title: 'Neon Rider', price: 180, character: { jacket: 'purple', pants: 'dark', shoes: 'yellow', hair: 'blue', hat: 'cap' } },
    { id: 'mountain', title: 'Mountain Pro', price: 240, character: { jacket: 'green', pants: 'tan', shoes: 'black', hair: 'brown', hat: 'helmet' } },
    { id: 'gold', title: 'Gold Racer', price: 360, character: { jacket: 'yellow', pants: 'grey', shoes: 'white', hair: 'blonde', hat: 'beanie' } },
    { id: 'shadow', title: 'Shadow Crew', price: 420, character: { jacket: 'black', pants: 'dark', shoes: 'red', hair: 'red', hat: 'none' } }
  ];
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
  let gas = false, brake = false, gameTime = 0, paused = false;
  let room = null, userId = null, roomPoll = 0, publishTimer = 0, raceFinished = false, raceStarted = false;
  let opponent = null, opponentId = null, raceMessage = '', lastProfileSave = 0;
  let opponentVisualMeters = null, opponentVisualAngle = null, opponentReceivedAt = 0;
  let roomPollBusy = false, positionPublishBusy = false;
  let crateRevealTimer = 0;
  let bossRace = null;
  let showcaseYaw = 0;
  let showcaseDragging = null;
  let avatarYaw = -12, avatarPitch = -4, avatarDragging = null;
  let profile = loadProfile();
  let run = freshRun();

  function loadProfile() {
    const defaults = { coins: 0, diamonds: 0, totalMeters: 0, stuntPoints: 0, stunts: 0, bossUnlocked: 1, bossWins: 0, carUpgrades: {}, upgrades: { speed: 0, stability: 0, tank: 0, suspension: 0 }, character: { ...CHARACTER_DEFAULTS }, ownedLooks: [], unlocked: ['jeep'], selected: 'jeep', wins: 0, runs: 0 };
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
      const result = { ...defaults, ...saved, selected, carUpgrades, character: { ...CHARACTER_DEFAULTS, ...(saved.character || {}) }, ownedLooks: Array.isArray(saved.ownedLooks) ? saved.ownedLooks.filter(id => COSMETIC_LOOKS.some(item => item.id === id)) : [], upgrades: { ...legacy } };
      result.unlocked = Array.isArray(saved.unlocked) ? saved.unlocked.filter(id => CARS[id]) : ['jeep'];
      if (!result.unlocked.includes('jeep')) result.unlocked.unshift('jeep');
      if (!CARS[result.selected] || !result.unlocked.includes(result.selected)) result.selected = 'jeep';
      ['coins', 'diamonds', 'totalMeters', 'stuntPoints', 'stunts', 'wins', 'runs', 'bossWins'].forEach(key => result[key] = Math.max(0, Number(result[key]) || 0));
      result.bossUnlocked = Math.max(1, Math.min(10, Math.floor(Number(result.bossUnlocked) || 1)));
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
    return { meters: 0, speed: 0, bodyY: null, velocityY: 0, angle: 0, angularVelocity: 0, leanAngle: 0, wheelAngle: 0, fuel: maxFuel(), collected: new Set(), obstaclesHit: new Set(), obstacleDynamics: new Map(), featuresDone: new Set(), jumpEventsDone: new Set(), seed: 1, crash: false, airborne: false, airTime: 0, loop: null, gap: null, jump: null, cameraY: 0, failedStunt: null, stuntFlash: 0, lastStunt: '–', nextDiamondAt: 3000, lastMeters: 0 };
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
    const broad = Math.sin(x * .010 * WORLD_SCALE_RATIO + phase) * (18 + challenge * 7);
    const medium = Math.sin(x * .026 * WORLD_SCALE_RATIO + phase * 2.4) * (8 + challenge * 4);
    const short = Math.sin(x * .061 * WORLD_SCALE_RATIO + phase * 4.2) * (3 + challenge * 1.5);
    const ridge = Math.sin(x * .0034 * WORLD_SCALE_RATIO + phase * .6) * (12 + challenge * 5);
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
    // Both game modes use the same physical obstacle families. Online races keep
    // a fixed difficulty; only Open End increases their size and frequency over time.
    let kinds = ['bridge', 'ramp', 'loop', 'gap', 'doubleRamp', 'hill', 'cave', 'spikes'];
    if (!room && difficulty > .42) kinds = [...kinds, 'megaHill', 'spikes'];
    if (!room && difficulty > .82) kinds = [...kinds, 'cave', 'megaHill', 'doubleRamp'];
    const pick = Math.floor(deterministic(index, run.seed + 91) * kinds.length);
    const type = kinds[pick];
    return {
      id: `feature-${index}`, index, x, type,
      gapWidthM: 9.5 + difficulty * 5.2,
      hillHeight: (type === 'megaHill' ? 126 : 82) + difficulty * (type === 'megaHill' ? 18 : 12),
      hillSpanM: type === 'megaHill' ? 66 + difficulty * 8 : 36,
      caveSpanM: 42 + difficulty * 5,
      spikeSpanM: 10.5 + difficulty * 2.5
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
    // Open End and races share the same physical object families. Online races keep
    // their fixed baseline difficulty; only Open End scales size and obstacle density.
    let type = kind > .90 ? 'bike' : kind > .82 ? 'tree' : kind > .68 ? 'rock' : kind > .52 ? 'log' : kind > .39 ? 'barrel' : kind > .26 ? 'tire' : kind > .13 ? 'stump' : 'mud';
    const scale = (.85 + deterministic(index, run.seed + 15) * .5) * (1 + difficulty * .16);
    const obstacle = { id: `obstacle-${index}`, index, x, type, scale };
    const hardOpenEndPair = !room && difficulty > .72 && index % 6 === 2;
    const fixedRacePair = Boolean(room) && index % 11 === 5 && deterministic(index, run.seed + 44) > .72;
    if (hardOpenEndPair || fixedRacePair) {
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
      if (t >= 0 && t <= 1) return base - Math.sin(Math.PI * t) * 42;
    }
    if (feature.type === 'ramp') {
      const start = feature.x - 5.3, end = feature.x + 5.8;
      if (meters >= start && meters <= end) return base - ((meters - start) / (end - start)) * (66 + d * 10);
    }
    if (feature.type === 'doubleRamp') {
      const firstStart = feature.x - 8.0, firstEnd = feature.x - .7;
      const secondStart = feature.x + 6.7, secondEnd = feature.x + 12.0;
      if (meters >= firstStart && meters <= firstEnd) return base - ((meters - firstStart) / (firstEnd - firstStart)) * (78 + d * 12);
      if (meters >= secondStart && meters <= secondEnd) return base - ((meters - secondStart) / (secondEnd - secondStart)) * (46 + d * 8);
    }
    if (feature.type === 'hill' || feature.type === 'megaHill') {
      const half = (feature.hillSpanM || (feature.type === 'megaHill' ? 54 : 28)) / 2;
      const t = (meters - (feature.x - half)) / (half * 2);
      if (t >= 0 && t <= 1) return base - Math.pow(Math.sin(Math.PI * t), feature.type === 'megaHill' ? .66 : .82) * feature.hillHeight;
    }
    if (feature.type === 'spikes') {
      const half = (feature.spikeSpanM || 10.5) / 2;
      const rampStart = feature.x - half - 7.5, rampEnd = feature.x - half - 1.1;
      if (meters >= rampStart && meters <= rampEnd) return base - ((meters - rampStart) / (rampEnd - rampStart)) * 52;
    }
    if (feature.type === 'cave') {
      const half = (feature.caveSpanM || 38) / 2;
      const t = (meters - (feature.x - half)) / (half * 2);
      if (t >= 0 && t <= 1) return base + Math.sin(Math.PI * t) * (82 + d * 10);
    }
    if (feature.type === 'gap') {
      // A real angled take-off lip: the launch velocity comes from this slope and speed.
      const lipStart = feature.x - feature.gapWidthM / 2 - 2.6;
      const lipEnd = feature.x - feature.gapWidthM / 2;
      if (meters >= lipStart && meters <= lipEnd) {
        const t = (meters - lipStart) / (lipEnd - lipStart);
        return base - t * (34 + d * 5);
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
      if (feature.type === 'cave') {
        if (candidate > base) surface = Math.max(surface, candidate);
      } else if (candidate < base) {
        surface = Math.min(surface, candidate);
      }
    }
    // Bike obstacles have a real low dirt kicker in the track profile. The
    // launch lip is aligned with the visible ramp drawn immediately before the bike.
    const obstacleAround = Math.max(0, Math.floor((meters - 68) / OBSTACLE_GAP_M));
    for (let index = Math.max(0, obstacleAround - 2); index <= obstacleAround + 2; index++) {
      const obstacle = obstacleAt(index);
      if (obstacle.type !== 'bike') continue;
      // Long run-up: the front wheel reaches the crest before the vehicle body
      // reaches the bike collider. This was previously too short, so the bike
      // collision fired before a real take-off could develop.
      const rampStart = obstacle.x - 19.0;
      const rampEnd = obstacle.x - 5.8;
      if (meters >= rampStart && meters <= rampEnd) {
        const t = Math.max(0, Math.min(1, (meters - rampStart) / (rampEnd - rampStart)));
        const rise = 40 * (t * t * (3 - 2 * t));
        surface = Math.min(surface, base - rise);
      }
    }
    return surface;
  }
  function spikeHeightAt(feature, index) {
    const d = difficultyAt(feature.x);
    const phase = gameTime * 2.45 + index * .92 + feature.index * .47;
    const extension = Math.max(0, Math.min(1, (Math.sin(phase) + .28) / 1.28));
    return 7 + extension * (43 + d * 11);
  }
  function isNearRampLaunch(launchAt, meters) {
    const marker = Number(launchAt), position = Number(meters);
    return Number.isFinite(marker) && Number.isFinite(position)
      && Math.abs(position - marker) <= WHEEL_BASE_M / 2 + .75;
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
  function maxSpeed() { return (selectedCar().maxSpeed + currentUpgrades().speed * .55); }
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
  function buyVehicle(id) {
    const car = CARS[id]; if (!car || !Number.isFinite(car.price) || profile.unlocked.includes(id)) return;
    if (profile.coins < car.price) { tell('Nicht genug Coins für dieses Fahrzeug.', 'error'); return; }
    profile.coins -= car.price; profile.unlocked.push(id);
    sound('carSelect'); saveProfile(); chooseCar(id);
    tell(`${car.name} gekauft und freigeschaltet!`, 'success');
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
    if (profile.diamonds < 1) { tell('Dir fehlt noch ein Diamant. Du bekommst einen pro 3.000 gefahrene Meter.', 'error'); return; }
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
    run.nextDiamondAt = Math.max(1, 3000 - (Math.floor(profile.totalMeters) % 3000));
    running = true; paused = false; raceFinished = false; profile.runs += 1;
    $('carPauseOverlay')?.setAttribute('hidden', ''); $('carTouchControls')?.removeAttribute('hidden'); saveProfile();
    sound('engineStart');
    if (room) sound('raceStart');
    tell(room ? 'Rennen gestartet.' : 'Fahrt gestartet.', 'success');
  }
  function pauseRun() {
    if (!running) return;
    running = false; paused = true; gas = false; brake = false;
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
  function finishBossRace(won, reason = '') {
    if (!bossRace?.active) return;
    const completed = bossRace;
    bossRace.active = false;
    running = false; paused = false; gas = false; brake = false;
    $('carTouchControls')?.removeAttribute('hidden');
    if (won) {
      profile.coins += BOSSES[completed.level - 1].coins;
      profile.bossWins = (profile.bossWins || 0) + 1;
      profile.bossUnlocked = Math.max(profile.bossUnlocked || 1, Math.min(10, completed.level + 1));
      profile.wins = (profile.wins || 0) + 1;
      sound('victory'); saveProfile();
      tell(`Boss ${completed.level} besiegt! +${BOSSES[completed.level - 1].coins} Coins.`, 'success');
    } else {
      sound('defeat'); tell(reason || `Boss ${completed.level} war schneller. Versuch es erneut.`, 'error');
    }
    updateUi();
  }
  function startBossRace(level) {
    if (room) { tell('Verlasse zuerst das Online-Rennen.', 'error'); return; }
    const bossLevel = Math.max(1, Math.min(10, Math.floor(Number(level) || 1)));
    if (bossLevel > (profile.bossUnlocked || 1)) { tell('Dieser Boss ist noch gesperrt.', 'error'); return; }
    setCarScreen('boss');
    bossRace = { active: true, level: bossLevel, distance: 0, pace: BOSSES[bossLevel - 1].pace, wobble: 0 };
    startRun(Math.floor(Math.random() * 100000) + 1);
    setCarScreen('boss');
    tell(`Boss ${bossLevel}: ${BOSSES[bossLevel - 1].name}. Fahr als Erster über die Ziellinie!`, 'success');
  }
  function endRun(reason) {
    if (bossRace?.active) finishBossRace(false, reason || `Boss ${bossRace.level} hat gewonnen.`);
    running = false; paused = false; gas = false; brake = false;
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
    const before = Math.floor(profile.totalMeters / 3000);
    profile.totalMeters += delta;
    const after = Math.floor(profile.totalMeters / 3000);
    if (after > before) {
      profile.diamonds += after - before;
      run.nextDiamondAt += (after - before) * 3000;
      sound('diamond');
      // The pickup is intentionally silent in the HUD; the diamond sound is the feedback.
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
      bike: { width: 62, height: 52, required: 12.5, stationary: true },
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
    // On the ground these pedals only accelerate/brake. In the air they also
    // shift the vehicle's mass: throttle lifts the nose, brake lowers it.
    const airLean = Math.max(-1.35, Math.min(1.35, (throttle ? -.95 : 0) + (braking ? .95 : 0)));
    const max = maxSpeed();
    const tireLevel = upgrades.tires || 0;
    const suspensionLevel = upgrades.suspension || 0;
    const stability = Math.min(.76, tireLevel * .052) + (car.stability - 1) * .22;
    const acceleration = (19.5 + upgrades.speed * .82) * car.accel * (1 + Math.min(.18, tireLevel * .003));
    const drag = .10 + run.speed * .0065;
    const loopPhaseBeforeStep = run.loop ? Math.max(0, Math.min(1, (run.meters - run.loop.startMeters) / run.loop.spanMeters)) : 0;
    const loopThetaBeforeStep = Math.PI / 2 - Math.PI * 2 * loopPhaseBeforeStep;
    const loopGravity = run.loop ? -Math.cos(loopThetaBeforeStep) * 5.2 : 0;
    run.speed += (throttle * acceleration - braking * (21 + tireLevel * .34) - drag - terrainSlope * run.speed * .48 + loopGravity) * dt;
    run.speed = Math.max(0, Math.min(max, run.speed));

    const distance = run.speed * dt * DISTANCE_SCALE;
    const previousMeters = run.meters;
    run.meters += distance;
    advanceDistance(distance);
    run.fuel = Math.max(0, run.fuel - dt * (.13 + throttle * .30 + run.speed * .011));
    if (run.fuel <= 0) { endRun('Tank leer.'); return; }
    run.leanAngle += ((wasAirborne ? airLean : 0) * .43 - run.leanAngle) * Math.min(1, dt * 7.5);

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
          const lipSlope = (trackSurfaceY(start - .05, run.seed) - trackSurfaceY(start - .60, run.seed)) / (.55 * PX_PER_METER);
          const horizontalSpeed = run.speed * DISTANCE_SCALE * PX_PER_METER;
          const rampLaunch = Math.max(0, -lipSlope) * horizontalSpeed;
          run.velocityY = Math.min(run.velocityY, -Math.min(260, Math.max(78, rampLaunch * .72)));
          run.airborne = true;
          run.airTime = 0;
          sound('jump');
          break;
        }
      }
    }

    // Small launch impulses happen only at the end of real dirt ramps. The
    // vehicle then follows a ballistic arc and lands on the track; there is no
    // scripted teleport or forced double-jump.
    // Bike jump: launch when the front wheel reaches the crest, not when the
    // vehicle body already touches the motorcycle. That gives the suspension and
    // the ballistic arc enough distance to clear the object.
    if (!run.loop && !run.gap && !run.jump) {
      const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
      const frontCurrent = run.meters + WHEEL_BASE_M * .52;
      const bikeSearch = Math.max(0, Math.floor((run.meters - 68) / (OBSTACLE_GAP_M - 12)));
      for (let index = Math.max(0, bikeSearch - 2); index <= bikeSearch + 2; index++) {
        const obstacle = obstacleAt(index);
        if (obstacle.type !== 'bike') continue;
        const launchAt = obstacle.x - 5.8;
        const key = `bike-${obstacle.id}-crest`;
        const crossedCrest = frontPrevious <= launchAt && frontCurrent >= launchAt;
        if (!crossedCrest || run.jumpEventsDone.has(key)) continue;
        if (run.speed < 12.5) continue;
        const rampY = trackSurfaceY(launchAt, run.seed);
        const wheelY = run.bodyY + Math.cos(run.angle) * 73.8 + Math.sin(run.angle) * 69.6;
        if (Math.abs(wheelY - rampY) > 105) continue;
        run.jumpEventsDone.add(key);
        const bikeImpulse = 296 + Math.min(18, run.speed * .6);
        run.velocityY = Math.min(run.velocityY, -bikeImpulse);
        run.jump = { featureId: obstacle.id, kind: 'bikeHop', launchAt, secondBoost: false };
        run.airborne = true;
        run.airTime = 0;
        sound('jump');
        break;
      }
    }

    if (!run.loop && !run.gap) {
      const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
      const frontCurrent = run.meters + WHEEL_BASE_M * .52;
      const rearPrevious = previousMeters - WHEEL_BASE_M * .52;
      const rearCurrent = run.meters - WHEEL_BASE_M * .52;
      const search = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M));
      for (let i = Math.max(0, search - 1); i <= search + 1; i++) {
        const feature = featureAt(i);
        const half = (feature.spikeSpanM || 10.5) / 2;
        const launches = feature.type === 'ramp' ? [feature.x + 5.8] : feature.type === 'doubleRamp' ? [feature.x - .7, feature.x + 12] : feature.type === 'spikes' ? [feature.x - half - 1.1] : [];
        for (let part = 0; part < launches.length; part++) {
          const launchAt = launches[part], key = `${feature.id}-launch-${part}`;
          const crossed = (frontPrevious <= launchAt && frontCurrent >= launchAt) || (rearPrevious <= launchAt && rearCurrent >= launchAt);
          // Keep the take-off available while the car is beside the ramp marker.
          // If the player stops on the ramp or crosses it too slowly, the next
          // acceleration attempt can still trigger the jump instead of consuming it.
          const inLaunchWindow = isNearRampLaunch(launchAt, run.meters);
          if (run.jumpEventsDone.has(key) || (!crossed && !inLaunchWindow)) continue;
          const isSecondDoubleRamp = feature.type === 'doubleRamp' && part === 1 && run.jump?.featureId === feature.id && !run.jump.secondBoost;
          if (run.jump && !isSecondDoubleRamp) continue;
          const requiredSpeed = feature.type === 'spikes' ? 13.5 : 10.5;
          if (run.speed < requiredSpeed) continue;
          // At least one wheel must be close to the physical ramp surface. This
          // also allows a rear-wheel-only approach without requiring a perfect pose.
          const rampY = trackSurfaceY(launchAt, run.seed);
          const sin = Math.sin(run.angle), cos = Math.cos(run.angle);
          const frontBottom = run.bodyY + sin * 69.6 + cos * 73.8;
          const rearBottom = run.bodyY - sin * 69.6 + cos * 73.8;
          const wheelTouchesRamp = Math.min(Math.abs(frontBottom - rampY), Math.abs(rearBottom - rampY)) < 64;
          if (!wheelTouchesRamp) continue;
          run.jumpEventsDone.add(key);
          const strength = feature.type === 'spikes' ? 78 : feature.type === 'doubleRamp' ? (part === 1 ? 62 : 82) : 68;
          const impulse = strength + Math.min(74, run.speed * 2.65);
          run.velocityY = Math.min(run.velocityY, -Math.min(isSecondDoubleRamp ? 152 : 176, impulse));
          run.jump = { featureId: feature.id, kind: feature.type, launchAt, secondBoost: Boolean(isSecondDoubleRamp) };
          run.airborne = true; run.airTime = 0;
          sound('jump');
        }
      }
    }

    if (run.loop) {
      const previousBodyY = run.bodyY;
      const phase = Math.max(0, Math.min(1, (run.meters - run.loop.startMeters) / run.loop.spanMeters));
      run.loop.progress = phase;
      const theta = Math.PI / 2 - Math.PI * 2 * phase;
      const carPathRadius = Math.max(42, LOOP_RADIUS_PX - 86);
      run.bodyY = run.loop.targetY - LOOP_RADIUS_PX + carPathRadius * Math.sin(theta);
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
      run.angularVelocity += (airLean * 2.8 - run.angularVelocity * 1.12) * dt;
      run.angle += run.angularVelocity * dt;
      run.airborne = true;
      run.airTime += dt;
      const rearPastEdge = run.meters - WHEEL_BASE_M * .52 >= run.gap.end;
      if (rearPastEdge) {
        const frontGround = trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed);
        const rearGround = trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed);
        const sin = Math.sin(run.angle), cos = Math.cos(run.angle);
        const frontOffset = sin * 69.6 + cos * 73.8;
        const rearOffset = -sin * 69.6 + cos * 73.8;
        const frontBottom = run.bodyY + frontOffset;
        const rearBottom = run.bodyY + rearOffset;
        const penetration = Math.max(frontBottom - frontGround, rearBottom - rearGround);
        if (run.bodyY > 980 || penetration > 270 || Math.abs(run.angle) > 3.05) {
          run.gap = null; sound('crash'); endRun('In die Lava gefallen.'); return;
        }
        // The airborne arc continues until at least one wheel actually reaches
        // the far bank. A front- or rear-wheel landing can recover through suspension.
        const supports = [];
        if (frontBottom >= frontGround - 3) supports.push(frontGround - frontOffset);
        if (rearBottom >= rearGround - 3) supports.push(rearGround - rearOffset);
        if (run.velocityY > 0 && supports.length) {
          const frontImpact = Math.max(0, frontBottom - frontGround);
          const rearImpact = Math.max(0, rearBottom - rearGround);
          run.gap = null;
          run.bodyY = Math.min(...supports);
          run.velocityY = -Math.min(82, Math.max(12, run.velocityY * .075));
          run.angularVelocity += (rearImpact - frontImpact) * .012;
          run.angularVelocity *= .62;
          run.angle *= supports.length === 1 ? .82 : .68;
          run.airborne = run.velocityY < -14;
          run.airTime = Math.max(.08, run.airTime * .25);
          profile.stunts += 1; profile.stuntPoints += 80;
          run.lastStunt = '★ +80'; run.stuntFlash = 1.6; sound('land');
        }
      } else if (run.bodyY > 980) {
        run.gap = null;
        sound('crash');
        endRun('In die Lava gefallen.');
        return;
      }
    } else if (run.jump) {
      run.velocityY += 620 * dt;
      run.bodyY += run.velocityY * dt;
      run.angularVelocity += (airLean * 2.55 - run.angularVelocity * 1.14) * dt;
      run.angle += run.angularVelocity * dt;
      run.airborne = true; run.airTime += dt;
      const frontGround = trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed);
      const rearGround = trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed);
      const sin = Math.sin(run.angle), cos = Math.cos(run.angle);
      const frontOffset = sin * 69.6 + cos * 73.8;
      const rearOffset = -sin * 69.6 + cos * 73.8;
      const frontBottom = run.bodyY + frontOffset;
      const rearBottom = run.bodyY + rearOffset;
      const contacts = [];
      if (frontBottom >= frontGround - 3) contacts.push(frontGround - frontOffset);
      if (rearBottom >= rearGround - 3) contacts.push(rearGround - rearOffset);
      if (run.velocityY > 0 && contacts.length) {
        const impactSpeed = run.velocityY;
        run.bodyY = Math.min(...contacts);
        run.velocityY = -Math.min(68, Math.max(10, impactSpeed * .065));
        run.angle *= contacts.length === 1 ? .78 : .62;
        run.angularVelocity *= contacts.length === 1 ? .62 : .46;
        run.jump = null; run.airborne = run.velocityY < -13;
        profile.stunts += 1; profile.stuntPoints += 25; run.lastStunt = '★ +25'; run.stuntFlash = 1.1; sound('land');
      }
      if (run.bodyY > 900) { run.jump = null; sound('crash'); endRun('Landung verpasst.'); return; }
    } else {
      const rearGround = trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed);
      const frontGround = trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed);
      const groundY = (rearGround + frontGround) / 2;
      const targetY = groundY - 86;
      if (run.bodyY === null) run.bodyY = targetY + 18;
      const slopeAngle = Math.atan2(frontGround - rearGround, WHEEL_BASE_M * PX_PER_METER);
      const springRest = targetY + 8;
      const penetration = Math.max(0, run.bodyY - springRest);
      const spring = 45 + suspensionLevel * 1.65;
      const damping = 13.8 + suspensionLevel * .62;
      let ay = 620;
      if (penetration > 0) ay -= penetration * spring + Math.max(0, run.velocityY) * damping;
      run.velocityY += ay * dt;
      run.bodyY += run.velocityY * dt;
      const maxBodyY = groundY - 75 + 28;
      if (run.bodyY > maxBodyY) {
        const excess = run.bodyY - maxBodyY;
        run.bodyY = maxBodyY;
        if (run.velocityY > 0) run.velocityY = -Math.min(145, run.velocityY * (.22 + Math.min(.16, suspensionLevel * .006)) + excess * 1.75);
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
      if (run.airborne) {
        run.angularVelocity += (airLean * 2.55 - run.angularVelocity * (1.12 + stability * .35)) * dt;
        run.angle += run.angularVelocity * dt;
      } else {
        const tiltTarget = Math.max(-1.0, Math.min(1.0, slopeAngle * (1.08 - stability) + run.leanAngle * .18));
        run.angularVelocity += ((tiltTarget - run.angle) * (7.2 + suspensionLevel * .46) - run.angularVelocity * (3.7 + tireLevel * .72)) * dt;
        run.angle += run.angularVelocity * dt;
      }
    }

    // World objects have measurable collision bounds. The front wheel meets their
    // collider first; speed and object height decide whether the suspension can climb it.
    // Spikes are fixed, animated track objects with a physical danger envelope.
    const spikeSearch = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = spikeSearch; i <= spikeSearch + 3; i++) {
      const feature = featureAt(i);
      if (feature.type !== 'spikes') continue;
      const half = (feature.spikeSpanM || 10.5) / 2;
      const start = feature.x - half, end = feature.x + half;
      const front = run.meters + WHEEL_BASE_M * .58;
      const rear = run.meters - WHEEL_BASE_M * .58;
      if (front < start || rear > end) continue;
      const spikeSurface = trackSurfaceY(feature.x, run.seed);
      const count = 7 + Math.floor(difficultyAt(feature.x) * 2);
      const frontSpikeIndex = Math.max(0, Math.min(count - 1, Math.floor(((front - start) / Math.max(.001, end - start)) * count)));
      const spikeHeight = spikeHeightAt(feature, frontSpikeIndex);
      const vehicleLowestPoint = run.bodyY + Math.cos(run.angle) * 74 + Math.abs(Math.sin(run.angle)) * 70;
      if (spikeHeight > 18 && (!run.airborne || vehicleLowestPoint > spikeSurface - spikeHeight + 4)) {
        sound('crash');
        endRun('Von den Stacheln getroffen.');
        return;
      }
    }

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
        const contactStart = obstacle.type === 'bike'
          ? obstacle.x - 4.8
          : obstacle.x - halfWidthM - wheelRadiusM - WHEEL_BASE_M * .52;
        const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
        const frontCurrent = run.meters + WHEEL_BASE_M * .52;
        const contacted = obstacle.type === 'bike'
          ? previousMeters < contactStart && run.meters >= contactStart
          : previousMeters < contactStart && frontCurrent >= obstacle.x - halfWidthM - wheelRadiusM;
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
        if (obstacle.type === 'bike') {
          if (run.speed < metrics.required) {
            // Do not kill or trap the player against the motorcycle. Stop a few
            // metres before it so the rider can build speed and try the jump again.
            run.meters = Math.max(0, obstacle.x - 19.0);
            run.speed = 0;
            run.velocityY = 0;
            run.airborne = false;
            run.jump = null;
            run.jumpEventsDone.delete(`bike-${obstacle.id}-crest`);
            run.angle *= .72;
            run.angularVelocity = 0;
            run.bodyY = trackSurfaceY(run.meters, run.seed) - 86;
            tell('Mehr Anlauf nehmen und mit genug Tempo über das Bike springen.');
            sound('bump');
            return;
          }
          run.obstaclesHit.add(hitKey);
          // A sustained jump arc clears the stationary bike after the kicker;
          // it remains speed-dependent but is deliberately limited to avoid a huge launch.
          if (!run.airborne) {
            const bikeImpulse = Math.min(312, 296 + run.speed * .6 + suspensionLevel * .18);
            run.velocityY = Math.min(run.velocityY, -bikeImpulse);
            run.jump = { featureId: obstacle.id, kind: 'bikeHop', launchAt: obstacle.x, secondBoost: false };
            run.airborne = true;
            run.airTime = 0;
            run.bodyY -= 7;
            sound('jump');
          }
          run.speed *= .97;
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
        const bounce = Math.sqrt(2 * 620 * Math.max(10, metrics.height)) * .19;
        run.velocityY = Math.min(run.velocityY, -Math.min(112, bounce * .72 + run.speed * .20 + suspensionLevel * .32));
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
        if (run.collected.has(coin.id) || coin.x < previousMeters - .15 || coin.x > run.meters + .25) continue;
        const coinY = terrainY(coin.x, run.seed) - coin.yOffset;
        if (Math.abs((run.bodyY + 18) - coinY) < 92) { run.collected.add(coin.id); profile.coins += COIN_VALUE; sound('coin'); }
      }
    }

    run.wheelAngle += run.speed * dt * .82;
    run.stuntFlash = Math.max(0, (run.stuntFlash || 0) - dt);
    updateObstacleDynamics(dt);
    const groundNow = trackSurfaceY(run.meters, run.seed);
    const wheelGroundPenetration = run.bodyY + 75 - groundNow;
    if (!run.loop && !run.gap && !run.jump && (Math.abs(run.angle) > 2.92 || wheelGroundPenetration > 165)) {
      // Only a genuinely unrecoverable crash ends the run; brief nose-heavy or
      // one-wheel landings settle back through the suspension.
      run.crash = true; run.speed = 0; endRun('Auto schwer gestürzt.');
    }
    if (bossRace?.active) {
      const level = bossRace.level;
      const wobble = Math.sin(gameTime * (.9 + level * .08)) * (.22 + level * .035);
      bossRace.distance += Math.max(5.5, bossRace.pace + wobble) * dt;
      if (run.meters >= 1000) finishBossRace(true);
      else if (bossRace.distance >= 1000) finishBossRace(false, `Boss ${level} war zuerst im Ziel. Noch einmal!`);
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
    } else if (feature.type === 'hill' || feature.type === 'megaHill') {
      const half = (feature.hillSpanM || 28) / 2;
      const left = feature.x - half, right = feature.x + half;
      ctx.beginPath();
      for (let m = left; m <= right; m += .3) {
        const px = worldX(m), py = surfaceY(m);
        if (m === left) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.lineTo(worldX(right), 720); ctx.lineTo(worldX(left), 720); ctx.closePath();
      const hill = ctx.createLinearGradient(0, y - feature.hillHeight, 0, 720);
      hill.addColorStop(0, feature.type === 'megaHill' ? '#b5a078' : '#9b8661'); hill.addColorStop(.22, '#718a57'); hill.addColorStop(.65, '#567c46'); hill.addColorStop(1, '#354f34');
      ctx.fillStyle = hill; ctx.fill();
      ctx.strokeStyle = '#d0d29a'; ctx.lineWidth = feature.type === 'megaHill' ? 7 : 5; ctx.beginPath();
      for (let m = left; m <= right; m += .3) {
        const px = worldX(m), py = surfaceY(m) - 2;
        if (m === left) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke();
      const rockCount = feature.type === 'megaHill' ? 18 : 8;
      for (let n = 0; n < rockCount; n++) {
        const m = left + 1.8 + n * ((half * 2 - 3.6) / Math.max(1, rockCount - 1)), px = worldX(m), py = surfaceY(m) + 3;
        ctx.fillStyle = n % 2 ? '#756f60' : '#93866d'; ctx.beginPath();
        ctx.moveTo(px - 15, py + 7); ctx.lineTo(px - 8, py - 8); ctx.lineTo(px + 5, py - 12); ctx.lineTo(px + 17, py + 6); ctx.closePath(); ctx.fill();
      }
      if (feature.type === 'megaHill') {
        ctx.strokeStyle = 'rgba(55,43,33,.52)'; ctx.lineWidth = 5;
        for (let n = 0; n < 5; n++) { const m = left + 8 + n * 7; ctx.beginPath(); ctx.moveTo(worldX(m), surfaceY(m) + 2); ctx.lineTo(worldX(m + 3), surfaceY(m + 3) + 8); ctx.stroke(); }
      }
    } else if (feature.type === 'cave') {
      const half = (feature.caveSpanM || 38) / 2, left = feature.x - half, right = feature.x + half;
      const leftX = worldX(left), rightX = worldX(right), midX = (leftX + rightX) / 2;
      const leftY = surfaceY(left), rightY = surfaceY(right), roofY = Math.min(leftY, rightY) - 168;
      const stone = ctx.createLinearGradient(0, roofY, 0, Math.max(leftY, rightY) + 38);
      stone.addColorStop(0, '#87919a'); stone.addColorStop(.35, '#4b5961'); stone.addColorStop(1, '#25343d');
      ctx.fillStyle = stone; ctx.strokeStyle = '#28333a'; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.moveTo(leftX, leftY + 44); ctx.lineTo(leftX, leftY - 6); ctx.quadraticCurveTo(midX, roofY - 24, rightX, rightY - 6); ctx.lineTo(rightX, rightY + 44); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#17232b'; ctx.beginPath(); ctx.moveTo(leftX + 32, leftY + 36); ctx.lineTo(leftX + 32, leftY - 3); ctx.quadraticCurveTo(midX, roofY + 24, rightX - 32, rightY - 3); ctx.lineTo(rightX - 32, rightY + 36); ctx.closePath(); ctx.fill();
      // A real, continuous trail floor is visible through the cave opening.
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = '#30261f'; ctx.lineWidth = 58; ctx.beginPath();
      for (let m = left + 2.5; m <= right - 2.5; m += .25) {
        const px = worldX(m), py = surfaceY(m) + 2;
        if (m === left + 2.5) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.stroke(); ctx.strokeStyle = '#98633d'; ctx.lineWidth = 47; ctx.stroke();
      ctx.strokeStyle = 'rgba(230,190,135,.38)'; ctx.lineWidth = 2.4; ctx.stroke();
      for (const side of [-1, 1]) {
        ctx.strokeStyle = 'rgba(7,14,19,.58)'; ctx.lineWidth = 7; ctx.beginPath();
        for (let m = left + 3; m <= right - 3; m += .5) {
          const px = worldX(m), py = surfaceY(m) + side * 12;
          if (m === left + 3) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(188,202,203,.35)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(leftX + 6, leftY - 3); ctx.quadraticCurveTo(midX, roofY - 16, rightX - 6, rightY - 3); ctx.stroke();
      for (let k = 0; k < 5; k++) { const sx = leftX + 54 + k * ((rightX-leftX-108)/4); ctx.fillStyle = '#e0b56d'; ctx.shadowColor = '#ffcb71'; ctx.shadowBlur = 14; ctx.beginPath(); ctx.arc(sx, roofY + 35 + (k%2)*8, 3.2, 0, Math.PI*2); ctx.fill(); ctx.shadowBlur = 0; }
      ctx.fillStyle = 'rgba(8,15,20,.36)'; ctx.beginPath(); ctx.ellipse(midX, roofY + 76, (rightX-leftX)*.27, 24, 0, 0, Math.PI*2); ctx.fill();
    } else if (feature.type === 'spikes') {
      const half = (feature.spikeSpanM || 10.5) / 2;
      const rampStart = feature.x - half - 7.5, rampEnd = feature.x - half - 1.1;
      const sx = worldX(rampStart), ex = worldX(rampEnd), sy = surfaceY(rampStart), ey = surfaceY(rampEnd);
      ctx.beginPath(); ctx.moveTo(sx, sy + 8); ctx.lineTo(ex, ey + 8); ctx.lineTo(ex, ey + 31); ctx.lineTo(sx, sy + 31); ctx.closePath();
      const spikeRamp = ctx.createLinearGradient(sx, sy, ex, ey + 26); spikeRamp.addColorStop(0, '#d7a26c'); spikeRamp.addColorStop(1, '#70442d'); ctx.fillStyle = spikeRamp; ctx.fill();
      ctx.strokeStyle = '#f2d19a'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.moveTo(sx + 2, sy - 3); ctx.lineTo(ex - 2, ey - 3); ctx.stroke();
      const count = 7 + Math.floor(difficultyAt(feature.x) * 2);
      for (let k = 0; k < count; k++) {
        const m = feature.x - half + (k + .5) * (half * 2 / count), sx = worldX(m), sy = surfaceY(m);
        const height = spikeHeightAt(feature, k);
        ctx.save(); ctx.translate(sx, sy);
        ctx.fillStyle = '#343e46'; ctx.strokeStyle = '#161e24'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(-8, 0); ctx.lineTo(-5, -height * .68); ctx.lineTo(0, -height); ctx.lineTo(5, -height * .68); ctx.lineTo(8, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = '#d8e1e4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-2, -height * .78); ctx.lineTo(0, -height + 3); ctx.lineTo(2, -height * .78); ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = '#8a4b38'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(worldX(feature.x-half), surfaceY(feature.x-half)+3); ctx.lineTo(worldX(feature.x+half), surfaceY(feature.x+half)+3); ctx.stroke();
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
      // Inner safety rail, segmented LED strips and moving chevrons make the loop read
      // as a physical stunt track rather than a static ring. The car still controls speed.
      ctx.strokeStyle = '#182a36'; ctx.lineWidth = 9; ctx.beginPath(); ctx.arc(x, centreY, radius - 29, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(94,235,243,.92)'; ctx.lineWidth = 3.5; ctx.beginPath(); ctx.arc(x, centreY, radius - 29, 0, Math.PI * 2); ctx.stroke();
      for (let marker = 0; marker < 16; marker++) {
        const a = marker / 16 * Math.PI * 2 - gameTime * .7;
        const mx = x + Math.cos(a) * (radius - 14), my = centreY + Math.sin(a) * (radius - 14);
        const tangent = a - Math.PI / 2;
        ctx.save(); ctx.translate(mx, my); ctx.rotate(tangent);
        ctx.fillStyle = marker % 2 ? '#f5efcc' : '#f7a94b';
        ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 7;
        ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(-5, -6); ctx.lineTo(-2, 0); ctx.lineTo(-5, 6); ctx.closePath(); ctx.fill();
        ctx.restore(); ctx.shadowBlur = 0;
      }
      // Repeating raised metal ribs and track lamps make the loop read as a real stunt structure.
      for (let rib = 0; rib < 28; rib++) {
        const a = rib / 28 * Math.PI * 2, rx = x + Math.cos(a) * radius, ry = centreY + Math.sin(a) * radius;
        ctx.strokeStyle = rib % 2 ? 'rgba(255,235,191,.82)' : 'rgba(35,51,61,.9)'; ctx.lineWidth = rib % 2 ? 3 : 5;
        ctx.beginPath(); ctx.moveTo(rx - Math.cos(a) * 12, ry - Math.sin(a) * 12); ctx.lineTo(rx + Math.cos(a) * 12, ry + Math.sin(a) * 12); ctx.stroke();
        if (rib % 4 === 0) { ctx.fillStyle = Math.sin(gameTime * 4 + rib) > 0 ? '#ffe28a' : '#7be2ed'; ctx.shadowColor = ctx.fillStyle; ctx.shadowBlur = 10; ctx.beginPath(); ctx.arc(rx, ry, 4.2, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0; }
      }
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
      for (let rib = 0; rib <= 14; rib++) {
        const a = .12 + rib / 14 * (Math.PI - .24), rx = VIEW_CAR_X + Math.cos(a) * radius, ry = centreY + Math.sin(a) * radius;
        ctx.strokeStyle = 'rgba(241,203,139,.82)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(rx - Math.cos(a) * 12, ry - Math.sin(a) * 12); ctx.lineTo(rx + Math.cos(a) * 12, ry + Math.sin(a) * 12); ctx.stroke();
      }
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
    loadDirtTexture();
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

    // Forest silhouettes sit behind the riding surface so they never look like
    // invisible, uncollidable obstacles placed in the middle of the trail.
    for (let m = Math.floor(startM / 36) * 36; m <= endM; m += 36) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed) - 6;
      drawTree(x + 28, y - 9, .72 + deterministic(Math.round(m / 36), run.seed + 71) * .32, false, Math.round(m / 36));
    }

    // Road follows the very same world surface used by the physics.
    ctx.beginPath();
    for (let m = firstM; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed);
      if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = '#3a2a20'; ctx.lineWidth = 58; ctx.stroke();
    const dirt = ctx.createLinearGradient(0, 445, 0, 640);
    dirt.addColorStop(0, '#c18a55'); dirt.addColorStop(.38, '#9b6840'); dirt.addColorStop(.72, '#755036'); dirt.addColorStop(1, '#4d382b');
    ctx.strokeStyle = dirt; ctx.lineWidth = 48; ctx.stroke();
    if (dirtTextureImage?.complete && dirtTextureImage.naturalWidth > 0) {
      const texture = dirtTexturePattern || (dirtTexturePattern = ctx.createPattern(dirtTextureImage, 'repeat'));
      if (texture?.setTransform && typeof global.DOMMatrix === 'function') {
        const patternScale = .34;
        texture.setTransform(new global.DOMMatrix([patternScale, 0, 0, patternScale, VIEW_CAR_X - run.meters * PX_PER_METER, 360]));
      }
      if (texture) { ctx.save(); ctx.globalAlpha = .68; ctx.strokeStyle = texture; ctx.lineWidth = 46; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore(); }
    }
    ctx.strokeStyle = 'rgba(231,188,130,.62)'; ctx.lineWidth = 2.5; ctx.stroke();
    // Raised, uneven shoulders give the trail a sculpted motocross / dirt-bike profile.
    for (const edge of [-1, 1]) {
      ctx.strokeStyle = 'rgba(54,39,28,.62)'; ctx.lineWidth = 8; ctx.beginPath();
      for (let m = firstM; m <= endM; m += step) {
        const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER;
        const y = trackSurfaceY(m, run.seed) + edge * 30 + 4;
        if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(214,174,119,.44)'; ctx.lineWidth = 2.2; ctx.stroke();
    }
    // Twin wheel ruts are tied to world coordinates and follow the same physical dirt surface.
    for (const offset of [-11, 11]) {
      ctx.strokeStyle = 'rgba(48,34,26,.42)'; ctx.lineWidth = 5; ctx.beginPath();
      for (let m = firstM; m <= endM; m += step) {
        const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed) + offset;
        if (m === firstM) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(231,198,150,.27)'; ctx.lineWidth = 1.5; ctx.stroke();
    }
    // World-locked gravel, shallow tyre marks and small stones give the trail a dirt-bike look.
    const gravelStart = Math.floor(startM * 1.7);
    const gravelEnd = Math.ceil(endM * 1.7);
    for (let g = gravelStart; g <= gravelEnd; g++) {
      const gm = g / 1.7, chance = deterministic(g, run.seed + 810);
      if (chance < .52) continue;
      const gx = VIEW_CAR_X + (gm - run.meters) * PX_PER_METER;
      if (gx < -8 || gx > w + 8) continue;
      const gy = trackSurfaceY(gm, run.seed) + (deterministic(g, run.seed + 811) - .5) * 23;
      ctx.fillStyle = chance > .86 ? 'rgba(239,210,165,.65)' : 'rgba(57,42,30,.35)';
      ctx.beginPath(); ctx.ellipse(gx, gy, 1.2 + chance * 1.3, .7 + chance, chance * 2, 0, Math.PI * 2); ctx.fill();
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

    // Small grass blades remain fixed to the world coordinates along the trail.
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
      } else if (obstacle.type === 'bike') {
        // Side-on motocross bike: wheels, frame, fork, engine, seat and handlebar.
        ctx.save(); ctx.scale(size, size);
        ctx.fillStyle = 'rgba(0,0,0,.24)'; ctx.beginPath(); ctx.ellipse(0, 3, 43, 7, 0, 0, Math.PI*2); ctx.fill();
        // A low dirt kicker is attached to the bike obstacle. It is not decoration:
        // the collision impulse at the bike is the matching take-off point.
        const kicker = ctx.createLinearGradient(-274, 5, -84, -40); kicker.addColorStop(0, '#62422f'); kicker.addColorStop(.58, '#a76b43'); kicker.addColorStop(1, '#d3a16b');
        ctx.fillStyle = kicker; ctx.strokeStyle = '#493323'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-274, 5); ctx.lineTo(-84, -39); ctx.lineTo(-81, 5); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(240,202,151,.72)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-260, 1); ctx.lineTo(-92, -35); ctx.stroke();
        ctx.strokeStyle = 'rgba(67,45,30,.62)'; ctx.lineWidth = 1.5; for(let rut=0;rut<4;rut++){ctx.beginPath();ctx.moveTo(-248+rut*3,2+rut*.55);ctx.lineTo(-94+rut*2,-32+rut*2);ctx.stroke();}
        ctx.fillStyle = '#17232b'; ctx.strokeStyle = '#111a20'; ctx.lineWidth = 3;
        for (const wx of [-27, 27]) { ctx.beginPath(); ctx.arc(wx, -8, 13, 0, Math.PI*2); ctx.fill(); ctx.stroke(); ctx.strokeStyle = '#a9b5b8'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(wx, -8, 6, 0, Math.PI*2); ctx.stroke(); ctx.strokeStyle = '#111a20'; ctx.lineWidth = 3; }
        ctx.strokeStyle = '#c9d2d3'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-27,-8); ctx.lineTo(-6,-27); ctx.lineTo(13,-9); ctx.lineTo(27,-8); ctx.moveTo(-6,-27); ctx.lineTo(1,-8); ctx.lineTo(13,-9); ctx.stroke();
        const paint = ctx.createLinearGradient(-18,-35,16,-5); paint.addColorStop(0,'#ffd56a'); paint.addColorStop(.5,'#e18a28'); paint.addColorStop(1,'#9b4b1f');
        ctx.fillStyle = paint; ctx.strokeStyle = '#3a2a20'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-13,-28); ctx.lineTo(5,-35); ctx.lineTo(22,-26); ctx.lineTo(14,-15); ctx.lineTo(-7,-16); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#202b32'; ctx.beginPath(); ctx.roundRect(-15,-39,22,6,3); ctx.fill();
        ctx.strokeStyle = '#313f47'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(20,-25); ctx.lineTo(29,-40); ctx.lineTo(40,-39); ctx.stroke();
        ctx.fillStyle = '#f9f2d8'; ctx.beginPath(); ctx.arc(30,-29,4,0,Math.PI*2); ctx.fill();
        ctx.fillStyle = '#39434a'; ctx.beginPath(); ctx.roundRect(-3,-8,14,12,3); ctx.fill();
        ctx.restore();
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
    if (car.shape === 'formula') {
      ctx.fillStyle = 'rgba(8,19,25,.30)'; ctx.beginPath(); ctx.ellipse(0, 37, 93, 12, 0, 0, Math.PI * 2); ctx.fill();
      drawWheel(-57, 28, tireLevel); drawWheel(57, 28, tireLevel);
      ctx.fillStyle = '#17232c'; ctx.fillRect(-94, 17, 26, 7); ctx.fillRect(68, 17, 26, 7);
      ctx.fillStyle = shadeColor(color, -28); ctx.fillRect(-97, 8, 24, 6); ctx.fillRect(73, 8, 24, 6);
      const aero = ctx.createLinearGradient(0, -34, 0, 27); aero.addColorStop(0, shadeColor(color, 55)); aero.addColorStop(.4, color); aero.addColorStop(1, shadeColor(color, -55));
      ctx.fillStyle = aero; ctx.strokeStyle = '#182a35'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-86, 13); ctx.lineTo(-67, 5); ctx.lineTo(-43, -4); ctx.lineTo(-26, -29); ctx.quadraticCurveTo(0, -39, 25, -29); ctx.lineTo(45, -5); ctx.lineTo(79, 7); ctx.lineTo(92, 15); ctx.lineTo(79, 24); ctx.lineTo(-76, 24); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#172833'; ctx.beginPath(); ctx.ellipse(0, -16, 22, 16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#87c9de'; ctx.beginPath(); ctx.ellipse(1, -22, 13, 10, 0, Math.PI, Math.PI * 2); ctx.fill();
      drawDriver(); drawTank(upgrades); drawEngine(upgrades);
      ctx.fillStyle = shadeColor(color, -35); ctx.beginPath(); ctx.moveTo(-80, -1); ctx.lineTo(-45, -13); ctx.lineTo(-34, -8); ctx.lineTo(-66, 5); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#e4e9ec'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-93, 3); ctx.lineTo(-68, 3); ctx.moveTo(69, 3); ctx.lineTo(94, 3); ctx.stroke();
      drawSpring(-57, 14, suspensionLevel); drawSpring(57, 14, suspensionLevel);
      if (engineLevel >= 10) { ctx.strokeStyle = '#d7e1e4'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-22, 20); ctx.lineTo(-22, 34); ctx.moveTo(-14, 20); ctx.lineTo(-14, 34); ctx.stroke(); }
      ctx.restore(); return;
    }
    if (car.shape === 'motorbike') {
      ctx.fillStyle = 'rgba(8,19,25,.28)'; ctx.beginPath(); ctx.ellipse(0, 38, 77, 9, 0, 0, Math.PI * 2); ctx.fill();
      drawWheel(-59, 30, tireLevel); drawWheel(59, 30, tireLevel);
      ctx.strokeStyle = '#25343d'; ctx.lineWidth = 8; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-59, 30); ctx.lineTo(-13, -2); ctx.lineTo(35, 18); ctx.lineTo(59, 30); ctx.moveTo(-13, -2); ctx.lineTo(4, 25); ctx.lineTo(35, 18); ctx.stroke();
      const bikePaint = ctx.createLinearGradient(-18, -36, 24, 25); bikePaint.addColorStop(0, shadeColor(color, 60)); bikePaint.addColorStop(.55, color); bikePaint.addColorStop(1, shadeColor(color, -42));
      ctx.fillStyle = bikePaint; ctx.strokeStyle = '#1b2933'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-26, 0); ctx.quadraticCurveTo(-20, -23, 1, -25); ctx.lineTo(28, -15); ctx.lineTo(22, 1); ctx.lineTo(-4, 12); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#202b32'; ctx.beginPath(); ctx.roundRect(-23, -35, 30, 9, 4); ctx.fill();
      ctx.strokeStyle = '#d8e1e4'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(22, -9); ctx.lineTo(39, -28); ctx.lineTo(49, -30); ctx.stroke();
      ctx.strokeStyle = '#262f38'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(38, -28); ctx.lineTo(57, -22); ctx.stroke();
      ctx.fillStyle = '#24323b'; ctx.beginPath(); ctx.roundRect(-6, 8, 28, 19, 6); ctx.fill();
      drawDriver(); drawTank(upgrades); drawEngine(upgrades);
      ctx.strokeStyle = '#d5dfe3'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-59, 5); ctx.lineTo(-59, 30); ctx.moveTo(59, -4); ctx.lineTo(59, 30); ctx.stroke();
      drawSpring(-18, 12, suspensionLevel);
      if (engineLevel >= 10) { ctx.strokeStyle = '#bfcbd1'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(-15, 22); ctx.lineTo(-34, 25); ctx.moveTo(-15, 28); ctx.lineTo(-36, 31); ctx.stroke(); }
      ctx.restore(); return;
    }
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
    } else if (car.shape === 'pickup') {
      ctx.moveTo(-86, 10); ctx.lineTo(-80,-14); ctx.lineTo(-39,-17); ctx.lineTo(-22,-40); ctx.quadraticCurveTo(-16, -47, 2, -45); ctx.lineTo(27,-20); ctx.lineTo(40,-19); ctx.lineTo(43,-5); ctx.lineTo(79,-5); ctx.lineTo(86,7); ctx.lineTo(78,22); ctx.lineTo(-72,25); ctx.closePath();
    } else if (car.shape === 'rally') {
      ctx.moveTo(-85,13); ctx.quadraticCurveTo(-86,-4,-63,-16); ctx.lineTo(-36,-20); ctx.lineTo(-18,-43); ctx.lineTo(17,-43); ctx.lineTo(38,-20); ctx.lineTo(67,-16); ctx.quadraticCurveTo(88,-9,87,9); ctx.lineTo(75,23); ctx.lineTo(-72,24); ctx.closePath();
    } else if (car.shape === 'buggy') {
      ctx.moveTo(-86,14); ctx.lineTo(-75,-5); ctx.lineTo(-47,-12); ctx.lineTo(-31,-22); ctx.lineTo(26,-22); ctx.lineTo(47,-12); ctx.lineTo(77,-5); ctx.lineTo(88,13); ctx.lineTo(75,23); ctx.lineTo(-74,23); ctx.closePath();
    } else if (car.shape === 'monster') {
      ctx.moveTo(-89,15); ctx.lineTo(-84,-10); ctx.lineTo(-57,-18); ctx.lineTo(-44,-43); ctx.lineTo(35,-43); ctx.lineTo(51,-19); ctx.lineTo(82,-12); ctx.lineTo(91,13); ctx.lineTo(82,27); ctx.lineTo(-82,27); ctx.closePath();
    } else if (car.shape === 'van') {
      ctx.moveTo(-86,17); ctx.lineTo(-86,-24); ctx.quadraticCurveTo(-84,-39,-67,-41); ctx.lineTo(35,-41); ctx.quadraticCurveTo(57,-40,66,-23); ctx.lineTo(84,-12); ctx.lineTo(88,11); ctx.lineTo(78,25); ctx.lineTo(-76,25); ctx.closePath();
    } else if (car.shape === 'quad') {
      ctx.moveTo(-70,16); ctx.lineTo(-58,-7); ctx.lineTo(-31,-19); ctx.lineTo(-12,-27); ctx.lineTo(24,-25); ctx.lineTo(53,-12); ctx.lineTo(73,5); ctx.lineTo(68,23); ctx.lineTo(-65,23); ctx.closePath();
    } else {
      ctx.moveTo(-85, 13); ctx.quadraticCurveTo(-81, -4, -56, -14); ctx.lineTo(-28, -19); ctx.lineTo(-7, -37); ctx.quadraticCurveTo(11, -46, 31, -34); ctx.lineTo(52, -18); ctx.lineTo(70, -13); ctx.quadraticCurveTo(88, -7, 87, 8); ctx.lineTo(75, 21); ctx.lineTo(-70, 24); ctx.closePath();
    }
    ctx.fill(); ctx.stroke();
    if (car.shape === 'monster') {
      // Oversized tyres and high suspension make this a visibly different truck.
      for (const wx of [-56, 56]) { ctx.fillStyle = '#131d22'; ctx.strokeStyle = '#a8b3b6'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(wx, 25, 34, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); ctx.strokeStyle = '#687b84'; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(wx, 25, 15, 0, Math.PI * 2); ctx.stroke(); }
      ctx.strokeStyle = '#263d49'; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(-32,-12); ctx.lineTo(-22,-55); ctx.lineTo(27,-55); ctx.lineTo(39,-12); ctx.stroke();
      ctx.fillStyle = '#93c8d8'; ctx.globalAlpha *= .88; ctx.beginPath(); ctx.roundRect(-34,-37,65,21,5); ctx.fill(); ctx.globalAlpha = ghost ? .32 : 1;
    } else if (car.shape === 'van') {
      ctx.fillStyle = '#8bc5d5'; ctx.globalAlpha *= .82; ctx.beginPath(); ctx.roundRect(-68,-34,40,22,4); ctx.roundRect(-20,-34,38,22,4); ctx.fill(); ctx.globalAlpha = ghost ? .32 : 1;
      ctx.strokeStyle = shadeColor(color,-40); ctx.lineWidth=2; ctx.beginPath(); ctx.moveTo(43,-22); ctx.lineTo(43,15); ctx.moveTo(50,-18); ctx.lineTo(50,14); ctx.stroke();
    } else if (car.shape === 'quad') {
      ctx.strokeStyle='#202e36'; ctx.lineWidth=7; ctx.lineCap='round'; ctx.beginPath(); ctx.moveTo(-48,-11); ctx.lineTo(-31,-42); ctx.lineTo(30,-42); ctx.lineTo(51,-10); ctx.stroke();
      ctx.fillStyle='#242e35'; ctx.beginPath(); ctx.roundRect(-13,-31,30,9,4); ctx.fill();
      ctx.strokeStyle='#d9e3e5'; ctx.lineWidth=4; ctx.beginPath(); ctx.moveTo(35,-27); ctx.lineTo(52,-39); ctx.lineTo(65,-38); ctx.stroke();
    }
    if (car.shape === 'pickup') {
      ctx.fillStyle = '#263843'; ctx.strokeStyle = '#111f28'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.roundRect(39,-17,34,17,3); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = '#e2c29a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(43,-14); ctx.lineTo(69,-14); ctx.moveTo(43,-8); ctx.lineTo(69,-8); ctx.stroke();
      ctx.fillStyle = '#172630'; ctx.fillRect(-18,-40,34,15);
    } else if (car.shape === 'rally') {
      ctx.strokeStyle = '#f4f4ef'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-58,-10); ctx.lineTo(-34,-18); ctx.lineTo(-17,-40); ctx.moveTo(20,-40); ctx.lineTo(40,-17); ctx.stroke();
      ctx.fillStyle = '#182a35'; ctx.beginPath(); ctx.roundRect(-10,-49,22,7,3); ctx.fill();
      ctx.fillStyle = '#e8e8e4'; ctx.fillRect(56,-12,16,5);
    } else if (car.shape === 'buggy') {
      ctx.strokeStyle = '#202d35'; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(-32,-12); ctx.lineTo(-22,-55); ctx.lineTo(23,-55); ctx.lineTo(37,-12); ctx.moveTo(-22,-55); ctx.lineTo(37,-12); ctx.stroke();
      ctx.strokeStyle = '#d7e1e4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(-22,-55); ctx.lineTo(23,-55); ctx.stroke();
    }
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
  function renderCharacterPreview(character = profile.character || CHARACTER_DEFAULTS) {
    const box = $('carCharacterShowcase3d');
    if (!box) return;
    const c = { ...CHARACTER_DEFAULTS, ...(character || {}) };
    const key = JSON.stringify([c, avatarYaw, avatarPitch]);
    if (box.dataset.previewKey === key) return;
    box.dataset.previewKey = key;
    const skin = CHARACTER_OPTIONS.skin[c.skin] || CHARACTER_OPTIONS.skin.medium;
    const hair = CHARACTER_OPTIONS.hair[c.hair] || CHARACTER_OPTIONS.hair.dark;
    const jacket = CHARACTER_OPTIONS.jacket[c.jacket] || CHARACTER_OPTIONS.jacket.blue;
    const pants = CHARACTER_OPTIONS.pants[c.pants] || CHARACTER_OPTIONS.pants.dark;
    const shoes = CHARACTER_OPTIONS.shoes[c.shoes] || CHARACTER_OPTIONS.shoes.white;
    const hat = c.hat && c.hat !== 'none' ? `<span class="avatar3dHat avatar3dHat-${c.hat}"></span>` : '';
    const hairClass = `avatar3dHair-${c.hairStyle || 'short'}`;
    const headClass = `avatar3dHead-${c.head || 'normal'}`;
    box.innerHTML = `
      <div class="avatar3dStage" aria-label="Drehbares 3D-Modell deines Fahrers">
        <div class="avatar3dFloor"></div>
        <div class="avatar3dModel" style="--avatar-yaw:${avatarYaw}deg;--avatar-pitch:${avatarPitch}deg;--avatar-skin:${skin};--avatar-hair:${hair};--avatar-jacket:${jacket};--avatar-pants:${pants};--avatar-shoes:${shoes}">
          <div class="avatar3dHead ${headClass}"><span class="avatar3dFace"><i></i><b></b><em></em></span><span class="avatar3dHair ${hairClass}"></span>${hat}</div>
          <div class="avatar3dNeck"></div>
          <div class="avatar3dTorso"><span class="avatar3dJacketZip"></span><span class="avatar3dPocket"></span></div>
          <div class="avatar3dArm avatar3dArmLeft"><span></span></div><div class="avatar3dArm avatar3dArmRight"><span></span></div>
          <div class="avatar3dHand avatar3dHandLeft"></div><div class="avatar3dHand avatar3dHandRight"></div>
          <div class="avatar3dLeg avatar3dLegLeft"><span></span></div><div class="avatar3dLeg avatar3dLegRight"><span></span></div>
          <div class="avatar3dShoe avatar3dShoeLeft"></div><div class="avatar3dShoe avatar3dShoeRight"></div>
        </div>
        <span class="avatar3dShadow"></span>
      </div>`;
  }
  function updateAvatarPreviewRotation() {
    const box = $('carCharacterShowcase3d');
    if (!box) return;
    box.dataset.previewKey = '';
    renderCharacterPreview();
  }

  function drawCarPreview(preview, car, carId, yaw = 0) {
    if (!preview) return;
    const previousCtx = ctx, previewCtx = preview.getContext('2d');
    if (!previewCtx) return;
    ctx = previewCtx; ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, preview.width, preview.height);
    const backdrop = ctx.createLinearGradient(0, 0, 0, preview.height);
    backdrop.addColorStop(0, '#193d54'); backdrop.addColorStop(1, '#0c2030');
    ctx.fillStyle = backdrop; ctx.fillRect(0, 0, preview.width, preview.height);
    ctx.save(); const scale = Math.min(preview.width / 280, preview.height / 110) * .60;
    ctx.translate(preview.width / 2, preview.height * .52);
    const perspective = Math.max(.28, Math.abs(Math.cos(yaw)));
    ctx.scale(scale * perspective, scale);
    if (Math.cos(yaw) < 0) ctx.scale(-1, 1);
    ctx.rotate(Math.sin(yaw) * .10);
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
  let dirtTextureImage = null;
  let dirtTexturePattern = null;
  let dirtTextureLoadStarted = false;
  function loadDirtTexture() {
    if (dirtTextureLoadStarted || typeof global.Image !== 'function') return;
    dirtTextureLoadStarted = true;
    dirtTextureImage = new global.Image(); dirtTextureImage.decoding = 'async';
    dirtTextureImage.src = './hill-rider-dirt-texture.webp';
    dirtTextureImage.onload = () => { dirtTexturePattern = null; if (active) render(); };
  }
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
    const elapsed = Math.min(.62, Math.max(0, (performance.now() - opponentReceivedAt) / 1000));
    const projectedMeters = authoritativeMeters + Math.max(0, Math.min(28, Number(opponent.speed) || 0)) * DISTANCE_SCALE * elapsed;
    if (opponentVisualMeters === null) opponentVisualMeters = projectedMeters;
    else opponentVisualMeters += (projectedMeters - opponentVisualMeters) * (1 - Math.exp(-dt * 9.5));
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
    drawBackground(w, h);
    let carX = VIEW_CAR_X;
    let carY = run.bodyY ?? trackSurfaceY(run.meters, run.seed) - 86;
    let carAngle = run.angle;
    if (run.loop) {
      const phase = Math.max(0, Math.min(1, run.loop.progress || 0));
      const theta = Math.PI / 2 - Math.PI * 2 * phase;
      const carPathRadius = Math.max(42, LOOP_RADIUS_PX - 86);
      carX = VIEW_CAR_X + carPathRadius * Math.cos(theta);
      carY = run.loop.targetY - LOOP_RADIUS_PX + carPathRadius * Math.sin(theta);
      carAngle = theta - Math.PI / 2;
    }
    const targetCameraY = Math.max(-190, Math.min(210, carY - 425));
    const cameraBlend = 1 - Math.exp(-Math.max(.001, dt) * 4.2);
    run.cameraY += (targetCameraY - (Number(run.cameraY) || 0)) * cameraBlend;
    ctx.save();
    ctx.translate(0, -run.cameraY);
    drawAmbient(w, h + Math.max(0, run.cameraY) + 230);
    drawTrack(w, h + Math.max(0, run.cameraY) + 230);
    drawGhost(w, dt);
    if (bossRace?.active) {
      const boss = BOSSES[bossRace.level - 1];
      const delta = bossRace.distance - run.meters;
      const bossX = Math.max(95, Math.min(w - 115, VIEW_CAR_X + delta * PX_PER_METER));
      const bossY = trackSurfaceY(bossRace.distance, run.seed) - 86;
      drawCar(bossX, bossY, slopeAt(Math.max(0, bossRace.distance)), CARS[boss.car] || CARS.bmw, true, boss.car);
      ctx.save(); ctx.fillStyle = 'rgba(11,28,40,.82)'; ctx.beginPath(); ctx.roundRect(Math.max(18, Math.min(w - 180, bossX - 72)), bossY - 112, 144, 30, 12); ctx.fill();
      ctx.fillStyle = '#fff4d5'; ctx.font = '900 15px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`BOSS ${bossRace.level} · ${boss.name}`, Math.max(90, Math.min(w - 90, bossX)), bossY - 92); ctx.restore();
    }
    const hiddenBehindLoop = Boolean(run.loop && run.loop.progress > .75 && run.loop.progress < .985);
    ctx.save(); if (hiddenBehindLoop) ctx.globalAlpha = .18;
    drawCar(carX, carY, carAngle, selectedCar(), false);
    ctx.restore();
    drawLoopForeground();
    ctx.restore();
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
    const bossSelect = $('carBossSelect');
    if (bossSelect) {
      const key = String(profile.bossUnlocked || 1);
      if (bossSelect.dataset.max !== '10') { bossSelect.replaceChildren(); BOSSES.forEach((boss, i) => { const option = document.createElement('option'); option.value = String(i + 1); option.textContent = `Boss ${i + 1} · ${boss.name}`; bossSelect.append(option); }); bossSelect.dataset.max = '10'; }
      Array.from(bossSelect.options).forEach(option => { option.disabled = Number(option.value) > (profile.bossUnlocked || 1); });
      if (Number(bossSelect.value) > (profile.bossUnlocked || 1)) bossSelect.value = key;
    }
    const bossStart = $('carBossStart'); if (bossStart) bossStart.disabled = Boolean(bossRace?.active);
    const bossProgress = $('carBossProgress'); if (bossProgress) bossProgress.textContent = `Freigeschaltet: Boss ${profile.bossUnlocked || 1}/10 · Siege: ${profile.bossWins || 0}`;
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
    const actions = $('carStageActions'); if (actions) actions.hidden = running || paused || Boolean(room) || $('carCurrentScreen')?.textContent === 'BOSS-RENNEN';
    const resume = $('carResumeButton'); if (resume) resume.disabled = !paused;
    const pauseNewRun = $('carPausedNewRunButton'); if (pauseNewRun) pauseNewRun.disabled = Boolean(room);

    const vehicleShop = $('carVehicleShop');
    if (vehicleShop) {
      const key = JSON.stringify([profile.coins, profile.unlocked, profile.selected]);
      if (vehicleShop.dataset.renderKey !== key) {
        vehicleShop.dataset.renderKey = key; vehicleShop.replaceChildren();
        Object.keys(CARS).filter(id => Number.isFinite(CARS[id].price)).forEach(id => {
          const car = CARS[id], owned = profile.unlocked.includes(id);
          const card = document.createElement('article'); card.className = 'carVehicleOffer';
          const art = document.createElement('canvas'); art.width = 300; art.height = 112; art.className = 'carGaragePreview'; drawCarPreview(art, car, id);
          const title = document.createElement('strong'); title.textContent = car.name;
          const detail = document.createElement('small'); detail.textContent = owned ? 'Freigeschaltet' : `🪙 ${car.price.toLocaleString('de-DE')}`;
          const button = document.createElement('button'); button.type = 'button'; button.className = owned ? 'secondary' : 'primary';
          button.textContent = owned ? (profile.selected === id ? 'Ausgewählt' : 'In Garage wählen') : 'Fahrzeug kaufen';
          button.disabled = !owned && profile.coins < car.price;
          button.addEventListener('click', () => owned ? chooseCar(id) : buyVehicle(id));
          card.append(art, title, detail, button); vehicleShop.append(card);
        });
      }
    }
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
          const meta = document.createElement('small'); meta.textContent = profile.selected === id ? 'Ausgewählt' : (unlocked ? 'Auswählen' : Number.isFinite(car.price) ? `Shop · ${car.price} Coins` : 'In Kiste finden');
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
      const showcaseKey = JSON.stringify([profile.selected, currentUpgrades(), profile.character, showcaseYaw]);
      if (showcase.dataset.renderKey !== showcaseKey) {
        showcase.dataset.renderKey = showcaseKey;
        drawCarPreview(showcase, selectedCar(), profile.selected, showcaseYaw);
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
    renderCharacterPreview(character);
    const characterControls = {
      carCharacterHead: 'head', carCharacterSkin: 'skin', carCharacterHair: 'hair', carCharacterHairStyle: 'hairStyle',
      carCharacterHat: 'hat', carCharacterJacket: 'jacket', carCharacterPants: 'pants',
      carCharacterShoes: 'shoes'
    };
    Object.entries(characterControls).forEach(([id, key]) => { const el = $(id); if (el && el.value !== character[key]) el.value = character[key]; });
    const visible = $('carCharacterVisible'); if (visible) visible.checked = character.visible !== false;

    const styleShop = $('carStyleShop');
    if (styleShop) {
      const styleKey = JSON.stringify([profile.coins, profile.ownedLooks || [], profile.character]);
      if (styleShop.dataset.renderKey !== styleKey) {
        styleShop.dataset.renderKey = styleKey;
        styleShop.replaceChildren();
        COSMETIC_LOOKS.forEach(look => {
          const owned = (profile.ownedLooks || []).includes(look.id);
          const button = document.createElement('button'); button.type = 'button'; button.className = 'carStyleLook' + (owned ? ' owned' : '');
          const art = document.createElement('span'); art.className = `carStyleLookArt look-${look.id}`; art.textContent = look.id === 'neon' ? '⚡' : look.id === 'mountain' ? '⛰️' : look.id === 'gold' ? '🏆' : '🌑';
          const info = document.createElement('span'); info.className = 'carStyleLookInfo';
          const title = document.createElement('strong'); title.textContent = look.title;
          const price = document.createElement('small'); price.textContent = owned ? 'Freigeschaltet · Anwenden' : `🪙 ${look.price.toLocaleString('de-DE')}`;
          info.append(title, price); button.append(art, info);
          button.disabled = !owned && profile.coins < look.price;
          button.addEventListener('click', () => {
            if (!owned) { if (profile.coins < look.price) return; profile.coins -= look.price; profile.ownedLooks ||= []; profile.ownedLooks.push(look.id); }
            profile.character = { ...CHARACTER_DEFAULTS, ...(profile.character || {}), ...look.character, visible: true };
            sound('upgrade'); saveProfile();
          });
          styleShop.append(button);
        });
      }
    }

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
    const valid = ['menu', 'play', 'race', 'boss', 'garage', 'shop'];
    if (!valid.includes(screen)) screen = 'menu';
    if (room && !['play', 'race'].includes(screen)) {
      tell('Renne zuerst verlassen.', 'error');
      return;
    }
    if (running && !['play', 'race', 'boss'].includes(screen)) pauseRun();
    const menu = $('carMainMenu'), nav = $('carGameNav');
    const stage = $('carGameStage'), status = $('carGameStatus'), workshop = $('carWorkshopSection'), raceSection = $('carRaceSection'), bossSection = $('carBossSection');
    if (menu) menu.hidden = screen !== 'menu';
    if (nav) nav.hidden = screen === 'menu';
    const header = $('carArcadeHeader'); if (header) header.hidden = true;
    if (stage) stage.hidden = !['play', 'race', 'boss'].includes(screen);
    if (status) { status.hidden = !['play', 'race', 'boss'].includes(screen); if (!['play', 'race', 'boss'].includes(screen)) status.textContent = ''; }
    if (raceSection) raceSection.hidden = screen !== 'race';
    if (bossSection) bossSection.hidden = screen !== 'boss' || running;
    if (workshop) workshop.hidden = !['garage', 'shop'].includes(screen);
    const shopGrid = workshop?.querySelector('.carShopGrid'); if (shopGrid) shopGrid.hidden = screen !== 'shop';
    const garageOnly = [workshop?.querySelector('.carSelectedLine'), $('carGarageShowcase')?.parentElement, $('carGarage'), workshop?.querySelector('.carUpgradeHeading'), $('carUpgrades'), $('carCharacterSection')];
    garageOnly.forEach(el => { if (el) el.hidden = screen !== 'garage'; });
    const wallet = workshop?.querySelector('.carWallet'); if (wallet) wallet.hidden = false;
    const workshopTitle = $('carWorkshopTitle'); if (workshopTitle) workshopTitle.textContent = screen === 'shop' ? '🎁 Shop' : '🚙 Garage';
    const currentScreen = $('carCurrentScreen'); if (currentScreen) currentScreen.textContent = ({ play: 'OPEN END', race: 'RENNEN', boss: 'BOSS-RENNEN', garage: 'GARAGE', shop: 'SHOP' })[screen] || 'HILL RIDER';
    const menuCoins = $('carMenuCoins'); if (menuCoins) menuCoins.textContent = profile.coins.toLocaleString('de-DE');
    const menuDiamonds = $('carMenuDiamonds'); if (menuDiamonds) menuDiamonds.textContent = profile.diamonds.toLocaleString('de-DE');
    if (screen === 'play') tell('');
    if (screen === 'race') tell('');
    if (screen === 'boss' && !running) tell('Wähle einen freigeschalteten Boss und starte das Rennen.');
    updateUi();
  }
  function bindUi() {
    document.querySelectorAll('[data-car-screen]').forEach(button => button.addEventListener('click', () => setCarScreen(button.dataset.carScreen)));
    bindPedal('carGas', value => { gas = value; if (value && !running && !room) startRun(); });
    bindPedal('carBrake', value => { brake = value; if (value && !running && !room) startRun(); });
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
    $('carBossStart')?.addEventListener('click', () => startBossRace($('carBossSelect')?.value || profile.bossUnlocked || 1));
    const showcase = $('carGarageShowcase');
    showcase?.addEventListener('pointerdown', event => { showcaseDragging = { id: event.pointerId, x: event.clientX, yaw: showcaseYaw }; try { showcase.setPointerCapture(event.pointerId); } catch {} });
    showcase?.addEventListener('pointermove', event => { if (!showcaseDragging || showcaseDragging.id !== event.pointerId) return; showcaseYaw = showcaseDragging.yaw + (event.clientX - showcaseDragging.x) * .012; showcase.dataset.renderKey = ''; drawCarPreview(showcase, selectedCar(), profile.selected, showcaseYaw); });
    const stopSpin = event => { if (showcaseDragging?.id === event.pointerId) showcaseDragging = null; };
    showcase?.addEventListener('pointerup', stopSpin); showcase?.addEventListener('pointercancel', stopSpin);
    const avatar = $('carCharacterShowcase3d');
    avatar?.addEventListener('pointerdown', event => { avatarDragging = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw: avatarYaw, pitch: avatarPitch }; try { avatar.setPointerCapture(event.pointerId); } catch {} event.preventDefault(); });
    avatar?.addEventListener('pointermove', event => {
      if (!avatarDragging || avatarDragging.id !== event.pointerId) return;
      avatarYaw = avatarDragging.yaw + (event.clientX - avatarDragging.x) * .75;
      avatarPitch = Math.max(-65, Math.min(65, avatarDragging.pitch - (event.clientY - avatarDragging.y) * .7));
      updateAvatarPreviewRotation();
    });
    const stopAvatar = event => { if (avatarDragging?.id === event.pointerId) avatarDragging = null; };
    avatar?.addEventListener('pointerup', stopAvatar); avatar?.addEventListener('pointercancel', stopAvatar);
    $('carCharacterViewReset')?.addEventListener('click', () => { avatarYaw = -12; avatarPitch = -4; updateAvatarPreviewRotation(); });
    document.querySelectorAll('[data-avatar-view]').forEach(button => button.addEventListener('click', () => {
      const views = { front: [-12,-4], back: [168,-4], left: [-90,-4], right: [90,-4], top: [-12,-62], bottom: [-12,58] };
      const view = views[button.dataset.avatarView]; if (!view) return;
      avatarYaw = view[0]; avatarPitch = view[1]; updateAvatarPreviewRotation();
      document.querySelectorAll('[data-avatar-view]').forEach(item => item.classList.toggle('active', item === button));
    }));
    $('carRaceShare')?.addEventListener('click', shareRoom);
    document.addEventListener('keydown', event => {
      const stage = $('carGameStage');
      if (!active || !stage || stage.hidden) return;
      if (event.key === 'ArrowRight') gas = true;
      if (event.key === 'ArrowLeft' && !brake) { brake = true; sound('brake'); }
    });
    document.addEventListener('keyup', event => {
      if (event.key === 'ArrowRight') gas = false;
      if (event.key === 'ArrowLeft') brake = false;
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
    window.addEventListener('blur', () => { gas = false; brake = false; $('carGas')?.classList.remove('isPressed'); $('carBrake')?.classList.remove('isPressed'); saveProfile(); });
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
    // More frequent small snapshots keep both players' ghost positions smooth.
    // Simulation and rendering stay local and never wait for these requests.
    roomPoll = window.setInterval(pollRoom, 160);
    publishTimer = window.setInterval(publishPosition, 180);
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
    raceFinished = true; running = false; paused = false; gas = false; brake = false;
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
