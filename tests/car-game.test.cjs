const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function createCarHarness() {
  const sourcePath = path.join(__dirname, '..', 'car-game.js');
  let source = fs.readFileSync(sourcePath, 'utf8');
  const exportLine = '  global.SchreibbotCarGame = { init, setActive, hasActiveRoom: () => Boolean(room), leaveRoom, refreshPublicRooms };';
  assert.ok(source.includes(exportLine), 'car-game.js export line changed; update the test harness');
  source = source.replace(exportLine, `  global.__carTest = { isNearRampLaunch };\n${exportLine}`);
  const sandbox = {
    console,
    URLSearchParams,
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'car-game.js' });
  return sandbox.__carTest;
}

test('a ramp jump can still trigger after the car has stopped near the take-off marker', () => {
  const { isNearRampLaunch } = createCarHarness();
  assert.equal(isNearRampLaunch(100, 100), true);
  assert.equal(isNearRampLaunch(100, 96), true);
  assert.equal(isNearRampLaunch(100, 104), true);
  assert.equal(isNearRampLaunch(100, 94), false);
  assert.equal(isNearRampLaunch(100, 106), false);
});

test('invalid ramp positions never activate a jump window', () => {
  const { isNearRampLaunch } = createCarHarness();
  assert.equal(isNearRampLaunch(Number.NaN, 100), false);
  assert.equal(isNearRampLaunch(100, Number.NaN), false);
});
