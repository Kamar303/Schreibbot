/* Schreibbot game 5: Hill Rider / Ghost Racing.
 * Physics and progression are local; online races relay only each player's position
 * through authenticated Supabase RPCs. No third-party game SDK or secret key is used.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const sound = name => { const audio = global.SchreibbotArcadeAudio; audio?.unlock?.(); return audio?.play(name); };
  const SAVE_KEY = 'schreibbot-hill-rider-v1';
  const PX_PER_METER = 7.2;
  const MAX_UPGRADE_LEVEL = 50;
  const COIN_GROUP_GAP_M = 240;
  const COIN_VALUE = 1;
  const VIEW_CAR_X = 440;
  const WHEEL_BASE_M = 4.2;
  const RADIUS = 14;
  const CARS = {
    jeep: { name: 'Jeep · Starter', rarity: 'Starter', color: '#3478a8', maxSpeed: 13, accel: 1.0, grip: 1.0, stability: 1.0, shape: 'jeep' },
    bmw: { name: 'BMW', rarity: 'Gewöhnlich', color: '#263d65', maxSpeed: 14.2, accel: 1.06, grip: 1.02, stability: 1.02, shape: 'sedan' },
    porsche: { name: 'Porsche', rarity: 'Selten', color: '#d8ad34', maxSpeed: 15.8, accel: 1.14, grip: 1.12, stability: .98, shape: 'coupe' },
    lambo: { name: 'Lamborghini', rarity: 'Episch', color: '#8bbf35', maxSpeed: 17.2, accel: 1.22, grip: .92, stability: .88, shape: 'super' },
    bugatti: { name: 'Bugatti', rarity: 'Legendär', color: '#3265d5', maxSpeed: 18.5, accel: 1.25, grip: 1.16, stability: 1.08, shape: 'hyper' }
  };
  const UPGRADE_INFO = {
    speed: { title: 'Motorleistung', desc: 'Pro Stufe ca. +0,8 km/h Höchsttempo und stärkere Beschleunigung.', base: 9 },
    stability: { title: 'Balance', desc: 'Weniger Wackeln, besseres Abfangen von Schräglagen.', base: 8 },
    tank: { title: 'Tank', desc: 'Mehr Kraftstoff und längere Fahrten.', base: 7 },
    suspension: { title: 'Federung', desc: 'Weichere Landungen und mehr Kontrolle bei Sprüngen.', base: 8 }
  };

  let cfg = null;
  let canvas = null, ctx = null;
  let active = false, running = false, raf = 0, lastFrame = 0, lastUi = 0;
  let gas = false, brake = false, gameTime = 0, paused = false;
  let room = null, userId = null, roomPoll = 0, publishTimer = 0, raceFinished = false, raceStarted = false;
  let opponent = null, opponentId = null, raceMessage = '', lastProfileSave = 0;
  let profile = loadProfile();
  let run = freshRun();

  function loadProfile() {
    const defaults = { coins: 0, diamonds: 0, totalMeters: 0, upgrades: { speed: 0, stability: 0, tank: 0, suspension: 0 }, unlocked: ['jeep'], selected: 'jeep', wins: 0, runs: 0 };
    try {
      const saved = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
      if (!saved || typeof saved !== 'object') return defaults;
      const result = { ...defaults, ...saved, upgrades: { ...defaults.upgrades, ...(saved.upgrades || {}) }, unlocked: Array.isArray(saved.unlocked) ? saved.unlocked.filter(id => CARS[id]) : ['jeep'] };
      if (!result.unlocked.includes('jeep')) result.unlocked.unshift('jeep');
      if (!CARS[result.selected] || !result.unlocked.includes(result.selected)) result.selected = 'jeep';
      ['coins', 'diamonds', 'totalMeters', 'wins', 'runs'].forEach(key => result[key] = Math.max(0, Number(result[key]) || 0));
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
    return { meters: 0, speed: 0, bodyY: null, velocityY: 0, angle: 0, angularVelocity: 0, wheelAngle: 0, fuel: 100, collected: new Set(), obstaclesHit: new Set(), featuresDone: new Set(), seed: 1, crash: false, airborne: false, loop: null, nextDiamondAt: 1000, lastMeters: 0 };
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
    const broad = Math.sin(x * .010 + phase) * 28;
    const medium = Math.sin(x * .026 + phase * 2.4) * 13;
    const short = Math.sin(x * .061 + phase * 4.2) * 5;
    const ridge = Math.sin(x * .0034 + phase * .6) * 19;
    return 500 + broad * 1.1 + medium * 1.08 + short * .9 + ridge;
  }
  function slopeAt(meters) {
    return (terrainY(meters + .8) - terrainY(meters - .8)) / (1.6 * PX_PER_METER);
  }
  function deterministic(index, salt = 0) {
    const n = Math.sin((index + 1) * 127.1 + (salt + 1) * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function obstacleAt(index) {
    const x = 68 + index * 138 + deterministic(index, run.seed) * 28;
    const kind = deterministic(index, run.seed + 8);
    return { x, type: kind > .72 ? 'tree' : kind > .34 ? 'rock' : 'log', scale: .85 + deterministic(index, run.seed + 15) * .5 };
  }
  function coinAt(index, part) {
    const groupX = 142 + index * COIN_GROUP_GAP_M;
    return { id: `${index}-${part}`, x: groupX + part * 8.5, yOffset: 112 + Math.sin(part * .8) * 13 };
  }
  function selectedCar() { return CARS[profile.selected] || CARS.jeep; }
  function featureAt(index) {
    const kinds = ['bridge', 'ramp', 'loop'];
    const pick = Math.floor(deterministic(index, run.seed + 91) * kinds.length);
    return { id: `feature-${index}`, index, x: 235 + index * 465 + deterministic(index, run.seed + 92) * 42, type: kinds[pick] };
  }
  function maxFuel() { return 100 + profile.upgrades.tank * 8; }
  function maxSpeed() { return (selectedCar().maxSpeed + profile.upgrades.speed * .22); }
  function upgradeCost(type) {
    const level = profile.upgrades[type] || 0;
    const base = UPGRADE_INFO[type]?.base || 200;
    return Math.round(base + level * .18 + level * level * .0015);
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
  function openCrate() {
    if (profile.diamonds < 1) { tell('Dir fehlt noch ein Diamant. Du bekommst einen pro 1.000 gefahrene Meter.', 'error'); return; }
    profile.diamonds -= 1;
    const roll = Math.random();
    // 84% small coin reward; cars remain rare (overall: BMW 8.96%, Porsche 4.16%, Lamborghini 2.08%, Bugatti 0.80%).
    if (roll < .84) {
      const reward = 8 + Math.floor(Math.random() * 13);
      profile.coins += reward;
      sound('crate'); sound('coin'); saveProfile();
      tell(`In der Kiste waren ${reward} Coins! Autos sind seltener – versuche es mit dem nächsten Diamanten erneut.`, 'success');
      return;
    }
    const carRoll = Math.random();
    const id = carRoll < .56 ? 'bmw' : carRoll < .82 ? 'porsche' : carRoll < .95 ? 'lambo' : 'bugatti';
    const already = profile.unlocked.includes(id);
    sound('crate');
    if (!already && (id === 'bugatti' || id === 'lambo')) sound('rareCar');
    if (!already) profile.unlocked.push(id);
    else {
      const duplicateCoins = id === 'bugatti' ? 30 : id === 'lambo' ? 20 : id === 'porsche' ? 15 : 10;
      profile.coins += duplicateCoins;
    }
    saveProfile();
    const rarity = CARS[id].rarity;
    tell(already ? `Doppelte ${CARS[id].name}-Kiste! Dafür erhältst du Ersatz-Coins.` : `${rarity}! Du hast einen ${CARS[id].name} freigeschaltet.`, 'success');
  }
  function startRun(seed) {
    global.SchreibbotArcadeAudio?.unlock?.();
    run = freshRun();
    if (room) raceStarted = true;
    run.seed = Number.isFinite(Number(seed)) ? Number(seed) : Math.floor(Math.random() * 100000);
    run.fuel = maxFuel(); run.bodyY = terrainY(0, run.seed) - 86;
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
    const acceleration = (4.6 + profile.upgrades.speed * .24) * car.accel * (1 + Math.min(.18, stabilityLevel * .004));
    const drag = .18 + run.speed * .022;
    run.speed += (throttle * acceleration - braking * (13 + stabilityLevel * .25) - drag - terrainSlope * run.speed * .46) * dt;
    run.speed = Math.max(0, Math.min(max, run.speed));
    const distance = run.speed * dt;
    const previousMeters = run.meters;
    run.meters += distance;
    advanceDistance(distance);
    run.fuel = Math.max(0, run.fuel - dt * (.18 + throttle * .45 + run.speed * .025));
    if (run.fuel <= 0) { endRun('Tank leer. Verbessere dein Tank-Upgrade oder starte eine neue Fahrt.'); return; }

    const rearGround = terrainY(run.meters - WHEEL_BASE_M / 2, run.seed);
    const frontGround = terrainY(run.meters + WHEEL_BASE_M / 2, run.seed);
    const groundY = (rearGround + frontGround) / 2;
    const targetY = groundY - 86;
    if (run.bodyY === null) run.bodyY = targetY + 18;
    const slopeAngle = Math.atan2(frontGround - rearGround, WHEEL_BASE_M * PX_PER_METER);

    // Special terrain events: wooden bridges, boost ramps and full animated loops.
    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / 465) - 1);
    for (let i = firstFeature; i < firstFeature + 4; i++) {
      const feature = featureAt(i);
      if (run.featuresDone.has(feature.id) || previousMeters > feature.x || run.meters < feature.x) continue;
      run.featuresDone.add(feature.id);
      if (feature.type === 'ramp' && run.speed > 10) {
        run.velocityY = -Math.min(112, 52 + run.speed * 1.15 - suspensionLevel * .9);
        sound('jump');
      } else if (feature.type === 'loop' && run.speed >= 17) {
        run.loop = { progress: 0, featureX: feature.x, duration: Math.max(1.35, 2.05 - run.speed * .012) };
        run.velocityY = 0; sound('loop');
      } else if (feature.type === 'bridge') {
        run.velocityY -= Math.max(0, run.speed - 18) * .55;
        sound('bridge');
      }
    }

    if (run.loop) {
      run.loop.progress += dt / run.loop.duration;
      const phase = Math.min(1, run.loop.progress);
      run.bodyY = targetY - 70 + Math.cos(phase * Math.PI * 2) * 70;
      run.angle = phase * Math.PI * 2;
      run.angularVelocity = 0;
      run.airborne = phase < .98;
      if (phase >= 1) { run.loop = null; run.bodyY = targetY + 3; run.angle = slopeAngle * (1 - stability); run.airborne = false; sound('land'); }
    } else {
      // A hard downhill transition or a ramp can launch the car into the air.
      const fallingSlope = terrainY(run.meters + 3.2, run.seed) - terrainY(run.meters, run.seed);
      if (run.bodyY > targetY + 5 && fallingSlope > 8 && run.speed > 18 && run.velocityY > -10) {
        run.velocityY = -55 - run.speed * .85;
      }
      const grounded = run.bodyY >= targetY + 9;
      let ay = 720;
      if (grounded) {
        const spring = 24 + suspensionLevel * .8;
        const damping = 5.6 + suspensionLevel * .16;
        ay += (targetY - run.bodyY) * spring - run.velocityY * damping;
      }
      run.velocityY += ay * dt;
      run.bodyY += run.velocityY * dt;
      if (run.bodyY > targetY + 22) { run.bodyY = targetY + 22; if (run.velocityY > 0) run.velocityY *= -(0.12 + suspensionLevel * .012); }
      run.airborne = run.bodyY < targetY + 5;
      if (!wasAirborne && run.airborne && run.speed > 7) sound('jump');
      else if (wasAirborne && !run.airborne) sound('land');
      const angleTarget = Math.max(-.72, Math.min(.72, slopeAngle * (1.08 - stability) + (throttle ? -.028 : 0) + (braking ? .05 : 0))); 
      run.angularVelocity += ((angleTarget - run.angle) * (8.5 + suspensionLevel * .42) - run.angularVelocity * (3.0 + stabilityLevel * .62)) * dt;
      run.angle += run.angularVelocity * dt;
    }
    run.wheelAngle += run.speed * dt * .82;

    // Rocks, logs and trees have distinct collision reactions. Balance and suspension soften the hit.
    const obstacleIndex = Math.floor((run.meters - 68) / 138);
    for (let i = Math.max(0, obstacleIndex - 1); i <= obstacleIndex + 1; i++) {
      if (i < 0 || run.obstaclesHit.has(i)) continue;
      const obstacle = obstacleAt(i);
      if (Math.abs(run.meters - obstacle.x) < Math.max(.65, distance * .8)) {
        run.obstaclesHit.add(i); sound('bump'); if (obstacle.type === 'tree') sound('treeFall');
        const airborneNow = run.airborne || run.bodyY < targetY - 16;
        if (!airborneNow) {
          const severity = Math.max(.48, .82 - suspensionLevel * .035);
          run.speed *= severity;
          const wobble = (deterministic(i, run.seed + 30) - .5) * (1.05 - Math.min(.65, stabilityLevel * .055));
          run.angularVelocity += wobble;
          run.velocityY -= Math.max(0, run.speed * .38 - suspensionLevel * 1.2);
        } else run.speed *= .985;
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

    if (!run.loop && (Math.abs(run.angle) > 1.45 || run.bodyY > groundY - 8)) {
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
    // Light shafts and soft horizon haze.
    const haze = ctx.createLinearGradient(0, 330, 0, 570);
    haze.addColorStop(0, 'rgba(242,255,235,0)'); haze.addColorStop(1, 'rgba(245,255,220,.42)');
    ctx.fillStyle = haze; ctx.fillRect(0, 300, w, 270);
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
    ctx.fillStyle = '#76513a'; ctx.fillRect(-6, -45, 12, 47);
    const greens = variant % 2 ? ['#2b7650', '#3d9360', '#65ad67'] : ['#236b4c', '#348b56', '#65a75b'];
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = greens[i]; ctx.beginPath(); ctx.moveTo(0, -104 + i * 22); ctx.lineTo(-29 + i * 4, -54 + i * 18); ctx.quadraticCurveTo(0, -65 + i * 17, 30 - i * 4, -54 + i * 18); ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.13)'; ctx.beginPath(); ctx.arc(-9, -80, 8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawFeature(feature, w) {
    const x = VIEW_CAR_X + (feature.x - run.meters) * PX_PER_METER;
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
    } else if (feature.type === 'ramp') {
      ctx.fillStyle = '#5e4030'; ctx.beginPath(); ctx.moveTo(x - 76, y + 2); ctx.lineTo(x + 67, y - 82); ctx.lineTo(x + 90, y - 82); ctx.lineTo(x - 43, y + 6); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#bd8350'; ctx.beginPath(); ctx.moveTo(x - 76, y - 7); ctx.lineTo(x + 66, y - 91); ctx.lineTo(x + 84, y - 91); ctx.lineTo(x - 42, y - 2); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = '#f6d69d'; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(x - 53, y - 16); ctx.lineTo(x + 64, y - 86); ctx.stroke();
      ctx.fillStyle = '#fff6db'; ctx.font = '900 19px system-ui'; ctx.textAlign = 'center'; ctx.fillText('MEGA-JUMP', x, y - 109);
    } else {
      const radius = 78;
      const ring = ctx.createLinearGradient(x - radius, y - radius * 2, x + radius, y);
      ring.addColorStop(0, '#e8a94b'); ring.addColorStop(.45, '#fff0bd'); ring.addColorStop(1, '#ac6338');
      ctx.lineWidth = 24; ctx.strokeStyle = '#65452f'; ctx.beginPath(); ctx.arc(x, y - radius - 7, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 17; ctx.strokeStyle = ring; ctx.beginPath(); ctx.arc(x, y - radius - 7, radius, 0, Math.PI * 2); ctx.stroke();
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.65)'; ctx.beginPath(); ctx.arc(x, y - radius - 7, radius - 9, .25, Math.PI * 1.1); ctx.stroke();
      ctx.fillStyle = '#fff7de'; ctx.font = '900 19px system-ui'; ctx.textAlign = 'center'; ctx.fillText('LOOPING', x, y - radius * 2 - 30);
      ctx.fillStyle = '#5f442d'; ctx.fillRect(x - 14, y - 8, 28, 16);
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
    const startM = Math.max(0, run.meters - VIEW_CAR_X / PX_PER_METER - 12);
    const endM = run.meters + (w - VIEW_CAR_X) / PX_PER_METER + 18;
    const step = .35;
    ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed);
      if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 30, h + 30); ctx.lineTo(-30, h + 30); ctx.closePath();
    const grass = ctx.createLinearGradient(0, 430, 0, h); grass.addColorStop(0, '#72b95c'); grass.addColorStop(.28, '#438c4f'); grass.addColorStop(1, '#24553a');
    ctx.fillStyle = grass; ctx.fill();
    // Soil road with layered edge and center markings.
    ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) { const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed); if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.strokeStyle = '#4e3b2c'; ctx.lineWidth = 34; ctx.stroke();
    ctx.strokeStyle = '#a77b4e'; ctx.lineWidth = 25; ctx.stroke();
    ctx.strokeStyle = '#d7b17b'; ctx.lineWidth = 2.5; ctx.setLineDash([17, 18]); ctx.stroke(); ctx.setLineDash([]);
    ctx.strokeStyle = '#8fbd62'; ctx.lineWidth = 4; ctx.beginPath();
    for (let m = Math.floor(startM / step) * step; m <= endM; m += step) { const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed) + 18; if (m === Math.floor(startM / step) * step) ctx.moveTo(x, y); else ctx.lineTo(x, y); }
    ctx.stroke();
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
    const first = Math.max(0, Math.floor((run.meters - 68) / 138) - 1);
    for (let i = first; i < first + 10; i++) {
      const obstacle = obstacleAt(i), x = VIEW_CAR_X + (obstacle.x - run.meters) * PX_PER_METER;
      if (x < -100 || x > w + 100) continue;
      const y = terrainY(obstacle.x, run.seed), size = obstacle.scale;
      if (obstacle.type === 'rock') {
        const rock = ctx.createLinearGradient(x - 20, y - 40, x + 18, y); rock.addColorStop(0, '#d0d6d5'); rock.addColorStop(.45, '#7b8b91'); rock.addColorStop(1, '#46545a');
        ctx.fillStyle = rock; ctx.strokeStyle = '#39494c'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 22 * size, y); ctx.lineTo(x - 19 * size, y - 24 * size); ctx.lineTo(x - 5 * size, y - 38 * size); ctx.lineTo(x + 18 * size, y - 31 * size); ctx.lineTo(x + 25 * size, y - 8 * size); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,.42)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(x - 13, y - 23); ctx.lineTo(x - 4, y - 32); ctx.stroke();
      } else if (obstacle.type === 'tree') {
        drawTree(x, y - 4, 1.12 * size, run.obstaclesHit.has(i), i);
      } else {
        ctx.save(); ctx.translate(x, y - 7); ctx.rotate(-.08);
        ctx.fillStyle = '#765037'; ctx.strokeStyle = '#4d382b'; ctx.lineWidth = 3; ctx.beginPath(); ctx.roundRect(-30 * size, -9 * size, 60 * size, 18 * size, 8); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#e4c28e'; ctx.beginPath(); ctx.arc(29 * size, 0, 7 * size, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      }
    }
    // Bridges, launch ramps and loop structures appear as large set pieces.
    const firstFeature = Math.max(0, Math.floor((run.meters - 235) / 465) - 1);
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
  function drawGhost(w) {
    if (!opponent || !room || room.status !== 'playing') return;
    const otherMeters = Math.max(0, Number(opponent.distance) || 0);
    const delta = otherMeters - run.meters;
    const ghostX = VIEW_CAR_X + delta * PX_PER_METER;
    const car = CARS[opponent.car] || CARS.jeep;
    if (ghostX > 35 && ghostX < w - 35) {
      const y = terrainY(otherMeters, run.seed) - 86 + 24;
      drawCar(ghostX, y, Number(opponent.angle) || 0, car, true);
      ctx.save(); ctx.globalAlpha = .68; ctx.fillStyle = '#20384f'; ctx.font = 'bold 12px system-ui'; ctx.textAlign = 'center'; ctx.fillText('GEGNER', ghostX, y - 47); ctx.restore();
    } else {
      const edgeX = ghostX < 35 ? 38 : w - 38;
      const dir = ghostX < 35 ? -1 : 1;
      ctx.save(); ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.beginPath(); ctx.arc(edgeX, 92, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#d54b3c'; ctx.beginPath(); ctx.moveTo(edgeX + dir * 12, 92); ctx.lineTo(edgeX - dir * 8, 82); ctx.lineTo(edgeX - dir * 8, 102); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#20384f'; ctx.font = 'bold 10px system-ui'; ctx.textAlign = 'center'; ctx.fillText(`${Math.abs(Math.round(delta))} m`, edgeX, 125); ctx.restore();
    }
  }
  function render() {
    if (!ctx || !canvas) return;
    const w = 1440, h = 720;
    ctx.clearRect(0, 0, w, h);
    drawBackground(w, h); drawAmbient(w, h); drawTrack(w, h);
    const ground = (terrainY(run.meters - WHEEL_BASE_M / 2, run.seed) + terrainY(run.meters + WHEEL_BASE_M / 2, run.seed)) / 2;
    drawGhost(w);
    drawCar(VIEW_CAR_X, run.bodyY ?? ground - 86, run.angle, selectedCar(), false);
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
    set('carSpeedHud', Math.round(run.speed * 3.6) + ' km/h');
    set('carCoinsHud', profile.coins.toLocaleString('de-DE'));
    set('carDiamondsHud', '◇ ' + profile.diamonds.toLocaleString('de-DE'));
    set('carFuelHudValue', Math.round(run.fuel / maxFuel() * 100) + ' %');
    set('carSoundVolumeValue', Math.round((global.SchreibbotArcadeAudio?.getVolume?.() ?? .62) * 100) + ' %');
    const fuel = $('carFuelFill'); if (fuel) { const percent = Math.max(0, Math.min(100, run.fuel / maxFuel() * 100)); fuel.style.width = `${percent}%`; fuel.style.background = percent <= 20 ? 'linear-gradient(90deg,#c83232,#ff796b)' : percent <= 45 ? 'linear-gradient(90deg,#d58b23,#ffd064)' : 'linear-gradient(90deg,#159a66,#bbd84c)'; fuel.parentElement?.setAttribute('aria-valuenow', String(Math.round(percent))); fuel.parentElement?.setAttribute('aria-valuetext', `${Math.round(percent)} Prozent Tankfüllung`); fuel.parentElement?.classList.toggle('lowFuel', percent <= 20); }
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
        const title = document.createElement('strong'); title.textContent = profile.unlocked.includes(id) ? car.name : '🔒 ' + car.name;
        const meta = document.createElement('small'); const garageTopSpeed = car.maxSpeed + (profile.selected === id ? profile.upgrades.speed * .22 : 0); meta.textContent = profile.unlocked.includes(id) ? `${car.rarity} · max. ${Math.round(garageTopSpeed * 3.6)} km/h` : `${car.rarity} · aus Kiste ziehen`;
        button.append(title, meta); button.disabled = !profile.unlocked.includes(id); button.addEventListener('click', () => chooseCar(id)); garage.append(button);
      });
    }
    const upgrades = $('carUpgrades');
    if (upgrades) {
      upgrades.replaceChildren();
      Object.entries(UPGRADE_INFO).forEach(([type, info]) => {
        const level = profile.upgrades[type] || 0, price = upgradeCost(type);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'carUpgrade'; button.disabled = level >= MAX_UPGRADE_LEVEL || profile.coins < price;
        const title = document.createElement('strong'); title.textContent = `${info.title} · ${level}/${MAX_UPGRADE_LEVEL}`;
        const meta = document.createElement('small'); const effect = type === 'speed' ? `Jetzt ${Math.round(maxSpeed() * 3.6)} km/h max. · danach +0,8 km/h` : type === 'tank' ? `Tank: ${Math.round(maxFuel())} % · danach +8 %` : info.desc; meta.textContent = level >= MAX_UPGRADE_LEVEL ? `Maximalstufe ${MAX_UPGRADE_LEVEL} erreicht · ${effect}` : `Nächste Stufe: ${price.toLocaleString('de-DE')} Coins · ${effect}`;
        button.append(title, meta); button.addEventListener('click', () => buyUpgrade(type)); upgrades.append(button);
      });
    }
    const crateButton = $('carOpenCrate'); if (crateButton) { crateButton.disabled = profile.diamonds < 1; crateButton.textContent = `🎁 Kiste öffnen · 1 Diamant (${profile.diamonds})`; }
  }
  function frame(timestamp) {
    if (!active) { raf = 0; return; }
    const dt = lastFrame ? Math.min(.033, Math.max(.001, (timestamp - lastFrame) / 1000)) : .016;
    lastFrame = timestamp; gameTime += dt;
    if (running) stepPhysics(dt);
    global.SchreibbotArcadeAudio?.setEngine(running, run.speed, gas, brake);
    render();
    if (timestamp - lastUi > 180) { updateUi(); lastUi = timestamp; }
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
  function bindUi() {
    bindPedal('carGas', value => { gas = value; if (value && !running && !room) startRun(); });
    bindPedal('carBrake', value => { brake = value; if (value && !running && !room) startRun(); });
    $('carStartButton')?.addEventListener('click', () => { if (!room) startRun(); });
    $('carPauseButton')?.addEventListener('click', pauseRun);
    $('carResumeButton')?.addEventListener('click', resumeRun);
    const startNewRun = () => { if (room) { tell('In einem Rennen kann der Lauf nicht einseitig neu gestartet werden.', 'error'); return; } startRun(); };
    $('carNewRunButton')?.addEventListener('click', startNewRun);
    $('carPausedNewRunButton')?.addEventListener('click', startNewRun);
    $('carOpenCrate')?.addEventListener('click', openCrate);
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
    updateUi(); render();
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
      room = created; opponent = null; opponentId = null; raceFinished = false; raceStarted = false; gas = false; brake = false;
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
      opponent = null; opponentId = null; raceFinished = false; raceStarted = false;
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
    roomPoll = window.setInterval(pollRoom, 600);
    publishTimer = window.setInterval(publishPosition, 250);
    pollRoom();
  }
  function stopRoomSync() {
    if (roomPoll) clearInterval(roomPoll); if (publishTimer) clearInterval(publishTimer);
    roomPoll = 0; publishTimer = 0;
  }
  async function pollRoom() {
    if (!room || !active) return;
    try {
      const latest = await rpc('arcade_get_game_room', { p_game: 'car', p_code: room.code });
      if (!latest) return;
      room = latest;
      const state = room.state || {};
      const players = state.players || {};
      opponentId = room.host_id === userId ? room.guest_id : room.host_id;
      opponent = opponentId ? players[opponentId] || null : null;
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
  }
  async function publishPosition() {
    if (!room || room.status !== 'playing' || raceFinished || !userId) return;
    try {
      await rpc('arcade_publish_player_state', { p_code: room.code, p_player_state: { distance: run.meters, speed: run.speed, angle: run.angle, car: profile.selected, finished: run.meters >= 1000, sent_at: new Date().toISOString() } });
    } catch (error) { console.warn('Rennposition konnte nicht gesendet werden:', error); }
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
    const old = room; stopRoomSync(); room = null; opponent = null; opponentId = null; raceFinished = false; raceStarted = false; running = false; gas = false; brake = false;
    $('carRaceRoom')?.setAttribute('hidden', '');
    if (old?.code) { try { await rpc('arcade_leave_game_room', { p_code: old.code }); } catch (error) { console.warn('Rennlobby konnte nicht verlassen werden:', error); } }
    tell('Du hast die Rennlobby verlassen.'); updateUi(); render();
  }
  function init(options) {
    cfg = options || {};
    canvas = $('carCanvas'); if (canvas) { ctx = canvas.getContext('2d'); }
    bindUi();
    const params = new URLSearchParams(location.search); const code = params.get('rennen');
    if (code && $('carRaceCode')) $('carRaceCode').value = code.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  }
  global.SchreibbotCarGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshPublicRooms };
})(window);
