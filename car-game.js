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
  const OBSTACLE_GAP_M = 100;
  const FEATURE_GAP_M = 315;
  const LOOP_RADIUS_PX = 168;
  // The stunt occupies one projected diameter in the scrolling world.
  // The car's vertical arc is computed separately so displayed metres stay tied to visible travel.
  const LOOP_SPAN_M = (Math.PI * 2 * LOOP_RADIUS_PX) / PX_PER_METER;
  const LOOP_BODY_RADIUS = LOOP_RADIUS_PX / 2;
  const speedToKmh = value => Math.round((Number(value) || 0) * 3.6 * DISTANCE_SCALE);
  const CARS = {
    jeep: { name: 'Jeep · Starter', rarity: 'Starter', color: '#3478a8', maxSpeed: 26, accel: 1.0, grip: 1.0, stability: 1.0, shape: 'jeep' },
    bmw: { name: 'BMW', rarity: 'Gewöhnlich', color: '#263d65', maxSpeed: 28, accel: 1.06, grip: 1.02, stability: 1.02, shape: 'sedan' },
    porsche: { name: 'Porsche', rarity: 'Selten', color: '#d8ad34', maxSpeed: 31, accel: 1.14, grip: 1.12, stability: .98, shape: 'coupe' },
    lambo: { name: 'Lamborghini', rarity: 'Episch', color: '#8bbf35', maxSpeed: 34, accel: 1.22, grip: .92, stability: .88, shape: 'super' },
    bugatti: { name: 'Bugatti', rarity: 'Legendär', color: '#3265d5', maxSpeed: 37, accel: 1.25, grip: 1.16, stability: 1.08, shape: 'hyper' }
  };
  const UPGRADE_INFO = {
    speed: { title: 'Motorleistung', desc: 'Pro Stufe ca. +1,2 km/h Höchsttempo und stärkere Beschleunigung.', base: 6 },
    stability: { title: 'Balance', desc: 'Weniger Wackeln und bessere Kontrolle in der Luft.', base: 5 },
    tank: { title: 'Tank', desc: 'Mehr Kraftstoff und längere Fahrten.', base: 5 },
    suspension: { title: 'Federung', desc: 'Weichere Landungen, mehr Federweg und weniger Aufprallschaden.', base: 5 }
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
  let profile = loadProfile();
  let run = freshRun();

  function loadProfile() {
    const defaults = { coins: 0, diamonds: 0, totalMeters: 0, stuntPoints: 0, stunts: 0, upgrades: { speed: 0, stability: 0, tank: 0, suspension: 0 }, unlocked: ['jeep'], selected: 'jeep', wins: 0, runs: 0 };
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return defaults;
      const result = { ...defaults, ...saved, upgrades: { ...defaults.upgrades, ...(saved.upgrades || {}) }, unlocked: Array.isArray(saved.unlocked) ? saved.unlocked.filter(id => CARS[id]) : ['jeep'] };
      if (!result.unlocked.includes('jeep')) result.unlocked.unshift('jeep');
      if (!CARS[result.selected] || !result.unlocked.includes(result.selected)) result.selected = 'jeep';
      ['coins', 'diamonds', 'totalMeters', 'stuntPoints', 'stunts', 'wins', 'runs'].forEach(key => result[key] = Math.max(0, Number(result[key]) || 0));
      Object.keys(result.upgrades).forEach(key => result.upgrades[key] = Math.max(0, Math.min(MAX_UPGRADE_LEVEL, Math.floor(Number(result.upgrades[key]) || 0))));
      return result;
    } catch { return defaults; }
  }
  function saveProfile() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(profile)); }
    catch (error) { console.warn('Auto-Spielstand konnte nicht gespeichert werden:', error); }
    updateUi();
  }
  function freshRun() {
    return { meters: 0, speed: 0, bodyY: null, velocityY: 0, angle: 0, angularVelocity: 0, wheelAngle: 0, fuel: maxFuel(), collected: new Set(), obstaclesHit: new Set(), obstacleDynamics: new Map(), featuresDone: new Set(), seed: 1, crash: false, airborne: false, airTime: 0, loop: null, gap: null, failedStunt: null, stuntFlash: 0, lastStunt: '–', nextDiamondAt: 1000, lastMeters: 0 };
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
    const broad = Math.sin(x * .010 * WORLD_SCALE_RATIO + phase) * 28;
    const medium = Math.sin(x * .026 * WORLD_SCALE_RATIO + phase * 2.4) * 13;
    const short = Math.sin(x * .061 * WORLD_SCALE_RATIO + phase * 4.2) * 5;
    const ridge = Math.sin(x * .0034 * WORLD_SCALE_RATIO + phase * .6) * 19;
    return 500 + broad * 1.1 + medium * 1.08 + short * .9 + ridge;
  }
  function deterministic(index, salt = 0) {
    const n = Math.sin((index + 1) * 127.1 + (salt + 1) * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function difficultyAt(meters = run.meters) {
    // The endless free-drive mode ramps up gradually; online races keep the original pattern.
    return room ? 0 : Math.min(1.35, Math.max(0, Number(meters) || 0) / 1900);
  }
  function featureAt(index) {
    const difficulty = difficultyAt(235 + index * FEATURE_GAP_M);
    const kinds = room ? ['bridge', 'ramp', 'loop'] : ['bridge', 'ramp', 'loop', 'gap', 'doubleRamp'];
    const pick = Math.floor(deterministic(index, run.seed + 91) * kinds.length);
    const type = kinds[pick];
    const requiredSpeed = (type === 'loop' ? 18.2 : 13.8) + deterministic(index, run.seed + 95) * (type === 'loop' ? 3.2 : 2.4) + difficulty * (type === 'loop' ? 2.4 : 1.8);
    return { id: `feature-${index}`, index, x: 235 + index * FEATURE_GAP_M + deterministic(index, run.seed + 92) * 30, type, requiredSpeed, gapWidthM: 7.3 + difficulty * 1.4 };
  }
  function obstacleAt(index) {
    const x = 68 + index * OBSTACLE_GAP_M + deterministic(index, run.seed) * 20;
    const kind = deterministic(index, run.seed + 8);
    const difficulty = difficultyAt(x);
    let type = room
      ? (kind > .72 ? 'tree' : kind > .34 ? 'rock' : 'log')
      : (kind > .82 ? 'tree' : kind > .58 ? 'rock' : kind > .42 ? 'log' : kind > .28 ? 'barrel' : kind > .16 ? 'tire' : 'mud');
    if (!room && difficulty > .55 && deterministic(index, run.seed + 38) > .62) type = 'stump';
    return { x, type, scale: .85 + deterministic(index, run.seed + 15) * .5 };
  }
  function isStaticStone(obstacle) { return obstacle?.type === 'rock'; }
  function trackSurfaceY(meters, seed = run.seed) {
    const base = terrainY(meters, seed);
    const around = Math.floor((meters - 235) / FEATURE_GAP_M);
    for (let i = Math.max(0, around - 1); i <= around + 1; i++) {
      const feature = featureAt(i);
      if (feature.type !== 'bridge') continue;
      const span = 18.2;
      const t = (meters - (feature.x - span / 2)) / span;
      if (t >= 0 && t <= 1) return base - Math.sin(Math.PI * t) * 66;
    }
    return base;
  }
  function slopeAt(meters) {
    return (trackSurfaceY(meters + .8) - trackSurfaceY(meters - .8)) / (1.6 * PX_PER_METER);
  }
  function coinAt(index, part) {
    const groupX = 142 + index * COIN_GROUP_GAP_M;
    return { id: `${index}-${part}`, x: groupX + part * 8.5, yOffset: 112 + Math.sin(part * .8) * 13 };
  }
  function selectedCar() { return CARS[profile.selected] || CARS.jeep; }
  function maxFuel() { return 100 + profile.upgrades.tank * 8; }
  function maxSpeed() { return (selectedCar().maxSpeed + profile.upgrades.speed * .9); }
  function upgradeCost(type) {
    const level = profile.upgrades[type] || 0;
    const base = UPGRADE_INFO[type]?.base || 200;
    return Math.round(base + level * .08 + level * level * .00045);
  }
  function buyUpgrade(type) {
    if (!UPGRADE_INFO[type]) return;
    const level = profile.upgrades[type] || 0;
    const cost = upgradeCost(type);
    if (level >= MAX_UPGRADE_LEVEL) { tell(`Dieses Upgrade ist bereits auf der Maximalstufe ${MAX_UPGRADE_LEVEL}.`, 'error'); return; }
    if (profile.coins < cost) { tell(`Du brauchst ${cost.toLocaleString('de-DE')} Coins für dieses Upgrade.`, 'error'); return; }
    profile.coins -= cost; profile.upgrades[type] = level + 1;
    saveProfile(); sound('upgrade'); tell(`${UPGRADE_INFO[type].title} auf Stufe ${level + 1} verbessert.`, 'success');
  }
  function chooseCar(id) {
    if (!profile.unlocked.includes(id) || !CARS[id]) return;
    profile.selected = id;
    saveProfile(); sound('carSelect'); tell(`${CARS[id].name} ist ausgewählt.`, 'success');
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
    tell(room ? 'Rennen läuft! Der andere Wagen wird durchsichtig angezeigt.' : 'Fahrt gestartet. Sammle Coins und erreiche alle 1.000 Meter einen Diamanten.', 'success');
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
    tell('Weiter geht’s! Halte GAS gedrückt.'); updateUi();
  }
  function endRun(reason) {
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
    const before = Math.floor(profile.totalMeters / 1000);
    profile.totalMeters += delta;
    const after = Math.floor(profile.totalMeters / 1000);
    if (after > before) {
      profile.diamonds += after - before;
      run.nextDiamondAt += (after - before) * 1000;
      sound('diamond');
      tell(`Diamant erhalten! Insgesamt ${profile.diamonds} Diamant(e). Öffne damit eine Auto-Kiste.`, 'success');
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

  function stepPhysics(dt) {
    if (!running) return;
    const wasAirborne = Boolean(run.airborne);
    const car = selectedCar();
    const terrainSlope = slopeAt(run.meters);
    const throttle = gas ? 1 : 0;
    const braking = brake ? 1 : 0;
    const max = maxSpeed();
    const stabilityLevel = profile.upgrades.stability || 0;
    const suspensionLevel = profile.upgrades.suspension || 0;
    const stability = Math.min(.7, stabilityLevel * .055) + (car.stability - 1) * .22;
    const acceleration = (9.4 + profile.upgrades.speed * .48) * car.accel * (1 + Math.min(.22, stabilityLevel * .004));
    const drag = .12 + run.speed * .0105;
    run.speed += (throttle * acceleration - braking * (13 + stabilityLevel * .25) - drag - terrainSlope * run.speed * .46) * dt;
    run.speed = Math.max(0, Math.min(max, run.speed));
    const distance = run.speed * dt * DISTANCE_SCALE;
    const previousMeters = run.meters;
    run.meters += distance;
    advanceDistance(distance);
    run.fuel = Math.max(0, run.fuel - dt * (.13 + throttle * .30 + run.speed * .017));
    if (run.fuel <= 0) { endRun('Tank leer. Verbessere dein Tank-Upgrade oder starte eine neue Fahrt.'); return; }

    const rearGround = trackSurfaceY(run.meters - WHEEL_BASE_M / 2, run.seed);
    const frontGround = trackSurfaceY(run.meters + WHEEL_BASE_M / 2, run.seed);
    const groundY = (rearGround + frontGround) / 2;
    const targetY = groundY - 86;
    if (run.bodyY === null) run.bodyY = targetY + 18;
    const slopeAngle = Math.atan2(frontGround - rearGround, WHEEL_BASE_M * PX_PER_METER);

    // Special terrain events: wooden bridges, boost ramps and full animated loops.
    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = firstFeature; i < firstFeature + 4; i++) {
      const feature = featureAt(i);
      let triggerX = feature.x;
      if (feature.type === 'gap') triggerX = feature.x - feature.gapWidthM / 2;
      if (run.featuresDone.has(feature.id) || previousMeters > triggerX || run.meters < triggerX) continue;
      run.featuresDone.add(feature.id);
      if ((feature.type === 'ramp' || feature.type === 'doubleRamp') && run.speed > 13.5) {
        run.velocityY = -Math.min(250, 116 + run.speed * 3.6 - suspensionLevel * 1.0);
        run.airTime = 0; sound('jump');
      } else if (feature.type === 'gap') {
        const enoughSpeed = run.speed >= feature.requiredSpeed;
        run.gap = { startMeters: triggerX, endMeters: triggerX + feature.gapWidthM, progress: 0, targetY, requiredSpeed: feature.requiredSpeed, success: enoughSpeed, fallTimer: 0, height: 190 + difficultyAt(run.meters) * 28 };
        if (enoughSpeed) { run.velocityY = 0; sound('jump'); tell('KLIPPENSPRUNG! Halte das Gas – die Lücke ist nur mit genug Tempo zu schaffen.'); }
        else { sound('crash'); tell(`Zu langsam für den Klippensprung. Benötigt: ${speedToKmh(feature.requiredSpeed)} km/h.`, 'error'); }
      } else if (feature.type === 'loop') {
        const enoughSpeed = run.speed >= feature.requiredSpeed;
        run.loop = { progress: 0, featureX: feature.x, startMeters: run.meters, spanMeters: LOOP_SPAN_M, targetY, requiredSpeed: feature.requiredSpeed, success: enoughSpeed, peakY: targetY - LOOP_BODY_RADIUS * 2 };
        run.velocityY = 0;
        if (enoughSpeed) sound('loop');
        else { run.failedStunt = { timer: 0, reason: `Nicht genug Tempo für den Stunt. Erforderlich: ${speedToKmh(feature.requiredSpeed)} km/h.` }; sound('crash'); }
      } else if (feature.type === 'bridge') {
        run.velocityY -= Math.max(0, run.speed - 12) * .42;
        sound('bridge');
      }
    }

    if (run.loop) {
      // A stunt requires the driver to keep momentum. If the car slows down too far
      // while climbing or crossing the crest, it starts falling and the run is lost.
      if (!run.failedStunt && run.loop.progress < .92 && run.speed < run.loop.requiredSpeed * .82) {
        run.failedStunt = { timer: 0, reason: `Zu wenig Tempo im Looping. Halte mindestens ${speedToKmh(run.loop.requiredSpeed * .82)} km/h.` };
        sound('crash');
        tell('Zu langsam im Looping! Das Auto verliert den Halt …', 'error');
      }
      if (run.failedStunt) {
        run.failedStunt.timer += dt;
        const time = run.failedStunt.timer;
        run.speed = Math.max(0, run.speed - 15 * dt);
        if (time < .38) {
          const lift = time / .38;
          run.bodyY = targetY - 48 * lift;
          run.angle = -.48 * lift;
        } else {
          const fallTime = time - .38;
          run.bodyY = targetY - 48 + 310 * fallTime * fallTime;
          run.angle = Math.min(1.0, -.48 + fallTime * 2.7);
        }
        run.airborne = true;
        if (time >= 1.18) { const reason = run.failedStunt.reason; run.loop = null; endRun(`${reason} Du bist am Looping gescheitert – Fahrt verloren.`); return; }
      } else {
        const previousBodyY = run.bodyY;
        const phase = Math.max(0, Math.min(1, (run.meters - run.loop.startMeters) / run.loop.spanMeters));
        run.loop.progress = phase;
        // Complete 360-degree path: the car enters at the bottom, climbs the right
        // side, travels upside-down across the top, descends the left/back side and
        // returns to the exit at the bottom. The ring itself is drawn separately.
        const theta = Math.PI / 2 - Math.PI * 2 * phase;
        run.bodyY = run.loop.targetY - LOOP_BODY_RADIUS + LOOP_BODY_RADIUS * Math.sin(theta);
        run.velocityY = (run.bodyY - previousBodyY) / Math.max(.001, dt);
        run.angle = theta - Math.PI / 2;
        run.angularVelocity = 0;
        run.airborne = phase > .02 && phase < .98;
        if (phase >= 1) {
          const rating = run.speed >= run.loop.requiredSpeed + 3.8 && stability >= .28 ? 3 : run.speed >= run.loop.requiredSpeed + 1.4 ? 2 : 1;
          profile.stunts += 1; profile.stuntPoints += rating * 100;
          run.lastStunt = `${'★'.repeat(rating)}${'☆'.repeat(3-rating)} · +${rating * 100}`;
          run.loop = null; run.bodyY = targetY; run.velocityY = -Math.max(8, run.speed * .18); run.angle = .16; run.airborne = true; run.stuntFlash = 2.8;
          sound('land'); tell(`Stunt geschafft! Wertung ${rating}/3 Sterne · +${rating * 100} Stuntpunkte.`, 'success'); saveProfile();
        }
      }
    } else if (run.gap) {
      if (!run.gap.success) {
        run.gap.fallTimer += dt;
        run.bodyY = targetY + 28 + run.gap.fallTimer * run.gap.fallTimer * 420;
        run.angle = Math.min(1.1, .2 + run.gap.fallTimer * 2.4);
        run.airborne = true;
        run.speed = Math.max(0, run.speed - 12 * dt);
        if (run.gap.fallTimer > .82) { run.gap = null; endRun('Die Klippe war zu weit – du brauchst mehr Tempo für den Sprung.'); return; }
      } else {
        const previousBodyY = run.bodyY;
        const phase = Math.max(0, Math.min(1, (run.meters - run.gap.startMeters) / Math.max(.1, run.gap.endMeters - run.gap.startMeters)));
        run.gap.progress = phase;
        run.bodyY = targetY - Math.sin(Math.PI * phase) * run.gap.height;
        run.velocityY = (run.bodyY - previousBodyY) / Math.max(.001, dt);
        run.angle = Math.atan(-(Math.PI / 1.25) * Math.cos(Math.PI * phase));
        run.airborne = true;
        if (phase >= 1) {
          run.gap = null; run.bodyY = targetY - 5; run.velocityY = -Math.max(32, run.speed * 1.8); run.airTime = 0; run.stuntFlash = 1.7;
          profile.stuntPoints += 80; profile.stunts += 1; run.lastStunt = '★★☆ · +80'; sound('land');
          tell('Klippensprung geschafft! +80 Stuntpunkte.', 'success'); saveProfile();
        }
      }
    } else {
      // Terrain drops can launch the car. A damped spring, rather than a hard position
      // clamp, absorbs landing energy and gives the suspension visible follow-through.
      const fallingSlope = trackSurfaceY(run.meters + 3.2, run.seed) - trackSurfaceY(run.meters, run.seed);
      if (run.bodyY > targetY + 3 && fallingSlope > 8 && run.speed > 13 && run.velocityY > -10) {
        run.velocityY = -62 - run.speed * 1.15;
      }
      const springRest = targetY + 8;
      const penetration = Math.max(0, run.bodyY - springRest);
      const spring = 54 + suspensionLevel * 1.8;
      const damping = 10.2 + suspensionLevel * .46;
      let ay = 620;
      if (penetration > 0) ay -= penetration * spring + Math.max(0, run.velocityY) * damping;
      run.velocityY += ay * dt;
      run.bodyY += run.velocityY * dt;
      // Wheel-ground contact limits suspension travel, but returns impact energy as a
      // damped rebound instead of freezing the car at an arbitrary Y coordinate.
      const maxBodyY = groundY - 75 + 28;
      if (run.bodyY > maxBodyY) {
        const excess = run.bodyY - maxBodyY;
        run.bodyY = maxBodyY;
        if (run.velocityY > 0) run.velocityY = -Math.min(260, run.velocityY * (0.32 + Math.min(.22, suspensionLevel * .008)) + excess * 3.2);
      }
      run.airborne = run.bodyY < targetY + 1;
      if (run.airborne) run.airTime += dt;
      if (!wasAirborne && run.airborne && run.speed > 6) sound('jump');
      else if (wasAirborne && !run.airborne) {
        sound('land');
        if (run.airTime > .55) {
          const rating = run.airTime > 1.7 ? 3 : run.airTime > 1.05 ? 2 : 1;
          profile.stunts += 1; profile.stuntPoints += rating * 25; run.stuntFlash = 2.2;
          run.lastStunt = `${'★'.repeat(rating)}${'☆'.repeat(3-rating)} · +${rating * 25}`;
        }
        run.airTime = 0;
      }
      const angleTarget = Math.max(-.78, Math.min(.78, slopeAngle * (1.08 - stability) + (throttle ? -.028 : 0) + (braking ? .05 : 0)));
      run.angularVelocity += ((angleTarget - run.angle) * (7.2 + suspensionLevel * .46) - run.angularVelocity * (3.7 + stabilityLevel * .74)) * dt;
      run.angle += run.angularVelocity * dt;
    }
    run.wheelAngle += run.speed * dt * .82;
    run.stuntFlash = Math.max(0, (run.stuntFlash || 0) - dt);
    updateObstacleDynamics(dt);

    // Rocks, logs and trees are physical objects: they launch, roll or topple on contact.
    const obstacleIndex = Math.floor((run.meters - 68) / OBSTACLE_GAP_M);
    for (let i = Math.max(0, obstacleIndex - 1); i <= obstacleIndex + 1; i++) {
      if (i < 0 || run.obstaclesHit.has(i)) continue;
      const obstacle = obstacleAt(i);
      const isStone = obstacle.type === 'rock';
      const frontPrevious = previousMeters + WHEEL_BASE_M * .52;
      const frontCurrent = run.meters + WHEEL_BASE_M * .52;
      const contacted = isStone
        ? (frontPrevious <= obstacle.x && frontCurrent >= obstacle.x) || Math.abs(frontCurrent - obstacle.x) < Math.max(.22, distance * .65)
        : Math.abs(run.meters - obstacle.x) < Math.max(.55, distance * .9);
      if (contacted) {
        const obstacleGround = trackSurfaceY(obstacle.x, run.seed);
        const obstacleHeight = obstacle.type === 'tree' ? 100 : obstacle.type === 'rock' ? 34 : obstacle.type === 'log' ? 14 : obstacle.type === 'barrel' ? 31 : obstacle.type === 'tire' ? 22 : obstacle.type === 'stump' ? 28 : 2;
        const carBottom = run.bodyY + 75;
        if (carBottom < obstacleGround - obstacleHeight - 7) continue; // jump cleanly over it
        run.obstaclesHit.add(i);
        if (isStone) {
          // The rock is part of the ground: it never gets a physics offset or rolls away.
          sound('bump');
          run.speed *= Math.max(.91, .97 - suspensionLevel * .002);
          run.velocityY = -Math.min(230, 112 + run.speed * 3.3 + suspensionLevel * 1.5);
          run.bodyY -= 7; run.airTime = 0; run.airborne = true;
          run.angularVelocity -= .18;
          continue;
        }
        if (obstacle.type === 'mud') {
          sound('bump'); run.speed *= .78; run.velocityY -= 8; continue;
        }
        sound('bump');
        const object = { offsetX: 0, offsetY: 0, vx: (obstacle.type === 'tree' ? 1.5 : 2.0) + run.speed * .12, vy: obstacle.type === 'tree' ? -48 : obstacle.type === 'barrel' ? -88 : -72, rotation: 0, spin: obstacle.type === 'tree' ? .92 : 1.55, settled: false };
        run.obstacleDynamics.set(i, object);
        if (obstacle.type === 'tree') sound('treeFall');
        const severity = Math.max(.62, .91 - suspensionLevel * .019);
        run.speed *= severity;
        const wobble = (deterministic(i, run.seed + 30) - .5) * (1.05 - Math.min(.7, stabilityLevel * .055));
        run.angularVelocity += wobble;
        run.velocityY -= Math.max(0, run.speed * .27 - suspensionLevel * .8);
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

    const wheelGroundPenetration = run.bodyY + 75 - groundY;
    if (!run.loop && (Math.abs(run.angle) > 1.45 || wheelGroundPenetration > 42)) {
      run.crash = true; run.speed = 0; endRun('Auto umgekippt! Balance und Federung helfen dir bei der Kontrolle und bei Landungen.');
    }
    if (room && room.status === 'playing' && run.meters >= 1000 && !raceFinished) finishRace();
  }

  function drawBackground(w, h) {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#58b7f4'); sky.addColorStop(.42, '#b9e8ff'); sky.addColorStop(.76, '#eff8d7'); sky.addColorStop(1, '#d6e8ac');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    const sun = ctx.createRadialGradient(1130, 112, 8, 1130, 112, 100);
    sun.addColorStop(0, 'rgba(255,251,211,.95)'); sun.addColorStop(1, 'rgba(255,229,153,0)');
    ctx.fillStyle = sun; ctx.beginPath(); ctx.arc(1130, 112, 100, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff2bc'; ctx.beginPath(); ctx.arc(1130, 112, 42, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 7; i++) {
      const x = ((i * 250 - (run.meters * 1.05) % 250) + 1650) % 1650 - 100;
      const y = 90 + (i % 3) * 42;
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.beginPath(); ctx.ellipse(x, y, 42, 13, 0, 0, Math.PI * 2); ctx.ellipse(x + 27, y - 7, 30, 17, 0, 0, Math.PI * 2); ctx.ellipse(x + 59, y + 2, 36, 12, 0, 0, Math.PI * 2); ctx.fill();
    }
    // Layered distant ridges with atmospheric depth.
    for (let layer = 0; layer < 3; layer++) {
      const shift = (run.meters * [.34, .58, .92][layer]) % 620;
      ctx.fillStyle = ['#d3e6e5', '#a8c9bd', '#7da993'][layer];
      ctx.beginPath(); ctx.moveTo(0, 450);
      for (let x = -620; x <= 2060; x += 28) {
        const world = x + shift;
        const peak = 310 + Math.sin(world * .004 + layer * 1.8) * (38 + layer * 9) + Math.sin(world * .012) * 18;
        ctx.lineTo(x, peak);
      }
      ctx.lineTo(w, 560); ctx.lineTo(0, 560); ctx.closePath(); ctx.fill();
    }
    // A layered modern alpine forest adds parallax depth between the ridges and road.
    const forestShift = (run.meters * PX_PER_METER * .19) % 66;
    for (let i = -2; i < 28; i++) {
      const x = i * 66 - forestShift;
      const base = 493 + Math.sin(i * 1.73) * 13;
      const scale = .56 + ((i * 13 % 7 + 7) % 7) * .055;
      ctx.fillStyle = i % 2 ? 'rgba(51,112,88,.43)' : 'rgba(37,94,76,.50)';
      ctx.beginPath(); ctx.moveTo(x, base - 88 * scale); ctx.lineTo(x - 25 * scale, base - 34 * scale); ctx.lineTo(x - 12 * scale, base - 38 * scale); ctx.lineTo(x - 31 * scale, base - 3 * scale); ctx.lineTo(x + 31 * scale, base - 3 * scale); ctx.lineTo(x + 12 * scale, base - 38 * scale); ctx.lineTo(x + 25 * scale, base - 34 * scale); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(130,174,113,.18)'; ctx.beginPath(); ctx.moveTo(x - 7 * scale, base - 69 * scale); ctx.lineTo(x - 20 * scale, base - 34 * scale); ctx.lineTo(x + 1 * scale, base - 36 * scale); ctx.closePath(); ctx.fill();
    }
    // Light shafts and soft horizon haze.
    const haze = ctx.createLinearGradient(0, 330, 0, 570);
    haze.addColorStop(0, 'rgba(242,255,235,0)'); haze.addColorStop(1, 'rgba(245,255,220,.42)');
    ctx.fillStyle = haze; ctx.fillRect(0, 300, w, 270);
    // Modern, high-colour alpine background: distant snow caps, sunlight and depth fog.
    for (let i = 0; i < 6; i++) {
      const x = ((i * 310 - run.meters * PX_PER_METER * .12) % 2050 + 2050) % 2050 - 120;
      const peakY = 220 + (i % 3) * 34;
      ctx.fillStyle = 'rgba(250,255,255,.78)'; ctx.beginPath(); ctx.moveTo(x - 42, peakY + 32); ctx.lineTo(x, peakY - 28); ctx.lineTo(x + 42, peakY + 32); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(90,133,145,.16)'; ctx.beginPath(); ctx.moveTo(x, peakY - 28); ctx.lineTo(x + 42, peakY + 32); ctx.lineTo(x + 12, peakY + 19); ctx.closePath(); ctx.fill();
    }
    const glow = ctx.createLinearGradient(0, 370, 0, 620); glow.addColorStop(0, 'rgba(255,255,255,0)'); glow.addColorStop(1, 'rgba(255,241,188,.18)');
    ctx.fillStyle = glow; ctx.fillRect(0, 360, w, 260);
    // Distant sunlit rock shelves and meadow ribbons add a layered modern-game backdrop.
    const shelfShift = (run.meters * PX_PER_METER * .075) % 540;
    for (let i = -1; i < 5; i++) {
      const x = i * 540 - shelfShift + 130;
      ctx.fillStyle = 'rgba(99,123,111,.18)'; ctx.beginPath(); ctx.moveTo(x - 170, 422); ctx.quadraticCurveTo(x - 45, 354, x + 36, 410); ctx.quadraticCurveTo(x + 115, 448, x + 185, 396); ctx.lineTo(x + 210, 472); ctx.lineTo(x - 185, 472); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(237,249,217,.25)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 122, 423); ctx.quadraticCurveTo(x - 25, 378, x + 62, 417); ctx.stroke();
    }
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
    if (x < -230 || x > w + 230) return;
    const y = terrainY(feature.x, run.seed);
    ctx.save();
    if (feature.type === 'bridge') {
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#66462e'; ctx.lineWidth = 28; ctx.beginPath(); ctx.moveTo(x - 118, y - 4); ctx.quadraticCurveTo(x, y - 76, x + 118, y - 4); ctx.stroke();
      ctx.strokeStyle = '#b7834e'; ctx.lineWidth = 22; ctx.beginPath(); ctx.moveTo(x - 118, y - 7); ctx.quadraticCurveTo(x, y - 78, x + 118, y - 7); ctx.stroke();
      ctx.strokeStyle = '#e2b77a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 100, y - 18); ctx.quadraticCurveTo(x, y - 87, x + 100, y - 18); ctx.stroke();
      for (let i = -4; i <= 4; i++) { const bx = x + i * 25; const by = y - 16 - 60 * Math.max(0, 1 - Math.abs(i) / 5); ctx.strokeStyle = '#61452f'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(bx, by); ctx.lineTo(bx, by + 35); ctx.stroke(); }
      ctx.fillStyle = '#68482e'; ctx.fillRect(x - 113, y + 2, 226, 10);
      ctx.fillStyle = '#8bc68c'; ctx.beginPath(); ctx.ellipse(x, y + 33, 155, 22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff3d4'; ctx.font = '900 19px system-ui'; ctx.textAlign = 'center'; ctx.fillText('BRÜCKE', x, y - 106);
    } else if (feature.type === 'ramp' || feature.type === 'doubleRamp') {
      const rampHeight = feature.type === 'doubleRamp' ? 108 : 91;
      ctx.fillStyle = '#5e4030'; ctx.beginPath(); ctx.moveTo(x - 76, y + 2); ctx.lineTo(x + 67, y - rampHeight + 9); ctx.lineTo(x + 90, y - rampHeight + 9); ctx.lineTo(x - 43, y + 6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#bd8350'; ctx.beginPath(); ctx.moveTo(x - 76, y - 7); ctx.lineTo(x + 66, y - rampHeight); ctx.lineTo(x + 84, y - rampHeight); ctx.lineTo(x - 42, y - 2); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f6d69d'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 53, y - 16); ctx.lineTo(x + 64, y - rampHeight + 5); ctx.stroke();
      if (feature.type === 'doubleRamp') {
        ctx.fillStyle = '#5e4030'; ctx.beginPath(); ctx.moveTo(x + 96, y + 2); ctx.lineTo(x + 156, y - 55); ctx.lineTo(x + 174, y - 55); ctx.lineTo(x + 122, y + 7); ctx.closePath(); ctx.fill();
        ctx.fillStyle = '#d6a36b'; ctx.fillRect(x - 88, y - 10, 20, 12); ctx.fillRect(x + 88, y - 9, 20, 12);
      }
      ctx.fillStyle = '#fff6db'; ctx.font = '900 19px system-ui'; ctx.textAlign = 'center'; ctx.fillText(feature.type === 'doubleRamp' ? 'DOPPEL-JUMP' : 'MEGA-JUMP', x, y - rampHeight - 18);
    } else if (feature.type === 'gap') {
      const half = feature.gapWidthM * PX_PER_METER / 2;
      const pit = ctx.createLinearGradient(0, y + 4, 0, 720); pit.addColorStop(0, '#162c3b'); pit.addColorStop(.28, '#273e4d'); pit.addColorStop(1, '#07131c');
      ctx.fillStyle = pit; ctx.beginPath(); ctx.moveTo(x - half, y - 5); ctx.lineTo(x + half, y - 5); ctx.lineTo(x + half + 20, 720); ctx.lineTo(x - half - 20, 720); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#9b7952'; ctx.fillRect(x - half - 8, y - 8, 12, 31); ctx.fillRect(x + half - 4, y - 8, 12, 31);
      ctx.strokeStyle = '#d6b17c'; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(x - half - 6, y - 6); ctx.lineTo(x - half + 5, y + 9); ctx.moveTo(x + half - 5, y + 9); ctx.lineTo(x + half + 6, y - 6); ctx.stroke();
      ctx.fillStyle = 'rgba(10,31,45,.92)'; ctx.strokeStyle = '#f6d58a'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(x - 125, y - 102, 250, 42, 12); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff7de'; ctx.font = '1000 17px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`KLIPPE · MIN. ${speedToKmh(feature.requiredSpeed)} KM/H`, x, y - 75);
    } else {
      // Oversized stunt loop: the opening is wider than the full vehicle silhouette.
      const radius = LOOP_RADIUS_PX;
      // The loop's road surface is anchored to the terrain line. Canvas's positive
      // arc direction draws the upper half (left entry -> crest -> right/back descent).
      const centreY = y - radius;
      const ring = ctx.createLinearGradient(x - radius, centreY - radius, x + radius, centreY + radius);
      ring.addColorStop(0, '#f7d27b'); ring.addColorStop(.46, '#fff7d9'); ring.addColorStop(1, '#a85f2c');
      ctx.lineCap = 'round';
      // The closed circular track is visible as a real loop, not a raised bridge.
      ctx.strokeStyle = '#1d3443'; ctx.lineWidth = 48; ctx.beginPath(); ctx.arc(x, centreY, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#80502f'; ctx.lineWidth = 38; ctx.beginPath(); ctx.arc(x, centreY, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = ring; ctx.lineWidth = 28; ctx.beginPath(); ctx.arc(x, centreY, radius, 0, Math.PI * 2); ctx.stroke();
      // A brighter front/upper rail separates the climbing path from the hidden back side.
      ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(x, centreY, radius - 14, Math.PI + .12, -.12, false); ctx.stroke();
      // Inner dark rail makes the complete 360-degree path readable.
      ctx.strokeStyle = 'rgba(21,40,52,.72)'; ctx.lineWidth = 13; ctx.beginPath(); ctx.arc(x, centreY, radius - 1, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = '#c99b61'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(x - radius + 4, y - 4); ctx.lineTo(x + radius - 4, y - 4); ctx.stroke();
      // Structural columns reach down to the actual ground; the car exits on the
      // right-hand/back side rather than appearing to fall back toward the entrance.
      const supportY = y + 132;
      for (const side of [-1, 1]) {
        const sx = x + side * radius * .64;
        ctx.strokeStyle = '#514331'; ctx.lineWidth = 15; ctx.beginPath(); ctx.moveTo(sx, y - 2); ctx.lineTo(sx, supportY); ctx.stroke();
        ctx.strokeStyle = '#d7b17b'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(sx - 3, y + 1); ctx.lineTo(sx - 3, supportY - 2); ctx.stroke();
        ctx.fillStyle = '#62462f'; ctx.fillRect(sx - 25, supportY - 1, 50, 9);
      }
      // The road joins the loop at its bottom centre; no bridge-like side ramps.
      // The challenge sign is attached to the stunt object and gives a clear rating target.
      const signY = centreY - radius - 58;
      ctx.fillStyle = 'rgba(10,31,45,.92)'; ctx.strokeStyle = '#f6d58a'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(x - 148, signY, 296, 45, 13); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff7de'; ctx.font = '1000 15px system-ui'; ctx.textAlign = 'center'; ctx.shadowColor = 'rgba(23,39,50,.42)'; ctx.shadowBlur = 7;
      ctx.fillText(`LOOPING · MIN. ${speedToKmh(feature.requiredSpeed)} KM/H`, x, signY + 19);
      ctx.fillStyle = '#ffd76d'; ctx.font = '1000 16px system-ui'; ctx.fillText('★  ★  ★  ·  3-STERNE-STUNT', x, signY + 37); ctx.shadowBlur = 0;
      for (let stripe = -3; stripe <= 3; stripe++) { ctx.fillStyle = stripe % 2 ? '#f5e1b4' : '#263b4a'; ctx.fillRect(x + stripe * 22 - 4, centreY - radius - 3, 8, 24); }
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
    ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed);
      if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 30, h + 30); ctx.lineTo(-30, h + 30); ctx.closePath();
    const grass = ctx.createLinearGradient(0, 430, 0, h); grass.addColorStop(0, '#72b95c'); grass.addColorStop(.28, '#438c4f'); grass.addColorStop(1, '#24553a');
    ctx.fillStyle = grass; ctx.fill();
    // Soil road with layered edge and center markings.
    ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) { const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed); if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.strokeStyle = '#4e3b2c'; ctx.lineWidth = 34; ctx.stroke();
    ctx.strokeStyle = '#a77b4e'; ctx.lineWidth = 25; ctx.stroke();
    ctx.strokeStyle = '#d7b17b'; ctx.lineWidth = 2.5; ctx.setLineDash([17, 18]); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#8fbd62'; ctx.lineWidth = 4; ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) { const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = trackSurfaceY(m, run.seed) + 18; if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
    // Cut a visible canyon out of the road so a jump really crosses empty space.
    const gapFirst = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = gapFirst; i < gapFirst + 6; i++) {
      const feature = featureAt(i); if (feature.type !== 'gap') continue;
      const half = feature.gapWidthM * PX_PER_METER / 2;
      const left = VIEW_CAR_X + (feature.x - half / PX_PER_METER - run.meters) * PX_PER_METER;
      const right = VIEW_CAR_X + (feature.x + half / PX_PER_METER - run.meters) * PX_PER_METER;
      if (right < -30 || left > w + 30) continue;
      const ly = trackSurfaceY(feature.x - feature.gapWidthM / 2, run.seed), ry = trackSurfaceY(feature.x + feature.gapWidthM / 2, run.seed);
      const pit = ctx.createLinearGradient(0, Math.min(ly, ry), 0, h); pit.addColorStop(0, '#112736'); pit.addColorStop(.45, '#263c4a'); pit.addColorStop(1, '#08151e');
      ctx.fillStyle = pit; ctx.beginPath(); ctx.moveTo(left, ly - 4); ctx.lineTo(right, ry - 4); ctx.lineTo(right + 18, h); ctx.lineTo(left - 18, h); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#d5a66c'; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(left - 3, ly - 4); ctx.lineTo(left + 3, ly + 14); ctx.moveTo(right - 3, ry + 14); ctx.lineTo(right + 3, ry - 4); ctx.stroke();
    }
    // Background trees create an actual landscape, while small grass blades provide motion parallax.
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
    // Scenic objects on the road: stones, fallen logs, standing trees that fall after contact.
    const first = Math.max(0, Math.floor((run.meters - 68) / OBSTACLE_GAP_M) - 1);
    for (let i = first; i < first + 12; i++) {
      const obstacle = obstacleAt(i), dynamics = run.obstacleDynamics?.get(i), x = VIEW_CAR_X + (obstacle.x - run.meters + (dynamics?.offsetX || 0)) * PX_PER_METER;
      if (x < -100 || x > w + 100) continue;
      const y = trackSurfaceY(obstacle.x, run.seed) + (isStaticStone(obstacle) ? 5 : (dynamics?.offsetY || 0)), size = obstacle.scale;
      ctx.save(); ctx.translate(x, y); if (!isStaticStone(obstacle)) ctx.rotate(dynamics?.rotation || 0);
      if (obstacle.type === 'rock') {
        // Buried lower edge: this stone is fixed to the track and cannot roll away.
        const rock = ctx.createLinearGradient(-20, -40, 18, 8); rock.addColorStop(0, '#e1e7e8'); rock.addColorStop(.42, '#8a9ba1'); rock.addColorStop(1, '#45545b');
        ctx.fillStyle = rock; ctx.strokeStyle = '#35474d'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-25 * size, 8); ctx.lineTo(-22 * size, -21 * size); ctx.lineTo(-8 * size, -39 * size); ctx.lineTo(17 * size, -34 * size); ctx.lineTo(28 * size, -10 * size); ctx.lineTo(23 * size, 9); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.52)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(-13, -23); ctx.lineTo(-4, -32); ctx.stroke();
      } else if (obstacle.type === 'tree') {
        drawTree(0, -4, 1.12 * size, false, i);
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
    }
    // Bridges, launch ramps and loop structures appear as large set pieces.
    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / FEATURE_GAP_M) - 1);
    for (let i = firstFeature; i < firstFeature + 6; i++) drawFeature(featureAt(i), w);
    // Five shiny coins per group.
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
    // A real, glowing diamond is visible at the next 1,000-metre reward marker.
    const diamondX = VIEW_CAR_X + (run.nextDiamondAt - run.meters) * PX_PER_METER;
    if (diamondX > -40 && diamondX < w + 40) drawGem(diamondX, terrainY(run.nextDiamondAt, run.seed) - 128, 22);
    // The online finish gate is a large checkered arch at exactly 1,000 m.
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
  function drawWheel(x, y) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(run.wheelAngle);
    const tire = ctx.createRadialGradient(-5, -6, 3, 0, 0, 24);
    tire.addColorStop(0, '#65717a'); tire.addColorStop(.38, '#323c43'); tire.addColorStop(.82, '#111920'); tire.addColorStop(1, '#05090d');
    ctx.fillStyle = tire; ctx.beginPath(); ctx.arc(0, 0, 23, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#090f14'; ctx.lineWidth = 3; ctx.stroke();
    // Realistic raised tread blocks.
    ctx.strokeStyle = '#87939a'; ctx.lineWidth = 2.5;
    for (let i = 0; i < 12; i++) { ctx.rotate(Math.PI / 6); ctx.beginPath(); ctx.moveTo(0, -19); ctx.lineTo(0, -22); ctx.stroke(); }
    const rim = ctx.createRadialGradient(-4, -5, 2, 0, 0, 15);
    rim.addColorStop(0, '#f4f7f8'); rim.addColorStop(.38, '#aebbc4'); rim.addColorStop(1, '#4b5c68');
    ctx.fillStyle = rim; ctx.beginPath(); ctx.arc(0, 0, 14, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#dce4e8'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#5c6e7c';
    for (let i = 0; i < 8; i++) { ctx.rotate(Math.PI / 4); ctx.beginPath(); ctx.roundRect(-1.5, -11, 3, 8, 1); ctx.fill(); }
    ctx.fillStyle = '#273744'; ctx.beginPath(); ctx.arc(0, 0, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#dbe5e9'; ctx.beginPath(); ctx.arc(-1.2, -1.5, 2, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawCar(x, y, angle, car, ghost = false) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle); ctx.scale(1.42, 1.42);
    if (ghost) ctx.globalAlpha = .32;
    const color = car.color;
    const dark = '#152531';
    // Soft ground shadow and visible suspension arms.
    ctx.fillStyle = 'rgba(9,22,29,.28)'; ctx.beginPath(); ctx.ellipse(0, 38, 82, 13, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#293a43'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(-42, 10); ctx.lineTo(-38, 30); ctx.moveTo(42, 10); ctx.lineTo(40, 30); ctx.stroke();
    ctx.strokeStyle = '#a9b5b8'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-42, 15); ctx.lineTo(-36, 27); ctx.moveTo(42, 15); ctx.lineTo(37, 27); ctx.stroke();
    drawWheel(-41, 30); drawWheel(41, 30);

    const bodyGradient = ctx.createLinearGradient(0, -48, 0, 26);
    bodyGradient.addColorStop(0, '#f8ffff'); bodyGradient.addColorStop(.09, color); bodyGradient.addColorStop(.38, color); bodyGradient.addColorStop(.72, shadeColor(color, -28)); bodyGradient.addColorStop(1, '#101a22');
    ctx.fillStyle = bodyGradient; ctx.strokeStyle = '#172832'; ctx.lineWidth = 3.2;
    ctx.beginPath();
    if (car.shape === 'jeep') {
      ctx.moveTo(-75, 15); ctx.quadraticCurveTo(-75, -1, -62, -12); ctx.lineTo(-48, -17); ctx.lineTo(-41, -48); ctx.quadraticCurveTo(-37, -54, -27, -54); ctx.lineTo(27, -54); ctx.quadraticCurveTo(39, -52, 43, -40); ctx.lineTo(53, -20); ctx.lineTo(69, -14); ctx.quadraticCurveTo(78, -8, 78, 8); ctx.lineTo(73, 21); ctx.lineTo(57, 25); ctx.lineTo(-58, 25); ctx.closePath();
    } else if (car.shape === 'sedan') {
      ctx.moveTo(-77, 14); ctx.quadraticCurveTo(-74, -3, -58, -10); ctx.lineTo(-43, -14); ctx.lineTo(-26, -42); ctx.quadraticCurveTo(-19, -48, -5, -48); ctx.lineTo(25, -46); ctx.quadraticCurveTo(38, -43, 48, -24); ctx.lineTo(60, -16); ctx.lineTo(76, -10); ctx.quadraticCurveTo(82, -4, 80, 13); ctx.lineTo(72, 22); ctx.lineTo(-65, 22); ctx.closePath();
    } else if (car.shape === 'coupe') {
      ctx.moveTo(-78, 14); ctx.quadraticCurveTo(-72, -3, -54, -10); ctx.lineTo(-34, -17); ctx.lineTo(-12, -43); ctx.quadraticCurveTo(0, -48, 21, -43); ctx.lineTo(45, -20); ctx.lineTo(63, -13); ctx.quadraticCurveTo(81, -7, 81, 11); ctx.lineTo(70, 22); ctx.lineTo(-65, 22); ctx.closePath();
    } else {
      ctx.moveTo(-80, 13); ctx.quadraticCurveTo(-72, -4, -53, -11); ctx.lineTo(-31, -15); ctx.lineTo(-12, -35); ctx.quadraticCurveTo(0, -42, 28, -38); ctx.lineTo(52, -18); ctx.lineTo(70, -13); ctx.quadraticCurveTo(83, -7, 82, 12); ctx.lineTo(70, 21); ctx.lineTo(-66, 21); ctx.closePath();
    }
    ctx.fill(); ctx.stroke();

    // Wheel arches and lower side skirts give the vehicle a finished silhouette.
    ctx.strokeStyle = shadeColor(color, -42); ctx.lineWidth = 6; ctx.beginPath(); ctx.arc(-41, 16, 25, Math.PI * 1.08, Math.PI * 1.92); ctx.arc(41, 16, 25, Math.PI * 1.08, Math.PI * 1.92); ctx.stroke();
    ctx.fillStyle = '#182630'; ctx.beginPath(); ctx.roundRect(-68, 17, 138, 8, 3); ctx.fill();
    ctx.fillStyle = '#d5e0e6'; ctx.fillRect(-57, 17, 12, 2); ctx.fillRect(48, 17, 12, 2);

    // Cabin and tinted windows are shaped individually for each vehicle class.
    const glass = ctx.createLinearGradient(0, -53, 0, -13);
    glass.addColorStop(0, '#e9fbff'); glass.addColorStop(.28, '#a6d9eb'); glass.addColorStop(.7, '#456b84'); glass.addColorStop(1, '#253f55');
    ctx.fillStyle = glass; ctx.strokeStyle = '#203b4e'; ctx.lineWidth = 2.4; ctx.beginPath();
    if (car.shape === 'jeep') {
      ctx.moveTo(-37, -49); ctx.lineTo(-25, -52); ctx.lineTo(25, -52); ctx.lineTo(38, -22); ctx.lineTo(-43, -22); ctx.closePath();
    } else if (car.shape === 'sedan') {
      ctx.moveTo(-25, -43); ctx.lineTo(-12, -44); ctx.lineTo(20, -42); ctx.lineTo(39, -21); ctx.lineTo(-43, -21); ctx.closePath();
    } else if (car.shape === 'coupe') {
      ctx.moveTo(-13, -40); ctx.lineTo(19, -40); ctx.lineTo(40, -20); ctx.lineTo(-40, -20); ctx.closePath();
    } else {
      ctx.moveTo(-12, -33); ctx.lineTo(25, -34); ctx.lineTo(44, -18); ctx.lineTo(-40, -18); ctx.closePath();
    }
    ctx.fill(); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.62)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-29, -42); ctx.lineTo(12, -42); ctx.stroke();
    if (car.shape !== 'jeep') { ctx.strokeStyle = '#1e3547'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(2, -42); ctx.lineTo(2, -19); ctx.stroke(); }

    // Door seams, handles, side mirrors and body highlights.
    ctx.strokeStyle = 'rgba(14,32,43,.62)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(-8, -15); ctx.lineTo(-4, 16); ctx.moveTo(34, -15); ctx.lineTo(39, 12); ctx.stroke();
    ctx.fillStyle = '#d9e8ed'; ctx.fillRect(8, -10, 9, 2);
    ctx.fillStyle = '#142a37'; ctx.beginPath(); ctx.roundRect(-50, -19, 10, 6, 2); ctx.fill();
    ctx.fillStyle = '#eafcff'; ctx.beginPath(); ctx.ellipse(-54, -4, 5, 2.7, -.1, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff6d8'; ctx.shadowColor = '#fff2b0'; ctx.shadowBlur = 12; ctx.beginPath(); ctx.roundRect(66, -8, 9, 7, 2); ctx.fill(); ctx.shadowBlur = 0;
    ctx.fillStyle = '#e34b43'; ctx.fillRect(-76, -7, 8, 7);
    // Front grille and chrome bumper.
    ctx.fillStyle = '#111c24'; ctx.beginPath(); ctx.roundRect(57, -1, 18, 13, 3); ctx.fill();
    ctx.strokeStyle = '#aabac2'; ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) { ctx.beginPath(); ctx.moveTo(60 + i * 4, 1); ctx.lineTo(60 + i * 4, 10); ctx.stroke(); }
    ctx.strokeStyle = '#d6e0e2'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(-64, 22); ctx.lineTo(63, 22); ctx.stroke();
    if (car.shape === 'jeep') {
      ctx.fillStyle = '#293f4d'; ctx.fillRect(-30, -58, 61, 5); ctx.fillRect(-42, -27, 4, 13); ctx.fillRect(37, -27, 4, 13);
      ctx.fillStyle = '#3a5465'; ctx.fillRect(-7, -57, 14, 3);
    } else if (car.shape === 'super' || car.shape === 'hyper') {
      ctx.fillStyle = '#1a2e3b'; ctx.beginPath(); ctx.moveTo(-52, -6); ctx.lineTo(-72, -14); ctx.lineTo(-65, -19); ctx.lineTo(-42, -12); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#dfe9eb'; ctx.fillRect(38, -25, 16, 3);
    }
    // Paint reflections, wheel-arch trim and a front hood contour add depth to the original side-view art.
    ctx.strokeStyle = 'rgba(255,255,255,.52)'; ctx.lineWidth = 2.8; ctx.beginPath(); ctx.moveTo(-51, -12); ctx.quadraticCurveTo(2, -20, 53, -11); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,.26)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-59, 7); ctx.quadraticCurveTo(-8, 15, 47, 7); ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.2)'; ctx.beginPath(); ctx.ellipse(-22, -13, 15, 2.3, -.05, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(8,20,29,.5)'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(-65, 12); ctx.lineTo(-58, 18); ctx.moveTo(50, 18); ctx.lineTo(59, 13); ctx.stroke();
    // Small side marker, door handle and mirror finish.
    ctx.fillStyle = '#ffd36e'; ctx.beginPath(); ctx.roundRect(-28, 4, 7, 2.5, 1); ctx.fill();
    ctx.fillStyle = '#edf8ff'; ctx.beginPath(); ctx.arc(-42, -20, 2.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#dce8ee'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(54, 15); ctx.lineTo(73, 16); ctx.stroke();
    ctx.restore();
  }
  function shadeColor(hex, amount) {
    const value = String(hex || '#3478a8').replace('#', '');
    const n = parseInt(value.length === 3 ? value.split('').map(ch => ch + ch).join('') : value, 16) || 0x3478a8;
    const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amount));
    const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amount));
    const b = Math.max(0, Math.min(255, (n & 255) + amount));
    return `rgb(${r},${g},${b})`;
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
      drawCar(ghostX, y, opponentVisualAngle, car, true);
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
      carY = run.loop.targetY - LOOP_BODY_RADIUS + LOOP_BODY_RADIUS * Math.sin(theta);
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
      ctx.fillStyle = '#ffe27b'; ctx.font = '1000 17px system-ui'; ctx.textAlign = 'center'; ctx.fillText('STUNT GESCHAFFT', 1100, 204);
      ctx.fillStyle = '#fff'; ctx.font = '1000 25px system-ui'; ctx.fillText(run.lastStunt || '★', 1100, 239); ctx.restore();
    }
    if (!running && !room && !paused) {
      ctx.fillStyle = 'rgba(10,31,45,.24)'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = 'rgba(255,255,255,.94)'; ctx.beginPath(); ctx.roundRect(485, 285, 470, 120, 26); ctx.fill();
      ctx.fillStyle = '#173a50'; ctx.font = '1000 33px system-ui'; ctx.textAlign = 'center'; ctx.fillText(run.crash ? 'FAHRT BEENDET' : 'BEREIT FÜR DIE NÄCHSTE FAHRT', 720, 337);
      ctx.font = '600 19px system-ui'; ctx.fillText('Tippe auf START und halte rechts GAS gedrückt', 720, 374);
    } else if (room && room.status === 'waiting') {
      ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.beginPath(); ctx.roundRect(490, 300, 460, 92, 24); ctx.fill(); ctx.fillStyle = '#1c3953'; ctx.font = '1000 26px system-ui'; ctx.textAlign = 'center'; ctx.fillText('WARTE AUF DEN ZWEITEN FAHRER …', 720, 343); ctx.font = '16px system-ui'; ctx.fillText('Teile den Raumcode mit deinem Gegner.', 720, 374);
    }
  }
  function updateUi() {
    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    set('carMetersHud', Math.floor(run.meters).toLocaleString('de-DE') + ' m');
    set('carSpeedHud', speedToKmh(run.speed) + ' km/h');
    set('carCoinsHud', profile.coins.toLocaleString('de-DE'));
    set('carDiamondsHud', '◇ ' + profile.diamonds.toLocaleString('de-DE'));
    set('carStuntHud', profile.stuntPoints.toLocaleString('de-DE') + ' P');
    set('carShopCoins', profile.coins.toLocaleString('de-DE')); set('carShopDiamonds', profile.diamonds.toLocaleString('de-DE'));
    set('carMenuCoins', profile.coins.toLocaleString('de-DE')); set('carMenuDiamonds', profile.diamonds.toLocaleString('de-DE'));
    set('carStuntRatingHud', run.lastStunt || '–');
    set('carFuelHudValue', Math.round(run.fuel / maxFuel() * 100) + ' %');
    set('carSoundVolumeValue', Math.round((global.SchreibbotArcadeAudio?.getVolume?.() ?? .62) * 100) + ' %');
    const fuel = $('carFuelFill'); if (fuel) { const percent = Math.max(0, Math.min(100, run.fuel / maxFuel() * 100)); fuel.style.width = '100%'; fuel.style.setProperty('height', `${percent}%`, 'important'); fuel.style.background = percent <= 20 ? 'linear-gradient(0deg,#c83232,#ff796b)' : percent <= 45 ? 'linear-gradient(0deg,#d58b23,#ffd064)' : 'linear-gradient(0deg,#159a66,#bbd84c)'; fuel.parentElement?.setAttribute('aria-valuenow', String(Math.round(percent))); fuel.parentElement?.setAttribute('aria-valuetext', `${Math.round(percent)} Prozent Tankfüllung`); fuel.parentElement?.classList.toggle('lowFuel', percent <= 20); }
    const pauseButton = $('carPauseButton'); if (pauseButton) { pauseButton.disabled = !running; pauseButton.title = 'Pause / Sound-Einstellungen'; }
    const pedals = $('carTouchControls'); if (pedals) { if (paused) pedals.setAttribute('hidden', ''); else pedals.removeAttribute('hidden'); }
    const startButton = $('carStartButton'); if (startButton) startButton.disabled = running || paused || Boolean(room && (room.status === 'playing' || room.status === 'waiting'));
    const newRunButton = $('carNewRunButton'); if (newRunButton) newRunButton.disabled = Boolean(room);
    const actions = $('carStageActions'); if (actions) actions.hidden = running || paused || Boolean(room);
    const resume = $('carResumeButton'); if (resume) resume.disabled = !paused;
    const pauseNewRun = $('carPausedNewRunButton'); if (pauseNewRun) pauseNewRun.disabled = Boolean(room);
    set('carSelectedName', selectedCar().name);
    set('carTotalMeters', Math.floor(profile.totalMeters).toLocaleString('de-DE') + ' m gesamt');
    set('carRaceOpponent', opponent ? `${Math.floor(Number(opponent.distance) || 0)} m` : (room?.status === 'waiting' ? 'Wartet' : '–'));
    const garage = $('carGarage');
    if (garage) {
      garage.replaceChildren();
      Object.entries(CARS).forEach(([id, car]) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'carGarageItem' + (profile.selected === id ? ' selected' : '') + (!profile.unlocked.includes(id) ? ' locked' : '');
        button.style.setProperty('--car-colour', car.color);
        const art = document.createElement('span'); art.className = 'carGarageArt'; art.setAttribute('aria-hidden', 'true');
        const title = document.createElement('strong'); title.textContent = profile.unlocked.includes(id) ? car.name : '🔒 ' + car.name;
        const meta = document.createElement('small'); const garageTopSpeed = car.maxSpeed + (profile.selected === id ? profile.upgrades.speed * .65 : 0); meta.textContent = profile.unlocked.includes(id) ? `${car.rarity} · max. ${speedToKmh(garageTopSpeed)} km/h` : `${car.rarity} · aus Kiste ziehen`;
        button.append(art, title, meta); button.disabled = !profile.unlocked.includes(id); button.addEventListener('click', () => chooseCar(id)); garage.append(button);
      });
    }
    const upgrades = $('carUpgrades');
    if (upgrades) {
      upgrades.replaceChildren();
      Object.entries(UPGRADE_INFO).forEach(([type, info]) => {
        const level = profile.upgrades[type] || 0, price = upgradeCost(type);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'carUpgrade'; button.disabled = level >= MAX_UPGRADE_LEVEL || profile.coins < price;
        const title = document.createElement('strong'); title.textContent = `${info.title} · ${level}/${MAX_UPGRADE_LEVEL}`;
        const meta = document.createElement('small'); const effect = type === 'speed' ? `Jetzt ${speedToKmh(maxSpeed())} km/h max. · danach ca. +1,2 km/h` : type === 'tank' ? `Tank: ${Math.round(maxFuel())} % · danach +8 %` : info.desc; meta.textContent = level >= MAX_UPGRADE_LEVEL ? `Maximalstufe ${MAX_UPGRADE_LEVEL} erreicht · ${effect}` : `Nächste Stufe: ${price.toLocaleString('de-DE')} Coins · ${effect}`;
        button.append(title, meta); button.addEventListener('click', () => buyUpgrade(type)); upgrades.append(button);
      });
    }
    const crateButton = $('carOpenCrate'); if (crateButton) { crateButton.disabled = profile.diamonds < 1 || Boolean($('carLootOverlay') && !$('carLootOverlay').hidden); crateButton.innerHTML = `<span>🎁</span> Kiste öffnen · 1 Diamant <small>(${profile.diamonds} verfügbar)</small>`; }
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
  function setCarScreen(screen) {
    const valid = ['menu', 'play', 'race', 'garage', 'shop'];
    if (!valid.includes(screen)) screen = 'menu';
    if (room && !['play', 'race'].includes(screen)) {
      tell('Verlasse zuerst das laufende Online-Rennen, bevor du das Hauptmenü oder die Garage öffnest.', 'error');
      return;
    }
    if (running && !['play', 'race'].includes(screen)) pauseRun();
    const menu = $('carMainMenu'), nav = $('carGameNav'), header = $('carArcadeHeader');
    const stage = $('carGameStage'), status = $('carGameStatus'), workshop = $('carWorkshopSection'), raceSection = $('carRaceSection');
    if (menu) menu.hidden = screen !== 'menu';
    if (nav) nav.hidden = screen === 'menu';
    if (header) header.hidden = screen === 'menu';
    if (stage) stage.hidden = !['play', 'race'].includes(screen);
    if (status) status.hidden = !['play', 'race'].includes(screen);
    if (raceSection) raceSection.hidden = screen !== 'race';
    if (workshop) workshop.hidden = !['garage', 'shop'].includes(screen);
    const shopGrid = workshop?.querySelector('.carShopGrid'); if (shopGrid) shopGrid.hidden = screen !== 'shop';
    const garageOnly = [workshop?.querySelector('.carSelectedLine'), $('carGarage'), workshop?.querySelector('.carUpgradeHeading'), $('carUpgrades')];
    garageOnly.forEach(el => { if (el) el.hidden = screen !== 'garage'; });
    const wallet = workshop?.querySelector('.carWallet'); if (wallet) wallet.hidden = screen !== 'shop';
    if (workshop) {
      const heading = workshop.querySelector('.carWorkshopHeader h4'); if (heading) heading.textContent = screen === 'shop' ? '🎁 Shop & Kisten' : '🚙 Deine Garage';
      const eyebrow = workshop.querySelector('.carWorkshopHeader .carSectionEyebrow'); if (eyebrow) eyebrow.textContent = screen === 'shop' ? 'SHOP · KISTEN' : 'GARAGE · FAHRZEUGE';
    }
    const menuCoins = $('carMenuCoins'); if (menuCoins) menuCoins.textContent = profile.coins.toLocaleString('de-DE');
    const menuDiamonds = $('carMenuDiamonds'); if (menuDiamonds) menuDiamonds.textContent = profile.diamonds.toLocaleString('de-DE');
    if (screen === 'play') tell('Open End: Die Strecke wird Schritt für Schritt schwieriger. Halte GAS gedrückt und springe über die Hindernisse.');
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
    $('carRaceShare')?.addEventListener('click', shareRoom);
    document.addEventListener('keydown', event => { if (event.key === 'ArrowRight' && active) gas = true; if (event.key === 'ArrowLeft' && active && !brake) { brake = true; sound('brake'); } });
    document.addEventListener('keyup', event => { if (event.key === 'ArrowRight') gas = false; if (event.key === 'ArrowLeft') brake = false; });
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
