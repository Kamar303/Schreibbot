const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createTowerHarness() {
  const sourcePath = path.join(__dirname, '..', 'tower-game.js');
  let source = fs.readFileSync(sourcePath, 'utf8');
  const exportLine = '  global.SchreibbotTowerGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshLeaderboard, refreshPublicRooms };';
  assert.ok(source.includes(exportLine), 'tower-game.js export line changed; update the test harness');
  source = source.replace(exportLine, `  global.__towerTest = {
    initialState,
    simulate,
    applySend,
    applyUpgrade,
    resolveMove,
    updateUi,
    getState: () => state,
    setState: value => { state = value; useMapForState(state); },
    setSide: value => { mySide = value; },
    setSelection: indices => { selectedSources = [...indices]; selectedSource = selectedSources[0] ?? null; }
  };\n${exportLine}`);

  const elements = new Map();
  elements.set('towerUpgradeButton', { disabled: true, textContent: '' });
  const sandbox = {
    console,
    URLSearchParams,
    Math,
    Date,
    Set,
    Map,
    JSON,
    document: { getElementById: id => elements.get(id) || null },
    __testElements: elements,
    localStorage: {
      getItem: () => null,
      setItem: () => {}
    }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'tower-game.js' });
  sandbox.__towerTest.upgradeButton = sandbox.__testElements.get('towerUpgradeButton');
  return sandbox.__towerTest;
}

function startState(api) {
  const state = api.initialState(1);
  state.status = 'playing';
  api.setSide('p1');
  api.setState(state);
  return state;
}

function runSeconds(api, seconds) {
  const steps = Math.round(seconds * 4);
  for (let i = 0; i < steps; i += 1) api.simulate(0.25);
}

test('a full level-1 tower stays at its cap until troops are sent', () => {
  const api = createTowerHarness();
  const state = startState(api);
  const tower = state.towers[0];
  tower.troops = 17;
  tower.troopsGenerated = 17;
  tower.troopCap = 17;

  runSeconds(api, 6);

  assert.equal(tower.troops, 17);
});

test('a tower refills after sending troops even when the old lifetime quota was reached', () => {
  const api = createTowerHarness();
  const state = startState(api);
  const tower = state.towers[0];
  tower.troops = 17;
  tower.troopsGenerated = 17;
  tower.troopCap = 17;

  assert.equal(api.applySend('p1', 0, 1, 8), true);
  assert.equal(tower.troops, 9);
  // The travelling squad is irrelevant to this isolated recruitment regression test.
  state.moves = [];

  runSeconds(api, 8);

  assert.equal(tower.troops, 17);
  assert.ok(tower.troopsGenerated > 17, 'legacy counter may grow but must not block recruitment');
});

test('17 troops are enough to upgrade and the upgraded tower refills to its higher cap', () => {
  const api = createTowerHarness();
  const state = startState(api);
  const tower = state.towers[0];
  tower.troops = 17;
  tower.troopsGenerated = 17;
  tower.troopCap = 17;

  assert.equal(api.applyUpgrade('p1', 0), true);
  assert.equal(tower.troops, 11);
  assert.equal(tower.pendingLevel, 2);

  runSeconds(api, 4);
  assert.equal(tower.level, 2);
  assert.equal(tower.troopCap, 19);
  runSeconds(api, 8);

  assert.equal(tower.troops, 19);
});


test('the upgrade button is enabled for one selected owned tower with 17 troops', () => {
  const api = createTowerHarness();
  const state = startState(api);
  state.towers[0].troops = 17;
  api.setSelection([0]);

  api.updateUi();

  assert.equal(api.upgradeButton.disabled, false);
  assert.match(api.upgradeButton.textContent, /6 Truppen/);
});

test('the upgrade button explains that only one tower can be selected for an upgrade', () => {
  const api = createTowerHarness();
  const state = startState(api);
  state.towers[0].troops = 17;
  state.towers[1].owner = 'p1';
  state.towers[1].troops = 17;
  api.setSelection([0, 1]);

  api.updateUi();

  assert.equal(api.upgradeButton.disabled, true);
  assert.match(api.upgradeButton.textContent, /1 Turm auswählen/);
});

test('a newly captured tower recruits up to its normal capacity', () => {
  const api = createTowerHarness();
  const state = startState(api);
  const captured = state.towers[1];
  const defenders = captured.troops;

  assert.equal(api.resolveMove({ to: 1, owner: 'p1', count: defenders + 2 }), true);
  assert.equal(captured.owner, 'p1');
  assert.equal(captured.troops, 2);
  const expectedCap = captured.troopCap;
  runSeconds(api, expectedCap);

  assert.equal(captured.troops, expectedCap);
});
