const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const createdCanvases = [];
function makeCanvas(width = 220, height = 140) {
  const canvas = { width, height };
  const ctx = {
    canvas,
    drawImage() {},
    getImageData(_x, _y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = data[i + 1] = data[i + 2] = 255;
        data[i + 3] = 255;
      }
      return { data, width: w, height: h };
    },
    putImageData() {}
  };
  canvas.getContext = () => ctx;
  createdCanvases.push(canvas);
  return canvas;
}

const fakeDocument = { createElement: tag => tag === 'canvas' ? makeCanvas() : {} };
const sandbox = { window: {}, document: fakeDocument, console, Blob, TextEncoder, Uint8Array, atob: global.atob };
vm.runInNewContext(
  fs.readFileSync(path.join(__dirname, '..', 'worksheet-converter.js'), 'utf8'),
  sandbox,
  { filename: 'worksheet-converter.js' }
);
const converter = sandbox.window.SchreibbotWorksheet;
const sourcePage = makeCanvas();
const drawCalls = [];
const options = mode => ({
  mode,
  smart: false,
  scale: 1,
  known: [],
  draw: (_ctx, text) => drawCalls.push(text)
});

(async () => {
  const mixedLines = [
    { text: 'meine Handschrift', recognitionSource: 'htr-line-crop', printed: false, classificationKnown: false, left: 10, top: 10, right: 100, bottom: 28 },
    { text: 'gedruckte HTR-Zeile', recognitionSource: 'htr-line-crop', engine: 'Tesseract (Druckschrift)', printed: true, classificationKnown: true, left: 10, top: 36, right: 130, bottom: 54 },
    { text: 'klassifizierte Handschrift', recognitionSource: 'htr-line-crop', engine: 'Tesseract (Druckschrift)', printed: false, classificationKnown: true, left: 10, top: 62, right: 140, bottom: 80 },
    { text: 'Tesseract-Druckzeile', recognitionSource: 'tesseract-line', printed: true, left: 10, top: 88, right: 135, bottom: 106 }
  ];

  drawCalls.length = 0;
  const hand = await converter.convert([sourcePage], [mixedLines], options('hand'));
  assert.equal(hand.done, 2, 'Nur Handschrift muss beide als Handschrift erkannten HTR-Zeilen setzen');
  assert.deepEqual(drawCalls, ['meine Handschrift', 'klassifizierte Handschrift']);
  assert.equal(hand.handwritingCount, 2);
  assert.equal(hand.printedCount, 2);

  drawCalls.length = 0;
  const print = await converter.convert([sourcePage], [mixedLines], options('print'));
  assert.equal(print.done, 2, 'Nur Drucktext muss beide gedruckten Zeilen setzen');
  assert.deepEqual(drawCalls, ['gedruckte HTR-Zeile', 'Tesseract-Druckzeile']);

  drawCalls.length = 0;
  const all = await converter.convert([sourcePage], [mixedLines], options('all'));
  assert.equal(all.done, 4, 'Handschrift + Drucktext muss alle positionierten Zeilen setzen');

  drawCalls.length = 0;
  const numericStrings = await converter.convert([sourcePage], [[
    { text: 'Koordinaten als Text', recognitionSource: 'htr-line-crop', left: '12', top: '12', right: '105', bottom: '30' },
    { text: 'BBox fallback', recognitionSource: 'htr-line-crop', bbox: { x0: 12, y0: 38, x1: 105, y1: 56 } }
  ]], options('hand'));
  assert.equal(numericStrings.done, 2, 'Numerische Strings und bbox-Koordinaten müssen akzeptiert werden');

  const noPositions = await converter.convert([sourcePage], [[
    { text: 'Text ohne Position', recognitionSource: 'htr-line-crop' }
  ]], options('all'));
  assert.equal(noPositions.done, 0);
  assert.equal(noPositions.positioned, 0);
  assert.equal(noPositions.inputLines, 1);
  assert.equal(noPositions.rejectedLines, 1);

  console.log('Arbeitsblatt-Tests erfolgreich: HTR-Handschrift, Drucktext-Klassifikation, Engine-Priorität, Koordinaten-Normalisierung und fehlende Positionen.');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
