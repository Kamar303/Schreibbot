/* Schreibbot game 5: Hill Rider / Ghost Racing.
 * Physics and progression are local; online races relay only each player's position
 * through authenticated Supabase RPCs. No third-party game SDK or secret key is used.
 */
(function (global) {
  'use strict';

  const $ = id => document.getElementById(id);
  const sound = name => global.SchreibbotArcadeAudio?.play(name);
  const SAVE_KEY = 'schreibbot-hill-rider-v1';
  const PX_PER_METER = 5.2;
  const VIEW_CAR_X = 330;
  const WHEEL_BASE_M = 4.2;
  const RADIUS = 14;
  const CARS = {
    jeep: { name: 'Jeep · Starter', rarity: 'Starter', color: '#3478a8', maxSpeed: 18, accel: 1.0, grip: 1.0, stability: 1.0 },
    bmw: { name: 'BMW', rarity: 'Gewöhnlich', color: '#263d65', maxSpeed: 20, accel: 1.06, grip: 1.02, stability: 1.02 },
    porsche: { name: 'Porsche', rarity: 'Selten', color: '#d8ad34', maxSpeed: 23, accel: 1.14, grip: 1.12, stability: .98 },
    lambo: { name: 'Lamborghini', rarity: 'Episch', color: '#8bbf35', maxSpeed: 26, accel: 1.22, grip: .92, stability: .88 },
    bugatti: { name: 'Bugatti', rarity: 'Legendär', color: '#3265d5', maxSpeed: 29, accel: 1.25, grip: 1.16, stability: 1.08 }
  };
  const UPGRADE_INFO = {
    speed: { title: 'Motorleistung', desc: 'Mehr Beschleunigung und Höchstgeschwindigkeit.', base: 180 },
    stability: { title: 'Balance', desc: 'Weniger Kippen und bessere Kontrolle.', base: 210 },
    tank: { title: 'Tank', desc: 'Mehr Kraftstoff pro Fahrt.', base: 160 },
    suspension: { title: 'Federung', desc: 'Stabileres Fahrwerk und bessere Landungen.', base: 200 }
  };

  let cfg = null;
  let canvas = null, ctx = null;
  let active = false, running = false, raf = 0, lastFrame = 0, lastUi = 0;
  let gas = false, brake = false, gameTime = 0;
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
      Object.keys(result.upgrades).forEach(key => result.upgrades[key] = Math.max(0, Math.min(10, Math.floor(Number(result.upgrades[key]) || 0))));
      return result;
    } catch { return defaults; }
  }
  function saveProfile() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(profile)); }
    catch (error) { console.warn('Auto-Spielstand konnte nicht gespeichert werden:', error); }
    updateUi();
  }
  function freshRun() {
    return { meters: 0, speed: 0, bodyY: null, velocityY: 0, angle: 0, angularVelocity: 0, wheelAngle: 0, fuel: 100, collected: new Set(), obstaclesHit: new Set(), seed: 1, crash: false, airborne: false, lastMeters: 0 };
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
    return 302 + broad + medium + short + ridge;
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
    return { x, type: deterministic(index, run.seed + 8) > .52 ? 'rock' : 'crate', scale: .8 + deterministic(index, run.seed + 15) * .45 };
  }
  function coinAt(index, part) {
    const groupX = 88 + index * 145;
    return { id: `${index}-${part}`, x: groupX + part * 9.5, yOffset: 78 + Math.sin(part * .8) * 10 };
  }
  function selectedCar() { return CARS[profile.selected] || CARS.jeep; }
  function maxFuel() { return 100 + profile.upgrades.tank * 18; }
  function maxSpeed() { return (selectedCar().maxSpeed + profile.upgrades.speed * 1.05); }
  function upgradeCost(type) {
    const level = profile.upgrades[type] || 0;
    const base = UPGRADE_INFO[type]?.base || 200;
    return Math.round(base * (1 + level * .78) + level * level * 24);
  }
  function buyUpgrade(type) {
    if (!UPGRADE_INFO[type]) return;
    const level = profile.upgrades[type] || 0;
    const cost = upgradeCost(type);
    if (level >= 10) { tell('Dieses Upgrade ist bereits auf Stufe 10.', 'error'); return; }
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
    const id = roll < .08 ? 'bugatti' : roll < .26 ? 'lambo' : roll < .54 ? 'porsche' : 'bmw';
    const already = profile.unlocked.includes(id);
    sound('crate');
    if (!already && (id === 'bugatti' || id === 'lambo')) sound('rareCar');
    if (!already) profile.unlocked.push(id);
    else profile.coins += id === 'bugatti' ? 950 : id === 'lambo' ? 650 : id === 'porsche' ? 400 : 220;
    saveProfile();
    const rarity = CARS[id].rarity;
    tell(already ? `Doppelte ${CARS[id].name}-Kiste! Stattdessen erhältst du Ersatz-Coins.` : `${rarity}! Du hast einen ${CARS[id].name} freigeschaltet.`, 'success');
  }
  function startRun(seed) {
    run = freshRun();
    if (room) raceStarted = true;
    run.seed = Number.isFinite(Number(seed)) ? Number(seed) : Math.floor(Math.random() * 100000);
    run.fuel = maxFuel(); run.bodyY = terrainY(0, run.seed) - 38;
    running = true; raceFinished = false; profile.runs += 1; saveProfile();
    sound('engineStart');
    if (room) sound('raceStart');
    tell(room ? 'Rennen läuft! Der andere Wagen wird durchsichtig angezeigt.' : 'Fahrt gestartet. Sammle Coins und erreiche alle 1.000 Meter einen Diamanten.', 'success');
  }
  function endRun(reason) {
    running = false; gas = false; brake = false;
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
    const acceleration = (2.7 + profile.upgrades.speed * .34) * car.accel * (1 + Math.min(.25, profile.upgrades.stability * .02));
    const drag = .12 + run.speed * .018;
    run.speed += (throttle * acceleration - braking * (7.5 + profile.upgrades.stability * .12) - drag - terrainSlope * run.speed * .31) * dt;
    run.speed = Math.max(0, Math.min(max, run.speed));
    const distance = run.speed * dt;
    run.meters += distance;
    advanceDistance(distance);
    run.fuel = Math.max(0, run.fuel - dt * (.18 + throttle * .34 + run.speed * .012));
    if (run.fuel <= 0) { endRun('Tank leer. Drücke „Neue Fahrt“, um mit deinem Tank-Upgrade weiterzufahren.'); return; }

    const rearGround = terrainY(run.meters - WHEEL_BASE_M / 2, run.seed);
    const frontGround = terrainY(run.meters + WHEEL_BASE_M / 2, run.seed);
    const targetY = (rearGround + frontGround) / 2 - 60;
    if (run.bodyY === null) run.bodyY = targetY + 22;
    const slopeAngle = Math.atan2(frontGround - rearGround, WHEEL_BASE_M * PX_PER_METER);
    const stability = Math.min(.55, profile.upgrades.stability * .045) + (car.stability - 1) * .2;

    // Fast downhill transitions can launch the car; airborne motion follows gravity.
    const fallingSlope = terrainY(run.meters + 2.7, run.seed) - terrainY(run.meters, run.seed);
    if (run.bodyY > targetY + 8 && fallingSlope > 7 && run.speed > 10 && run.velocityY > -10) {
      run.velocityY = -48 - run.speed * 1.3;
    }
    const grounded = run.bodyY >= targetY + 9;
    let ay = 650;
    if (grounded) ay += (targetY - run.bodyY) * (26 + profile.upgrades.suspension * 2.1) - run.velocityY * (6.2 + profile.upgrades.suspension * .25);
    run.velocityY += ay * dt;
    run.bodyY += run.velocityY * dt;
    if (run.bodyY > targetY + 24) { run.bodyY = targetY + 24; if (run.velocityY > 0) run.velocityY *= -.18; }
    run.airborne = run.bodyY < targetY + 5;
    if (!wasAirborne && run.airborne && run.speed > 7) sound('jump');
    else if (wasAirborne && !run.airborne) sound('land');

    const angleTarget = Math.max(-.82, Math.min(.82, slopeAngle * (1.1 - stability) + (throttle ? -.045 : 0) + (braking ? .035 : 0)));
    run.angularVelocity += ((angleTarget - run.angle) * (10 + profile.upgrades.suspension * .8) - run.angularVelocity * (3.4 + profile.upgrades.stability * .35)) * dt;
    run.angle += run.angularVelocity * dt;
    run.wheelAngle += (run.speed * 2.3 * dt);

    // Obstacles are passable: the suspension and speed determine whether the hit costs time.
    const obstacleIndex = Math.floor((run.meters - 45) / 138);
    for (let i = Math.max(0, obstacleIndex - 1); i <= obstacleIndex + 1; i++) {
      if (i < 0 || run.obstaclesHit.has(i)) continue;
      const obstacle = obstacleAt(i);
      if (Math.abs(run.meters - obstacle.x) < Math.max(.55, run.speed * dt * .7)) {
        run.obstaclesHit.add(i);
        sound('bump');
        const airborneNow = run.bodyY < targetY - 8;
        if (!airborneNow && run.speed < 15) {
          run.speed *= .55;
          run.angularVelocity += (deterministic(i, run.seed + 30) - .5) * .7;
        } else {
          run.speed *= .97;
        }
      }
    }

    // Five coins form a visible row. Collected items cannot be collected twice this run.
    const coinIndex = Math.floor((run.meters - 70) / 145);
    for (let i = Math.max(0, coinIndex - 1); i <= coinIndex + 1; i++) {
      for (let part = 0; part < 5; part++) {
        const coin = coinAt(i, part);
        if (run.collected.has(coin.id) || Math.abs(run.meters - coin.x) > .85) continue;
        const coinY = terrainY(coin.x, run.seed) - coin.yOffset;
        if (Math.abs((run.bodyY + 15) - coinY) < 70) { run.collected.add(coin.id); profile.coins += 15; sound('coin'); }
      }
    }

    if (Math.abs(run.angle) > 1.28 || run.bodyY > (rearGround + frontGround) / 2 - 2) {
      run.crash = true; run.speed = 0; endRun('Auto umgekippt! Verbessere Balance oder Federung und starte eine neue Fahrt.');
    }
    if (room && room.status === 'playing' && run.meters >= 1000 && !raceFinished) finishRace();
  }

  function drawBackground(w, h) {
    const gradient = ctx.createLinearGradient(0, 0, 0, h);
    gradient.addColorStop(0, '#9bd8ff'); gradient.addColorStop(.64, '#e8f7ff'); gradient.addColorStop(1, '#e8f3d9');
    ctx.fillStyle = gradient; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#fff4bd'; ctx.beginPath(); ctx.arc(820, 74, 34, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 6; i++) {
      const x = ((i * 230 - (run.meters * 1.2) % 230) + 1150) % 1150 - 70;
      const y = 55 + (i % 3) * 34;
      ctx.fillStyle = 'rgba(255,255,255,.82)';
      ctx.beginPath(); ctx.ellipse(x, y, 34, 10, 0, 0, Math.PI * 2); ctx.ellipse(x + 21, y - 5, 23, 12, 0, 0, Math.PI * 2); ctx.ellipse(x + 43, y + 1, 29, 9, 0, 0, Math.PI * 2); ctx.fill();
    }
    // Layered mountain silhouettes, with gentle parallax.
    for (let layer = 0; layer < 2; layer++) {
      const shift = (run.meters * (layer ? 1.5 : .65)) % 420;
      ctx.fillStyle = layer ? '#9ccbbd' : '#b5d7e8';
      ctx.beginPath(); ctx.moveTo(0, 275);
      for (let x = -420; x <= 1450; x += 35) {
        const world = x + shift;
        const y = 190 + Math.sin(world * .007 + layer) * (layer ? 26 : 39) + Math.sin(world * .019) * 9;
        ctx.lineTo(x, y);
      }
      ctx.lineTo(w, 320); ctx.lineTo(0, 320); ctx.closePath(); ctx.fill();
    }
  }
  function drawTrack(w, h) {
    const startM = Math.max(0, run.meters - VIEW_CAR_X / PX_PER_METER - 10);
    const endM = run.meters + (w - VIEW_CAR_X) / PX_PER_METER + 18;
    ctx.beginPath();
    for (let m = Math.floor(startM * 2) / 2; m <= endM; m += .5) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER;
      const y = terrainY(m, run.seed);
      if (m === Math.floor(startM * 2) / 2) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.lineTo(w + 20, h + 30); ctx.lineTo(-20, h + 30); ctx.closePath();
    const dirt = ctx.createLinearGradient(0, 250, 0, h);
    dirt.addColorStop(0, '#7b9f4f'); dirt.addColorStop(.08, '#6d8140'); dirt.addColorStop(1, '#465a36');
    ctx.fillStyle = dirt; ctx.fill();
    ctx.beginPath();
    for (let m = Math.floor(startM * 2) / 2; m <= endM; m += .5) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed);
      if (m === Math.floor(startM * 2) / 2) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#e3d39a'; ctx.lineWidth = 9; ctx.stroke();
    ctx.strokeStyle = '#5c6e3c'; ctx.lineWidth = 3; ctx.stroke();
    // Small grass tufts create a little motion and depth.
    for (let m = Math.floor(startM / 5) * 5; m <= endM; m += 5) {
      const x = VIEW_CAR_X + (m - run.meters) * PX_PER_METER, y = terrainY(m, run.seed);
      ctx.strokeStyle = '#567b40'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, y - 1); ctx.lineTo(x - 3, y - 8); ctx.moveTo(x, y - 1); ctx.lineTo(x + 4, y - 7); ctx.stroke();
    }
    const first = Math.max(0, Math.floor((run.meters - 50) / 138) - 1);
    for (let i = first; i < first + 8; i++) {
      const obstacle = obstacleAt(i); const x = VIEW_CAR_X + (obstacle.x - run.meters) * PX_PER_METER;
      if (x < -40 || x > w + 40) continue;
      const y = terrainY(obstacle.x, run.seed);
      if (obstacle.type === 'rock') {
        ctx.fillStyle = '#71808b'; ctx.beginPath(); ctx.moveTo(x - 15, y); ctx.lineTo(x - 11, y - 14 * obstacle.scale); ctx.lineTo(x + 2, y - 22 * obstacle.scale); ctx.lineTo(x + 15, y - 8 * obstacle.scale); ctx.lineTo(x + 17, y); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,.4)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x - 8, y - 12); ctx.lineTo(x + 3, y - 18); ctx.stroke();
      } else {
        ctx.fillStyle = '#a86c3b'; ctx.fillRect(x - 13, y - 20 * obstacle.scale, 26, 20 * obstacle.scale); ctx.strokeStyle = '#754627'; ctx.lineWidth = 2; ctx.strokeRect(x - 13, y - 20 * obstacle.scale, 26, 20 * obstacle.scale);
      }
    }
    const groups = Math.max(0, Math.floor((run.meters - 50) / 145) - 1);
    for (let i = groups; i < groups + 8; i++) for (let part = 0; part < 5; part++) {
      const coin = coinAt(i, part); if (run.collected.has(coin.id)) continue;
      const x = VIEW_CAR_X + (coin.x - run.meters) * PX_PER_METER;
      if (x < -20 || x > w + 20) continue;
      const y = terrainY(coin.x, run.seed) - coin.yOffset;
      ctx.fillStyle = '#f6c544'; ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#b77b13'; ctx.lineWidth = 2; ctx.stroke(); ctx.fillStyle = '#fff3b7'; ctx.beginPath(); ctx.arc(x - 2, y - 2, 2, 0, Math.PI * 2); ctx.fill();
    }
    if (room) {
      const finishX = VIEW_CAR_X + (1000 - run.meters) * PX_PER_METER;
      if (finishX > -40 && finishX < w + 40) {
        const groundY = terrainY(1000, run.seed);
        ctx.save();
        ctx.strokeStyle = '#f7fbff'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(finishX, groundY - 96); ctx.lineTo(finishX, groundY + 2); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.fillRect(finishX + 2, groundY - 94, 48, 30);
        const cell = 6;
        for (let row = 0; row < 5; row++) for (let col = 0; col < 8; col++) {
          if ((row + col) % 2 === 0) { ctx.fillStyle = '#1b2936'; ctx.fillRect(finishX + 2 + col * cell, groundY - 94 + row * cell, cell, cell); }
        }
        ctx.fillStyle = '#173b5b'; ctx.font = '900 15px system-ui'; ctx.textAlign = 'center'; ctx.fillText('ZIEL', finishX + 25, groundY - 105);
        ctx.restore();
      }
    }
  }
  function drawWheel(x, y) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(run.wheelAngle);
    ctx.fillStyle = '#202b36'; ctx.beginPath(); ctx.arc(0, 0, RADIUS + 3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#c9d4db'; ctx.beginPath(); ctx.arc(0, 0, RADIUS - 3, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#536477'; ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) { ctx.rotate(Math.PI / 3); ctx.beginPath(); ctx.moveTo(0, -3); ctx.lineTo(0, -RADIUS + 4); ctx.stroke(); }
    ctx.fillStyle = '#526375'; ctx.beginPath(); ctx.arc(0, 0, 3, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawCar(x, y, angle, car, ghost = false) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(angle);
    if (ghost) ctx.globalAlpha = .38;
    const color = car.color;
    // Suspension links.
    ctx.strokeStyle = '#35495c'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(-32, 19); ctx.lineTo(-35, 29); ctx.moveTo(34, 19); ctx.lineTo(36, 29); ctx.stroke();
    drawWheel(-35, 26); drawWheel(36, 26);
    ctx.fillStyle = color; ctx.strokeStyle = '#20374a'; ctx.lineWidth = 2.2;
    ctx.beginPath();
    if (car.name === CARS.jeep.name) {
      ctx.moveTo(-58, 12); ctx.lineTo(-54, -8); ctx.lineTo(-38, -18); ctx.lineTo(27, -18); ctx.lineTo(48, -5); ctx.lineTo(57, 12); ctx.closePath();
    } else {
      ctx.moveTo(-58, 12); ctx.lineTo(-45, -1); ctx.lineTo(-25, -12); ctx.lineTo(12, -16); ctx.lineTo(44, -7); ctx.lineTo(59, 8); ctx.lineTo(54, 14); ctx.closePath();
    }
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#c8e8f8'; ctx.strokeStyle = '#37516a'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(-27, -14); ctx.lineTo(-15, -29); ctx.lineTo(9, -29); ctx.lineTo(24, -15); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff4cc'; ctx.fillRect(48, -4, 8, 5);
    ctx.fillStyle = '#d84c48'; ctx.fillRect(-57, -1, 6, 6);
    ctx.fillStyle = 'rgba(255,255,255,.28)'; ctx.fillRect(-21, -10, 28, 3);
    ctx.restore();
  }
  function drawAmbient(w, h) {
    const t = gameTime;
    // Occasional small birds crossing the sky.
    const birdCycle = (t * 18) % (w + 130) - 70;
    const birdY = 76 + Math.sin(t * 1.9) * 9;
    ctx.save(); ctx.translate(birdCycle, birdY); ctx.strokeStyle = '#344b60'; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(-9, 2); ctx.quadraticCurveTo(-3, -7 - Math.sin(t * 7) * 4, 0, 1); ctx.quadraticCurveTo(4, -7 + Math.sin(t * 7) * 4, 10, 2); ctx.stroke(); ctx.restore();
    // A plane passes through every ~28 seconds; it is decoration only.
    const planeCycle = (t % 28) / 28;
    if (planeCycle < .55) {
      const x = planeCycle / .55 * (w + 220) - 110, y = 48 + Math.sin(t * .22) * 12;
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
      const y = terrainY(otherMeters, run.seed) - 38 + 22;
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
    const w = 1000, h = 430;
    ctx.clearRect(0, 0, w, h);
    drawBackground(w, h); drawAmbient(w, h); drawTrack(w, h);
    const ground = (terrainY(run.meters - WHEEL_BASE_M / 2, run.seed) + terrainY(run.meters + WHEEL_BASE_M / 2, run.seed)) / 2;
    drawGhost(w);
    drawCar(VIEW_CAR_X, run.bodyY ?? ground - 38, run.angle, selectedCar(), false);
    ctx.fillStyle = 'rgba(15,35,54,.68)'; ctx.font = 'bold 14px system-ui'; ctx.textAlign = 'left';
    ctx.fillText(`${Math.floor(run.meters)} m`, 18, 27);
    if (!running && !room) {
      ctx.fillStyle = 'rgba(255,255,255,.86)'; ctx.fillRect(268, 155, 465, 88);
      ctx.fillStyle = '#1c3953'; ctx.font = 'bold 22px system-ui'; ctx.textAlign = 'center'; ctx.fillText(run.crash ? 'Fahrt beendet' : 'Bereit für die nächste Fahrt?', 500, 191);
      ctx.font = '13px system-ui'; ctx.fillText('Drücke „Neue Fahrt“ und halte rechts GAS gedrückt.', 500, 218);
    } else if (room && room.status === 'waiting') {
      ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(265, 160, 470, 74); ctx.fillStyle = '#1c3953'; ctx.font = 'bold 20px system-ui'; ctx.textAlign = 'center'; ctx.fillText('Warte auf den zweiten Fahrer …', 500, 190); ctx.font = '13px system-ui'; ctx.fillText('Teile den Raumcode mit deinem Gegner.', 500, 214);
    }
  }
  function updateUi() {
    const set = (id, value) => { const el = $(id); if (el) el.textContent = value; };
    set('carMeters', Math.floor(run.meters).toLocaleString('de-DE') + ' m');
    set('carSpeed', Math.round(run.speed * 3.6) + ' km/h');
    set('carCoins', profile.coins.toLocaleString('de-DE'));
    set('carDiamonds', profile.diamonds.toLocaleString('de-DE'));
    set('carFuel', Math.round(run.fuel) + ' %');
    const fuel = $('carFuelFill'); if (fuel) fuel.style.width = `${Math.max(0, Math.min(100, run.fuel / maxFuel() * 100))}%`;
    set('carSelectedName', selectedCar().name);
    set('carTotalMeters', Math.floor(profile.totalMeters).toLocaleString('de-DE') + ' m gesamt');
    set('carRaceOpponent', opponent ? `${Math.floor(Number(opponent.distance) || 0)} m` : (room?.status === 'waiting' ? 'Wartet' : '–'));
    const garage = $('carGarage');
    if (garage) {
      garage.replaceChildren();
      Object.entries(CARS).forEach(([id, car]) => {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'carGarageItem' + (profile.selected === id ? ' selected' : '') + (!profile.unlocked.includes(id) ? ' locked' : '');
        const title = document.createElement('strong'); title.textContent = profile.unlocked.includes(id) ? car.name : '🔒 ' + car.name;
        const meta = document.createElement('small'); meta.textContent = profile.unlocked.includes(id) ? `${car.rarity} · max. ${car.maxSpeed} m/s` : `${car.rarity} · aus Kiste ziehen`;
        button.append(title, meta); button.disabled = !profile.unlocked.includes(id); button.addEventListener('click', () => chooseCar(id)); garage.append(button);
      });
    }
    const upgrades = $('carUpgrades');
    if (upgrades) {
      upgrades.replaceChildren();
      Object.entries(UPGRADE_INFO).forEach(([type, info]) => {
        const level = profile.upgrades[type] || 0, price = upgradeCost(type);
        const button = document.createElement('button'); button.type = 'button'; button.className = 'carUpgrade'; button.disabled = level >= 10 || profile.coins < price;
        const title = document.createElement('strong'); title.textContent = `${info.title} · ${level}/10`;
        const meta = document.createElement('small'); meta.textContent = level >= 10 ? 'Maximalstufe erreicht' : `${price.toLocaleString('de-DE')} Coins · ${info.desc}`;
        button.append(title, meta); button.addEventListener('click', () => buyUpgrade(type)); upgrades.append(button);
      });
    }
    const crateButton = $('carOpenCrate'); if (crateButton) { crateButton.disabled = profile.diamonds < 1; crateButton.textContent = `🎁 Kiste öffnen · 1 Diamant (${profile.diamonds})`; }
    const startButton = $('carStartButton'); if (startButton) startButton.disabled = running || Boolean(room && room.status === 'playing');
    const pauseButton = $('carPauseButton'); if (pauseButton) pauseButton.disabled = !running;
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
    const down = event => { event.preventDefault(); setter(true); if (id === 'carBrake') sound('brake'); button.classList.add('isPressed'); try { button.setPointerCapture(event.pointerId); } catch {} };
    const up = event => { event.preventDefault(); setter(false); button.classList.remove('isPressed'); };
    button.addEventListener('pointerdown', down); button.addEventListener('pointerup', up); button.addEventListener('pointercancel', up); button.addEventListener('lostpointercapture', up);
    button.addEventListener('contextmenu', event => event.preventDefault());
  }
  function bindUi() {
    bindPedal('carGas', value => { gas = value; if (value && !running && !room) startRun(); });
    bindPedal('carBrake', value => { brake = value; if (value && !running && !room) startRun(); });
    $('carStartButton')?.addEventListener('click', () => { if (!room) startRun(); });
    $('carPauseButton')?.addEventListener('click', () => endRun('Fahrt pausiert. Drücke „Neue Fahrt“, um weiterzufahren.'));
    $('carNewRunButton')?.addEventListener('click', () => { if (room) { tell('In einem Rennen kann der Lauf nicht einseitig neu gestartet werden.', 'error'); return; } startRun(); });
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
    raceFinished = true; running = false; gas = false; brake = false;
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
