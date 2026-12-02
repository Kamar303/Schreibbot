/* Schreibbot Arcade sound engine v154.
 * Robust mobile-browser unlock: effects are queued until AudioContext is running.
 * No remote audio assets, keys or CDN are required.
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'schreibbot-arcade-audio-v154';
  let context = null;
  let master = null;
  let enabled = true;
  let volume = 0.90;
  let engine = null;
  let lastSkidAt = 0;
  let bound = false;
  let resumePromise = null;
  let engineResumePending = false;
  let engineResumeRetryAt = 0;
  let pendingTones = [];
  let audioStatus = 'Tippe auf „Ton testen“, um den Sound zu aktivieren.';

  try {
    const saved = JSON.parse(global.localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      enabled = saved.enabled !== false;
      if (Number.isFinite(Number(saved.volume))) volume = Math.max(0, Math.min(1, Number(saved.volume)));
    }
  } catch { /* Audio settings are optional. */ }

  function persist() {
    try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify({ enabled, volume })); }
    catch { /* Private browsing may disable local storage. */ }
  }

  function setStatus(message) {
    audioStatus = message;
    ['carSoundStatus', 'towerSoundStatus'].forEach(id => {
      const el = global.document?.getElementById(id);
      if (el) el.textContent = message;
    });
  }

  function getContext() {
    if (context) return context;
    const AudioContextClass = global.AudioContext || global.webkitAudioContext;
    if (typeof AudioContextClass !== 'function') {
      setStatus('Dieser Browser stellt keine Web-Audio-Ausgabe bereit.');
      return null;
    }
    try {
      try { context = new AudioContextClass({ latencyHint: 'interactive' }); }
      catch { context = new AudioContextClass(); }
      context.onstatechange = () => {
        if (context?.state === 'running') { flushPendingTones(); setStatus(enabled ? 'Audio ist aktiv.' : 'Sounds sind ausgeschaltet.'); }
        else if (context) setStatus('Audio ist pausiert. Tippe auf „Ton testen“, um es erneut zu aktivieren.');
      };
      master = context.createGain();
      master.gain.value = enabled ? Math.max(.001, volume) : 0;
      master.connect(context.destination);
      setStatus(context.state === 'running' ? 'Audio ist aktiv.' : 'Audio wartet auf eine Berührung.');
      return context;
    } catch (error) {
      console.warn('Arcade-Sound konnte nicht initialisiert werden:', error);
      context = null;
      master = null;
      setStatus('Audio konnte nicht initialisiert werden.');
      return null;
    }
  }

  function flushPendingTones() {
    if (!context || context.state !== 'running' || !pendingTones.length) return;
    const queued = pendingTones.splice(0, pendingTones.length);
    queued.forEach(item => scheduleTone(context, item.frequency, item.duration, item.options));
  }

  function unlock() {
    const audio = getContext();
    if (!audio) return Promise.resolve(false);
    if (audio.state === 'running') {
      flushPendingTones();
      setStatus(enabled ? 'Audio ist aktiv.' : 'Sounds sind ausgeschaltet.');
      return Promise.resolve(true);
    }
    if (!resumePromise) {
      try {
        resumePromise = Promise.resolve(audio.resume()).then(() => audio.state === 'running').catch(error => {
          console.warn('Arcade-Audio konnte nicht freigegeben werden:', error);
          return false;
        }).finally(() => { resumePromise = null; });
      } catch (error) {
        console.warn('Arcade-Audio konnte nicht freigegeben werden:', error);
        resumePromise = Promise.resolve(false).finally(() => { resumePromise = null; });
      }
    }
    return resumePromise.then(ok => {
      if (ok && audio.state === 'running') {
        flushPendingTones();
        setStatus(enabled ? 'Audio ist aktiv.' : 'Sounds sind ausgeschaltet.');
        return true;
      }
      setStatus('Audio ist noch blockiert. Tippe erneut auf „Ton testen“ und prüfe die Medienlautstärke des Geräts.');
      return false;
    });
  }

  function setVolume(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return;
    volume = Math.max(0, Math.min(1, numeric / 100));
    const audio = getContext();
    if (master && audio) master.gain.setTargetAtTime(enabled ? volume : 0, audio.currentTime, .035);
    persist();
    updateControls();
  }

  function updateControls() {
    ['carSoundToggle', 'towerSoundToggle'].forEach(id => {
      const button = global.document?.getElementById(id);
      if (!button) return;
      button.textContent = enabled ? '🔊 Sounds an' : '🔇 Sounds aus';
      button.setAttribute('aria-pressed', String(enabled));
      button.title = enabled ? 'Soundeffekte ausschalten' : 'Soundeffekte einschalten';
    });
    ['carSoundVolume', 'towerSoundVolume'].forEach(id => {
      const slider = global.document?.getElementById(id);
      if (slider && Number(slider.value) !== Math.round(volume * 100)) slider.value = String(Math.round(volume * 100));
      if (slider) slider.disabled = !enabled;
    });
    ['carSoundVolumeValue'].forEach(id => {
      const label = global.document?.getElementById(id);
      if (label) label.textContent = `${Math.round(volume * 100)} %`;
    });
    ['carSoundStatus', 'towerSoundStatus'].forEach(id => {
      const el = global.document?.getElementById(id);
      if (el && !el.textContent) el.textContent = audioStatus;
    });
  }

  function stopEngine() {
    if (!engine) return;
    const old = engine;
    engine = null;
    const audio = context;
    if (!audio) return;
    const now = audio.currentTime;
    try {
      old.gain.gain.cancelScheduledValues(now);
      old.gain.gain.setTargetAtTime(0, now, .045);
      old.oscillator.stop(now + .2);
      old.harmonic.stop(now + .2);
    } catch { /* Already stopped. */ }
  }

  function startEngineSound(audio, speed, throttle, braking) {
    if (!enabled || !audio || audio.state !== 'running') return;
    if (!engine) {
      try {
        const oscillator = audio.createOscillator();
        const harmonic = audio.createOscillator();
        const filter = audio.createBiquadFilter();
        const gain = audio.createGain();
        oscillator.type = 'sawtooth';
        harmonic.type = 'triangle';
        filter.type = 'lowpass';
        filter.frequency.value = 180;
        gain.gain.value = 0;
        oscillator.connect(filter);
        harmonic.connect(filter);
        filter.connect(gain);
        gain.connect(master);
        oscillator.start();
        harmonic.start();
        engine = { oscillator, harmonic, filter, gain };
      } catch (error) {
        console.warn('Motor-Sound konnte nicht gestartet werden:', error);
        stopEngine();
        return;
      }
    }
    const velocity = Math.max(0, Math.min(45, Number(speed) || 0));
    const accelerating = throttle ? 1 : 0;
    const now = audio.currentTime;
    const baseFrequency = 76 + velocity * 5.0 + accelerating * 48;
    engine.oscillator.frequency.setTargetAtTime(baseFrequency, now, .08);
    engine.harmonic.frequency.setTargetAtTime(baseFrequency * 2.04, now, .08);
    engine.filter.frequency.setTargetAtTime(520 + velocity * 25 + accelerating * 280, now, .1);
    const intensity = Math.min(.27, .095 + velocity * .0032 + accelerating * .055);
    engine.gain.gain.setTargetAtTime(intensity, now, .12);

    if (braking && velocity > 13 && now - lastSkidAt > 1.15) {
      lastSkidAt = now;
      play('skid');
    }
  }

  function setEngine(isRunning, speed, throttle, braking) {
    if (!enabled || !isRunning) { stopEngine(); return; }
    const audio = getContext();
    if (!audio) return;
    if (audio.state !== 'running') {
      const now = Date.now();
      if (!engineResumePending && now >= engineResumeRetryAt) {
        engineResumePending = true;
        engineResumeRetryAt = now + 900;
        unlock().then(ok => {
          engineResumePending = false;
          if (ok && enabled && isRunning) startEngineSound(context, speed, throttle, braking);
        });
      }
      return;
    }
    startEngineSound(audio, speed, throttle, braking);
  }

  function scheduleTone(audio, frequency, duration, options = {}) {
    if (!audio || audio.state !== 'running' || !master || !enabled) return false;
    try {
      const now = audio.currentTime + Math.max(0, Number(options.delay) || 0);
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const filter = audio.createBiquadFilter();
      oscillator.type = options.type || 'sine';
      oscillator.frequency.setValueAtTime(Math.max(30, frequency), now);
      if (options.endFrequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, options.endFrequency), now + duration);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(options.filter || 4200, now);
      gain.gain.setValueAtTime(.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(.0002, Math.min(.22, options.gain || .075)), now + Math.min(.018, duration * .2));
      gain.gain.exponentialRampToValueAtTime(.0001, now + Math.max(.035, duration));
      oscillator.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      oscillator.start(now);
      oscillator.stop(now + duration + .025);
      oscillator.onended = () => { try { oscillator.disconnect(); filter.disconnect(); gain.disconnect(); } catch {} };
      return true;
    } catch (error) {
      console.warn('Soundeffekt konnte nicht abgespielt werden:', error);
      return false;
    }
  }

  function tone(frequency, duration, options = {}) {
    if (!enabled) return false;
    const audio = getContext();
    if (!audio) return false;
    if (audio.state === 'running') return scheduleTone(audio, frequency, duration, options);
    if (pendingTones.length >= 64) pendingTones.shift();
    pendingTones.push({ frequency, duration, options: { ...options } });
    unlock();
    return true;
  }

  function chord(notes, duration = .18, spacing = .075, type = 'sine') {
    notes.forEach((note, index) => tone(note, duration, { delay: index * spacing, type, gain: .115 }));
  }

  function play(name) {
    if (!enabled) return false;
    switch (name) {
      case 'test':
        chord([523, 659, 784, 1047], .24, .12, 'sine');
        tone(880, .28, { delay: .48, gain: .21, type: 'triangle' });
        break;
      case 'coin':
        tone(988, .075, { gain: .09, type: 'sine' });
        tone(1480, .105, { delay: .055, gain: .08, type: 'sine' });
        break;
      case 'diamond':
        chord([660, 880, 1175, 1568], .18, .085, 'sine');
        break;
      case 'upgrade':
      case 'towerUpgrade':
        chord([440, 554, 659, 880], .2, .085, 'triangle');
        break;
      case 'rankUp':
        chord([523, 659, 784, 1047, 1319], .24, .1, 'sine');
        break;
      case 'crate':
        chord([260, 390, 520, 780], .13, .065, 'triangle');
        break;
      case 'rareCar':
        chord([523, 659, 784, 1047, 1319, 1568], .26, .12, 'sine');
        break;
      case 'carSelect':
      case 'select':
        tone(620, .07, { gain: .035, type: 'triangle' });
        break;
      case 'engineStart':
        tone(58, .34, { endFrequency: 132, gain: .085, type: 'sawtooth', filter: 650 });
        tone(110, .23, { delay: .18, endFrequency: 185, gain: .045, type: 'triangle' });
        break;
      case 'brake':
        tone(310, .16, { endFrequency: 110, gain: .05, type: 'triangle', filter: 900 });
        break;
      case 'skid':
        tone(1180, .22, { endFrequency: 760, gain: .025, type: 'sawtooth', filter: 1900 });
        break;
      case 'jump':
        tone(260, .19, { endFrequency: 610, gain: .045, type: 'triangle' });
        break;
      case 'land':
        tone(92, .16, { endFrequency: 48, gain: .08, type: 'sine', filter: 500 });
        tone(185, .09, { gain: .025, type: 'triangle' });
        break;
      case 'bump':
        tone(135, .12, { endFrequency: 70, gain: .06, type: 'square', filter: 520 });
        break;
      case 'treeFall':
        tone(92, .42, { endFrequency: 38, gain: .075, type: 'triangle', filter: 380 });
        tone(210, .16, { delay: .12, endFrequency: 65, gain: .04, type: 'square', filter: 500 });
        break;
      case 'bridge':
        tone(170, .24, { endFrequency: 95, gain: .04, type: 'triangle', filter: 650 });
        tone(340, .12, { delay: .08, endFrequency: 220, gain: .025, type: 'sine' });
        break;
      case 'loop':
        tone(240, .82, { endFrequency: 980, gain: .055, type: 'sawtooth', filter: 1500 });
        tone(460, .58, { delay: .16, endFrequency: 125, gain: .038, type: 'triangle' });
        break;
      case 'crash':
        chord([180, 125, 78], .2, .07, 'sawtooth');
        break;
      case 'raceStart':
        chord([520, 520, 880], .14, .2, 'square');
        break;
      case 'finish':
      case 'victory':
        chord([523, 659, 784, 1047], .25, .12, 'sine');
        break;
      case 'raceWin':
        chord([659, 784, 988, 1319, 1568], .28, .105, 'sine');
        break;
      case 'raceLose':
      case 'defeat':
        chord([392, 330, 262, 196], .22, .13, 'triangle');
        break;
      case 'towerStart':
        chord([440, 660, 880], .16, .09, 'triangle');
        break;
      case 'troopsSend':
        tone(240, .18, { endFrequency: 420, gain: .045, type: 'triangle' });
        tone(120, .16, { delay: .045, endFrequency: 190, gain: .035, type: 'sine' });
        break;
      case 'enemySend':
        tone(180, .17, { endFrequency: 110, gain: .03, type: 'triangle' });
        break;
      case 'enemyUpgrade':
        tone(255, .13, { endFrequency: 390, gain: .028, type: 'triangle' });
        break;
      case 'troopsArrive':
        tone(360, .1, { endFrequency: 540, gain: .04, type: 'sine' });
        break;
      case 'capture':
        chord([392, 587, 784, 1175], .19, .085, 'triangle');
        break;
      case 'target':
        tone(740, .075, { gain: .04, type: 'sine' });
        break;
      case 'toggleOn':
        tone(720, .09, { gain: .035, type: 'sine' });
        break;
      default:
        return false;
    }
    return true;
  }

  function toggle() {
    enabled = !enabled;
    persist();
    if (!enabled) {
      if (master && context) master.gain.setTargetAtTime(0, context.currentTime, .035);
      stopEngine();
      setStatus('Sounds sind ausgeschaltet.');
    } else {
      const audio = getContext();
      if (master && audio) master.gain.setTargetAtTime(volume, audio.currentTime, .035);
      unlock().then(ok => { if (ok) play('toggleOn'); });
    }
    updateControls();
  }

  function testSound() {
    if (!enabled) {
      setStatus('Schalte zuerst „Sounds an“ ein.');
      return;
    }
    setStatus('Audio wird aktiviert …');
    unlock().then(ok => {
      if (ok) {
        play('test');
        setStatus('Testton abgespielt. Falls du nichts hörst: Medienlautstärke erhöhen und Sounds einschalten.');
      }
    });
  }

  function bindControls() {
    if (bound || !global.document) return;
    bound = true;
    ['carSoundToggle', 'towerSoundToggle'].forEach(id => {
      global.document.getElementById(id)?.addEventListener('click', toggle);
    });
    ['carSoundVolume', 'towerSoundVolume'].forEach(id => {
      global.document.getElementById(id)?.addEventListener('input', event => {
        unlock();
        setVolume(event.currentTarget.value);
      });
    });
    ['carSoundTest', 'towerSoundTest'].forEach(id => {
      global.document.getElementById(id)?.addEventListener('click', testSound);
    });
    const gestureUnlock = () => { unlock().then(ok => { if (ok && engineResumePending) engineResumePending = false; }); };
    global.document.addEventListener('pointerdown', gestureUnlock, { capture: true, passive: true });
    global.document.addEventListener('touchstart', gestureUnlock, { capture: true, passive: true });
    global.document.addEventListener('keydown', gestureUnlock, true);
    global.document.addEventListener('visibilitychange', () => {
      if (!global.document.hidden && context && context.state !== 'running') setStatus('Tippe auf „Ton testen“, um Audio wieder zu aktivieren.');
    });
    updateControls();
  }

  const api = {
    play, setEngine, stopEngine, unlock, setVolume,
    getVolume: () => volume,
    toggle,
    isEnabled: () => enabled,
    getStatus: () => ({ state: context?.state || 'not-created', enabled, volume, pending: pendingTones.length, supported: Boolean(global.AudioContext || global.webkitAudioContext) }),
    bindControls
  };
  global.SchreibbotArcadeAudio = api;
  bindControls();
})(window);
