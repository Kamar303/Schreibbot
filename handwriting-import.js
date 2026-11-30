/* Schreibbot handwriting import v98
 * Local document import: images, PDF, Schreibbot/GoodNotes native strokes, Samsung Notes .sdocx.
 * OCR runs in the browser. No uploaded document or recognized text is sent to a Schreibbot server.
 */
(function (global) {
  'use strict';

  // Multiple public mirrors are used because a single blocked CDN must not break the import.
  // The site CSP in index.html explicitly allowlists these hosts.
  const SCRIPT_URLS = {
    zip: [
      'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
      'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
      'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'
    ],
    pdf: [
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
      'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js'
    ],
    tesseract: [
      'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/tesseract.min.js',
      'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js',
      'https://unpkg.com/tesseract.js@5.1.1/dist/tesseract.min.js'
    ]
  };
  const loadedScripts = new Map();
  const loadedScriptUrls = new Map();
  const SCRIPT_TIMEOUT_MS = 9000;
  const MAX_FILE_BYTES = 50 * 1024 * 1024;
  const MAX_UNCOMPRESSED_BYTES = 140 * 1024 * 1024;
  const MAX_PAGES = 20;
  const OCR_WIDTH = 1650;
  const OCR_HEIGHT = 2300;

  function loadScript(key, test) {
    if (test()) return Promise.resolve(loadedScriptUrls.get(key) || SCRIPT_URLS[key]?.[0] || '');
    if (loadedScripts.has(key)) return loadedScripts.get(key);
    const candidates = SCRIPT_URLS[key];
    if (!Array.isArray(candidates) || !candidates.length) {
      return Promise.reject(new Error('Für die Bibliothek „' + key + '“ ist keine Quelle konfiguriert.'));
    }

    const promise = (async () => {
      const failures = [];
      for (const url of candidates) {
        let script = null;
        try {
          await new Promise((resolve, reject) => {
            script = document.createElement('script');
            let finished = false;
            const finish = (fn, value) => {
              if (finished) return;
              finished = true;
              clearTimeout(timer);
              fn(value);
            };
            const timer = setTimeout(() => finish(reject, new Error('Zeitüberschreitung nach ' + (SCRIPT_TIMEOUT_MS / 1000) + ' Sekunden')), SCRIPT_TIMEOUT_MS);
            script.src = url;
            script.async = true;
            script.onload = () => {
              if (test()) finish(resolve);
              else finish(reject, new Error('Skript geladen, aber das erwartete globale Objekt fehlt'));
            };
            script.onerror = () => finish(reject, new Error('Browser hat das Skript blockiert oder konnte den Server nicht erreichen'));
            document.head.appendChild(script);
          });
          loadedScriptUrls.set(key, url);
          return url;
        } catch (error) {
          failures.push(url + ' → ' + (error?.message || 'Ladefehler'));
          if (script?.parentNode) script.parentNode.removeChild(script);
        }
      }
      const attempted = failures.map((item, i) => (i + 1) + '. ' + item).join(' | ');
      throw new Error(
        'Die Bibliothek „' + key + '“ konnte über keine der drei Quellen geladen werden. ' +
        'Wahrscheinliche Ursachen: eine noch alte PWA-Sicherheitsrichtlinie, ein Inhaltsblocker oder eine Netzwerk-/DNS-Sperre. ' +
        'Bitte veröffentliche index.html und service-worker.js gemeinsam und lade die PWA vollständig neu. ' +
        'Details: ' + attempted
      );
    })().catch(error => {
      loadedScripts.delete(key);
      throw error;
    });
    loadedScripts.set(key, promise);
    return promise;
  }

  function setStatus(el, message, type) {
    if (!el) return;
    el.textContent = message;
    el.classList.remove('is-error', 'is-success', 'is-working');
    if (type) el.classList.add('is-' + type);
  }

  function bytesToAscii(bytes, start, length) {
    let out = '';
    for (let i = start; i < Math.min(bytes.length, start + length); i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  function readU16(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(offset, true);
  }
  function readU32(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
  }
  function readF32(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat32(offset, true);
  }
  function readF64(bytes, offset) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getFloat64(offset, true);
  }

  function readVarint(bytes, offset) {
    let value = 0n, shift = 0n, pos = offset;
    while (pos < bytes.length) {
      const b = bytes[pos++];
      value |= BigInt(b & 127) << shift;
      if (!(b & 128)) return { value, pos };
      shift += 7n;
      if (shift > 70n) break;
    }
    throw new Error('Die Notizdatei enthält einen ungültigen Datenblock.');
  }

  function parseProtoFields(bytes) {
    const fields = [];
    let pos = 0;
    while (pos < bytes.length) {
      const key = readVarint(bytes, pos); pos = key.pos;
      const number = Number(key.value >> 3n), wire = Number(key.value & 7n);
      if (!number) throw new Error('Ungültiges GoodNotes-Datenfeld.');
      if (wire === 0) {
        const v = readVarint(bytes, pos); fields.push({ number, wire, value: v.value }); pos = v.pos;
      } else if (wire === 1) {
        if (pos + 8 > bytes.length) throw new Error('Abgeschnittener GoodNotes-Datenblock.');
        fields.push({ number, wire, value: bytes.slice(pos, pos + 8) }); pos += 8;
      } else if (wire === 2) {
        const l = readVarint(bytes, pos); pos = l.pos;
        const len = Number(l.value);
        if (!Number.isSafeInteger(len) || len < 0 || pos + len > bytes.length) throw new Error('Ungültige GoodNotes-Datenlänge.');
        fields.push({ number, wire, value: bytes.slice(pos, pos + len) }); pos += len;
      } else if (wire === 5) {
        if (pos + 4 > bytes.length) throw new Error('Abgeschnittener GoodNotes-Datenblock.');
        fields.push({ number, wire, value: bytes.slice(pos, pos + 4) }); pos += 4;
      } else {
        throw new Error('Nicht unterstütztes GoodNotes-Datenformat.');
      }
    }
    return fields;
  }

  function parseGoodnotesGeometry(frame) {
    if (!frame || frame.length < 48 || bytesToAscii(frame, 0, 4) !== 'bv4-') return null;
    const rawLength = readU32(frame, 4);
    if (rawLength < 32 || rawLength > frame.length - 12) return null;
    const raw = frame.subarray(8, 8 + rawLength);
    if (bytesToAscii(raw, 0, 4) !== 'tpl\0') return null;
    let sigEnd = -1;
    for (let i = 8; i < Math.min(raw.length, 180); i++) { if (raw[i] === 0) { sigEnd = i; break; } }
    if (sigEnd < 0) return null;
    let p = sigEnd + 1;
    if (p + 10 > raw.length) return null;
    p += 2; // geometry version
    const penWidth = readF32(raw, p); p += 4;
    const flagCount = readU32(raw, p); p += 4;
    if (!Number.isFinite(penWidth) || flagCount < 2 || flagCount > 10000 || p + flagCount * 2 + 16 > raw.length) return null;
    p += flagCount * 2;
    p += 4; // path count marker
    const start = { x: readF32(raw, p), y: readF32(raw, p + 4) }; p += 8;
    const segmentCount = readU32(raw, p); p += 4;
    if (!Number.isFinite(start.x) || !Number.isFinite(start.y) || segmentCount > 10000 || p + segmentCount * 16 > raw.length) return null;
    const segments = [];
    for (let i = 0; i < segmentCount; i++) {
      const cx = readF32(raw, p), cy = readF32(raw, p + 4), x = readF32(raw, p + 8), y = readF32(raw, p + 12);
      p += 16;
      if (![cx, cy, x, y].every(Number.isFinite)) return null;
      segments.push({ cx, cy, x, y });
    }
    return { start, segments, width: Math.max(.6, Math.min(24, penWidth || 1.5)), color: '#172033' };
  }

  function parseGoodnotesPage(bytes) {
    const paths = [];
    let pos = 0, recordIndex = 0;
    while (pos < bytes.length) {
      const length = readVarint(bytes, pos); pos = length.pos;
      const len = Number(length.value);
      if (!Number.isSafeInteger(len) || len < 1 || pos + len > bytes.length) break;
      const record = bytes.subarray(pos, pos + len); pos += len; recordIndex++;
      let fields;
      try { fields = parseProtoFields(record); } catch { continue; }
      for (const outer of fields) {
        if (outer.number !== 7 || outer.wire !== 2) continue;
        let strokeFields;
        try { strokeFields = parseProtoFields(outer.value); } catch { continue; }
        const geometryField = strokeFields.find(f => f.number === 2 && f.wire === 2);
        if (!geometryField) continue;
        const path = parseGoodnotesGeometry(geometryField.value);
        if (path) paths.push(path);
      }
    }
    return paths;
  }

  function decodeSamsungDelta(word) {
    const magnitude = (word & 0x7fff) / 32;
    return (word & 0x8000) ? -magnitude : magnitude;
  }

  function parseSamsungPage(bytes) {
    if (!bytes || bytes.length < 80) return null;
    const pageWidth = readU32(bytes, 0x16), pageHeight = readU32(bytes, 0x1a);
    const rawBackground = bytes.length >= 0x88 ? readU32(bytes, 0x84) : 0xffffffff;
    const alpha = (rawBackground >>> 24) / 255;
    const br = (rawBackground >>> 16) & 255, bg = (rawBackground >>> 8) & 255, bb = rawBackground & 255;
    const backgroundColor = '#' + [br, bg, bb].map(channel => Math.round(channel * alpha + 255 * (1 - alpha)).toString(16).padStart(2, '0')).join('');
    if (pageWidth < 100 || pageHeight < 100 || pageWidth > 100000 || pageHeight > 100000) return null;
    const layerOffset = readU32(bytes, 0);
    const layerStart = layerOffset + 4;
    if (layerStart + 8 > bytes.length) return null;
    const headerSize = readU32(bytes, layerStart), countOffset = layerStart + headerSize;
    if (countOffset + 4 > bytes.length) return null;
    const objectCount = readU32(bytes, countOffset);
    if (objectCount > 50000) return null;
    let pos = countOffset + 4;
    const paths = [];
    for (let i = 0; i < objectCount; i++) {
      if (pos + 7 > bytes.length) break;
      const objectSize = readU32(bytes, pos + 3), total = 7 + objectSize;
      if (total < 120 || pos + total > bytes.length) break;
      const obj = bytes.subarray(pos, pos + total); pos += total;
      const base = 7, baseLen = readU32(obj, base), strokeOffset = base + baseLen;
      if (strokeOffset + 22 > obj.length) continue;
      const pointCount = readU16(obj, strokeOffset + 18), geometry = strokeOffset + 20;
      if (pointCount < 2 || pointCount > 10000 || geometry + 16 + (pointCount - 1) * 4 > obj.length) continue;
      let x = readF64(obj, geometry), y = readF64(obj, geometry + 8);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const pts = [{ x, y }];
      for (let j = 1; j < pointCount; j++) {
        const dx = decodeSamsungDelta(readU16(obj, geometry + 16 + (j - 1) * 4));
        const dy = decodeSamsungDelta(readU16(obj, geometry + 18 + (j - 1) * 4));
        x += dx; y += dy;
        if (!Number.isFinite(x) || !Number.isFinite(y)) break;
        pts.push({ x, y });
      }
      if (pts.length < 2) continue;
      const left = readF64(obj, base + 68), top = readF64(obj, base + 76);
      const minX = Math.min(...pts.map(p => p.x)), minY = Math.min(...pts.map(p => p.y));
      // Some Samsung versions store points relative to a stroke origin; align them to the saved bounding box.
      if (Number.isFinite(left) && Number.isFinite(top) && (Math.abs(left - minX) > 2 || Math.abs(top - minY) > 2)) {
        const sx = left - minX, sy = top - minY;
        for (const point of pts) { point.x += sx; point.y += sy; }
      }
      let width = 2.0, color = '#172033';
      try {
        const flexible = readU32(obj, strokeOffset + 6), widthOffset = strokeOffset + flexible + 8;
        if (widthOffset + 4 <= obj.length) {
          const w = readF32(obj, widthOffset); if (Number.isFinite(w) && w > 0 && w < 80) width = w;
          const rgba = readU32(obj, strokeOffset + flexible + 4) & 0xffffff;
          color = '#' + rgba.toString(16).padStart(6, '0');
        }
      } catch { /* keep readable defaults */ }
      paths.push({ points: pts, width, color });
    }
    return { width: pageWidth, height: pageHeight, backgroundColor, paths };
  }

  function renderNativePathsToCanvas(paths, pageWidth, pageHeight, backgroundColor = '#ffffff') {
    const scale = Math.min(OCR_WIDTH / Math.max(1, pageWidth), OCR_HEIGHT / Math.max(1, pageHeight));
    const width = Math.max(400, Math.round(pageWidth * scale));
    const height = Math.max(400, Math.round(pageHeight * scale));
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(backgroundColor) ? backgroundColor : '#ffffff'; ctx.fillRect(0, 0, width, height);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const path of paths) {
      const points = path.points || (path.start ? [path.start, ...(path.segments || []).map(seg => ({ x: seg.x, y: seg.y }))] : []);
      if (points.length < 2) continue;
      ctx.strokeStyle = path.color || '#172033';
      ctx.lineWidth = Math.max(1.1, Math.min(28, (Number(path.width) || 1.8) * scale));
      ctx.beginPath();
      ctx.moveTo(points[0].x * scale, points[0].y * scale);
      if (path.segments?.length) {
        for (const seg of path.segments) ctx.quadraticCurveTo(seg.cx * scale, seg.cy * scale, seg.x * scale, seg.y * scale);
      } else {
        for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x * scale, points[i].y * scale);
      }
      ctx.stroke();
    }
    return canvas;
  }

  async function fileToImageCanvas(file) {
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch {
      const url = URL.createObjectURL(file);
      try {
        bitmap = await new Promise((resolve, reject) => {
          const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('Das Bild konnte nicht geöffnet werden.')); image.src = url;
        });
      } finally { URL.revokeObjectURL(url); }
    }
    const factor = Math.min(1, OCR_WIDTH / bitmap.width, OCR_HEIGHT / bitmap.height);
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * factor)); canvas.height = Math.max(1, Math.round(bitmap.height * factor));
    const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    return canvas;
  }

  function pdfItemsToTextLayout(items, pageWidth = 0, pageHeight = 0, viewport = null, canvasWidth = 0, canvasHeight = 0) {
    const scaleX = viewport?.width ? (canvasWidth || viewport.width) / viewport.width : 1;
    const scaleY = viewport?.height ? (canvasHeight || viewport.height) / viewport.height : 1;
    const mapRect = item => {
      const transform = item.transform;
      const x = Number(transform?.[4]) || 0;
      const y = Number(transform?.[5]) || 0;
      const width = Math.max(0, Number(item.width) || 0);
      const a = Number(transform?.[0]) || 0, b = Number(transform?.[1]) || 0;
      const c = Number(transform?.[2]) || 0, d = Number(transform?.[3]) || 0;
      const height = Math.max(1, Math.abs(Number(item.height) || Math.hypot(c, d) || 10));
      const baselineLength = Math.hypot(a, b) || 1;
      const verticalLength = Math.hypot(c, d) || 1;
      const dx = a / baselineLength * width;
      const dy = b / baselineLength * width;
      const hx = c / verticalLength * height;
      const hy = d / verticalLength * height;
      const userPoints = [[x, y], [x + dx, y + dy], [x + hx, y + hy], [x + dx + hx, y + dy + hy]];
      let points;
      if (viewport?.convertToViewportPoint) points = userPoints.map(point => viewport.convertToViewportPoint(point[0], point[1]));
      else {
        const scale = viewport?.scale || 1;
        points = userPoints.map(point => [point[0] * scale, (pageHeight - point[1]) * scale]);
      }
      const xs = points.map(point => point[0] * scaleX);
      const ys = points.map(point => point[1] * scaleY);
      return {
        text: item.str,
        left: Math.max(0, Math.min(...xs)),
        top: Math.max(0, Math.min(...ys)),
        right: Math.max(...xs),
        bottom: Math.max(...ys)
      };
    };
    const entries = (items || [])
      .filter(item => typeof item.str === 'string' && item.str.trim() && Array.isArray(item.transform) && item.transform.length >= 6)
      .map(mapRect)
      .filter(item => [item.left, item.top, item.right, item.bottom].every(Number.isFinite) && item.right > item.left && item.bottom > item.top)
      .sort((a, b) => a.top - b.top || a.left - b.left);
    if (!entries.length) return { text: '', layout: null };

    const heights = entries.map(item => item.bottom - item.top).sort((a, b) => a - b);
    const medianHeight = heights[Math.floor(heights.length / 2)] || 10;
    const lines = [];
    for (const item of entries) {
      const centerY = (item.top + item.bottom) / 2;
      let line = lines.find(candidate => Math.abs(candidate.centerY - centerY) <= Math.max(2.5, medianHeight * 0.38));
      if (!line) {
        line = { centerY, items: [], left: item.left, top: item.top, right: item.right, bottom: item.bottom };
        lines.push(line);
      }
      line.items.push(item);
      line.left = Math.min(line.left, item.left);
      line.top = Math.min(line.top, item.top);
      line.right = Math.max(line.right, item.right);
      line.bottom = Math.max(line.bottom, item.bottom);
      line.centerY = line.items.reduce((sum, current) => sum + (current.top + current.bottom) / 2, 0) / line.items.length;
    }
    lines.sort((a, b) => a.top - b.top || a.left - b.left);
    for (const line of lines) line.items.sort((a, b) => a.left - b.left);

    const minX = Math.min(...lines.map(line => line.left));
    const medianLineHeight = medianNumber(lines.map(line => line.bottom - line.top)) || medianHeight;
    const centers = lines.map(line => line.centerY);
    const verticalGaps = centers.slice(1).map((y, i) => Math.max(0, y - centers[i]));
    const medianLineSpacing = medianNumber(verticalGaps) || medianLineHeight * 1.5;
    const sortedGaps = verticalGaps.filter(gap => gap > 0).sort((a, b) => a - b);
    const normalLineSpacing = sortedGaps.length ? sortedGaps[Math.floor((sortedGaps.length - 1) * 0.35)] : medianLineSpacing;
    const paragraphGap = Math.max(normalLineSpacing * 1.4, medianLineHeight * 1.7);
    const spaceWidth = Math.max(2, medianLineHeight * 0.22);
    const textLines = [];
    const lineBoxes = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let content = '', previousRight = null;
      for (const item of line.items) {
        const gap = previousRight == null ? 0 : item.left - previousRight;
        if (gap > spaceWidth && content && !content.endsWith(' ') && !item.text.startsWith(' ')) content += ' ';
        content += item.text;
        previousRight = item.right;
      }
      const indent = Math.max(0, line.left - minX);
      const spaces = Math.min(18, Math.round(indent / Math.max(spaceWidth * 1.8, medianLineHeight * 0.6)));
      const text = ' '.repeat(spaces) + content.trim();
      textLines.push({ text, top: line.top, bottom: line.bottom });
      lineBoxes.push({
        text: content.trim(),
        confidence: 1,
        engine: 'PDF-Textschicht',
        recognitionSource: 'pdf-text-layer',
        printed: true,
        left: Math.max(0, line.left - 1),
        top: Math.max(0, line.top - 1),
        right: line.right + 1,
        bottom: line.bottom + 1,
        height: line.bottom - line.top
      });
    }

    let text = '';
    for (let i = 0; i < textLines.length; i++) {
      if (i) {
        const gap = textLines[i].top - textLines[i - 1].bottom;
        text += gap > paragraphGap ? '\n\n' : '\n';
      }
      text += textLines[i].text;
    }
    return {
      text: text.trimEnd(),
      layout: {
        lineCount: textLines.length,
        medianLineHeight,
        medianLineSpacing,
        width: canvasWidth || (viewport?.width || pageWidth),
        height: canvasHeight || (viewport?.height || pageHeight),
        left: Math.min(...lines.map(line => line.left)),
        top: Math.min(...lines.map(line => line.top)),
        right: Math.max(...lines.map(line => line.right)),
        bottom: Math.max(...lines.map(line => line.bottom)),
        lineBoxes,
        unit: 'px'
      }
    };
  }

  async function loadPdfCanvases(data, progress) {
    const mainUrl = await loadScript('pdf', () => !!global.pdfjsLib);
    const workerCandidates = [
      mainUrl.replace(/pdf\.min\.js(?:[?#].*)?$/, 'pdf.worker.min.js'),
      'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
      'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
      'https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js'
    ].filter((url, index, all) => url && all.indexOf(url) === index);
    let pdf = null;
    const workerErrors = [];
    for (const workerUrl of workerCandidates) {
      try {
        global.pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
        pdf = await global.pdfjsLib.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
        break;
      } catch (error) {
        workerErrors.push(workerUrl + ': ' + (error?.message || 'Worker-Fehler'));
      }
    }
    if (!pdf) throw new Error('Die PDF-Verarbeitung konnte keinen passenden PDF-Worker starten. Prüfe die Sicherheitsrichtlinie und lade die Seite neu. Details: ' + workerErrors.join(' | '));
    if (pdf.numPages > MAX_PAGES) throw new Error('Die Datei hat ' + pdf.numPages + ' Seiten. Aktuell können höchstens ' + MAX_PAGES + ' Seiten auf einmal erkannt werden.');
    const canvases = [], textPages = [], textLayouts = [], dimensions = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      progress('PDF-Seite ' + i + ' von ' + pdf.numPages + ' wird vorbereitet …');
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 }), scale = Math.min(2.2, OCR_WIDTH / base.width, OCR_HEIGHT / base.height);
      dimensions.push({ width: base.width, height: base.height, unit: 'pt' });
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      canvases.push(canvas);
      try {
        const content = await page.getTextContent();
        const extracted = pdfItemsToTextLayout(content.items || [], base.width, base.height, viewport, canvas.width, canvas.height);
        textPages.push(extracted.text);
        textLayouts.push(extracted.layout);
      } catch { textPages.push(''); textLayouts.push(null); }
      if (canvases.length > MAX_PAGES) throw new Error('Zu viele PDF-Seiten.');
    }
    return { canvases, textPages, textLayouts, dimensions };
  }

  async function loadZip() { await loadScript('zip', () => !!global.JSZip); return global.JSZip; }

  function listZipFiles(zip, regex) {
    return Object.values(zip.files).filter(f => !f.dir && regex.test(f.name));
  }

  // Seit v83 liegen Striche im GoodNotes-Seitenraum (PDF × 1,64 + Rand); ältere Dateien direkt in PDF-Punkten.
  async function goodnotesPageSpace(zip, paths, dims) {
    let maxX = 0, maxY = 0;
    for (const p of paths) for (const q of [p.start, ...(p.segments || [])]) { maxX = Math.max(maxX, q.x); maxY = Math.max(maxY, q.y); }
    if (maxX <= dims.width * 1.02 && maxY <= dims.height * 1.02) return null;
    let best = null;
    try {
      const events = await zip.file('index.events.pb')?.async('uint8array');
      if (events) for (let i = 0; i + 10 <= events.length; i++) {
        if (events[i] !== 0x0d || events[i + 5] !== 0x15) continue;
        const w = readF32(events, i + 1), h = readF32(events, i + 6);
        if (w > 200 && w < 6000 && h > 200 && h < 6000 && (!best || w > best.width)) best = { width: w, height: h };
      }
    } catch {}
    return { width: Math.max(best?.width || 0, maxX + 8), height: Math.max(best?.height || 0, maxY + 8) };
  }

  async function extractGoodnotes(zip, progress) {
    const noteFiles = listZipFiles(zip, /^notes\/[^/]+$/i).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (noteFiles.length > MAX_PAGES) throw new Error('Das GoodNotes-Notizbuch hat ' + noteFiles.length + ' Seiten. Pro Import sind höchstens ' + MAX_PAGES + ' Seiten möglich.');
    // Use the attached PDF only to read the exact page geometry. In a native GoodNotes
    // notebook it is often just paper/background; the handwriting itself lives in notes/*.pb.
    const pdfFiles = listZipFiles(zip, /\.pdf$/i).sort((a, b) => b.name.length - a.name.length);
    let pdfGeometry = null;
    if (pdfFiles.length) {
      try { pdfGeometry = await loadPdfCanvases(await pdfFiles[0].async('arraybuffer'), progress); }
      catch (error) { console.warn('GoodNotes-Papiermaße konnten nicht aus der PDF-Vorlage gelesen werden:', error); }
    }
    const pages = [], reported = [];
    for (let i = 0; i < noteFiles.length && pages.length < MAX_PAGES; i++) {
      progress('GoodNotes-Stiftstriche auf Seite ' + (i + 1) + ' werden gelesen …');
      const bytes = await noteFiles[i].async('uint8array');
      const paths = parseGoodnotesPage(bytes);
      if (paths.length) {
        const dimensions = pdfGeometry?.dimensions?.[i] || pdfGeometry?.dimensions?.[0] || { width: 455.04, height: 588.45 };
        const space = await goodnotesPageSpace(zip, paths, dimensions);
        pages.push(renderNativePathsToCanvas(paths, (space || dimensions).width, (space || dimensions).height));
        reported.push(space ? { width: space.width / 1.64, height: space.height / 1.64, unit: 'pt' } : null);
      }
    }
    if (pages.length) return { canvases: pages, dimensions: pages.map((_, i) => reported[i] || pdfGeometry?.dimensions?.[i] || pdfGeometry?.dimensions?.[0] || { width: 455.04, height: 588.45, unit: 'pt' }).map(d => ({ ...d, unit: 'pt' })), method: 'native', name: 'GoodNotes-Stiftstriche' };
    // Other GoodNotes documents may contain an embedded PDF or preview image. The PDF is the best fallback.
    if (pdfGeometry?.canvases?.length) return { ...pdfGeometry, method: 'embedded-pdf', name: 'eingebettete PDF-Seiten' };
    const images = listZipFiles(zip, /(?:thumbnail|preview|page|media).*\.(?:png|jpe?g|webp)$/i).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    if (images.length > MAX_PAGES) throw new Error('Das GoodNotes-Archiv enthält mehr als ' + MAX_PAGES + ' Bildseiten.');
    if (images.length) {
      const result = [];
      for (const image of images.slice(0, MAX_PAGES)) {
        const blob = await image.async('blob'); result.push(await fileToImageCanvas(blob));
      }
      return { canvases: result, method: 'preview-image', name: 'GoodNotes-Vorschaubild(er)' };
    }
    throw new Error('In dieser GoodNotes-Datei wurden keine lesbaren Stiftstriche, PDF-Seiten oder Vorschaubilder gefunden. Exportiere das Notizbuch alternativ aus GoodNotes als PDF und lade diese PDF hier hoch.');
  }

  function parseSamsungPageOrder(bytes) {
    if (!bytes || bytes.length < 34) return [];
    try {
      const count = readU16(bytes, 32);
      if (count > MAX_PAGES + 5) return [];
      let offset = 34;
      const ids = [];
      for (let i = 0; i < count; i++) {
        const length = readU16(bytes, offset); offset += 2;
        if (!length || offset + length * 2 + 32 > bytes.length) return [];
        let id = '';
        for (let j = 0; j < length; j++) id += String.fromCharCode(readU16(bytes, offset + j * 2));
        offset += length * 2 + 32;
        ids.push(id);
      }
      return offset === bytes.length ? ids : [];
    } catch { return []; }
  }

  async function extractSamsung(zip, progress) {
    let pageFiles = listZipFiles(zip, /\.page$/i);
    const manifestFile = listZipFiles(zip, /(?:^|\/)pageIdInfo\.dat$/i)[0];
    if (manifestFile) {
      const ids = parseSamsungPageOrder(await manifestFile.async('uint8array'));
      if (ids.length) {
        const byId = new Map(pageFiles.map(file => [file.name.split('/').pop().replace(/\.page$/i, ''), file]));
        const ordered = ids.map(id => byId.get(id)).filter(Boolean);
        if (ordered.length) pageFiles = ordered;
      }
    }
    if (pageFiles.length > MAX_PAGES + 1) throw new Error('Die Samsung-Notes-Datei hat ' + pageFiles.length + ' Seiten. Pro Import sind höchstens ' + MAX_PAGES + ' Seiten möglich.');
    const canvases = [], dimensions = [];
    for (let i = 0; i < pageFiles.length && i < MAX_PAGES; i++) {
      progress('Samsung-Notes-Stiftstriche auf Seite ' + (i + 1) + ' werden gelesen …');
      const bytes = await pageFiles[i].async('uint8array');
      const page = parseSamsungPage(bytes);
      if (page && page.paths.length) {
        canvases.push(renderNativePathsToCanvas(page.paths, page.width, page.height, page.backgroundColor));
        dimensions.push({ width: page.width, height: page.height, unit: 'native', backgroundColor: page.backgroundColor });
      }
    }
    const mediaFiles = listZipFiles(zip, /(?:^|\/)media\//i);
    if (canvases.length) return {
      canvases, dimensions, method: 'native', name: 'Samsung-Notes-Stiftstriche',
      mediaAssetCount: Math.max(0, mediaFiles.length - 1),
      mediaAssets: mediaFiles.map(file => file.name)
    };
    const pdfFiles = listZipFiles(zip, /\.pdf$/i);
    if (pdfFiles.length) {
      const result = await loadPdfCanvases(await pdfFiles[0].async('arraybuffer'), progress);
      return { ...result, method: 'embedded-pdf', name: 'eingebettete PDF-Seiten' };
    }
    const images = listZipFiles(zip, /(?:thumbnail|preview|media).*\.(?:png|jpe?g|webp)$/i);
    if (images.length > MAX_PAGES) throw new Error('Das Samsung-Archiv enthält mehr als ' + MAX_PAGES + ' Bildseiten.');
    if (images.length) {
      const result = [];
      for (const image of images.slice(0, MAX_PAGES)) result.push(await fileToImageCanvas(await image.async('blob')));
      return { canvases: result, method: 'preview-image', name: 'Samsung-Notes-Vorschaubild(er)' };
    }
    throw new Error('Die Samsung-Datei enthält keine lesbaren Stiftstriche oder Seitenbilder. Prüfe, ob es eine .sdocx-Datei ist, oder exportiere sie aus Samsung Notes als PDF.');
  }

  async function loadDocumentPages(file, progress) {
    const name = file.name || 'Dokument';
    const ext = name.toLowerCase().split('.').pop();
    if (file.size > MAX_FILE_BYTES) throw new Error('Die Datei ist größer als 50 MB. Bitte verkleinere sie oder teile das Dokument auf.');
    if (ext === 'pdf' || file.type === 'application/pdf') return { ...(await loadPdfCanvases(await file.arrayBuffer(), progress)), method: 'pdf', name: 'PDF-Seiten' };
    if (['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(ext) || file.type.startsWith('image/')) { const canvas = await fileToImageCanvas(file); return { canvases: [canvas], dimensions: [{ width: canvas.width, height: canvas.height, unit: 'px' }], method: 'image', name: 'Bild' }; }
    if (['goodnotes', 'sdocx', 'zip'].includes(ext)) {
      const JSZip = await loadZip();
      let zip;
      try { zip = await JSZip.loadAsync(await file.arrayBuffer(), { checkCRC32: false, createFolders: false }); }
      catch { throw new Error('Das Notizbuch ist kein lesbares ZIP-Archiv. Verwende eine .goodnotes- oder .sdocx-Datei oder exportiere eine PDF.'); }
      let total = 0;
      for (const entry of Object.values(zip.files)) {
        if (entry.dir) continue;
        const size = Number(entry._data?.uncompressedSize || 0); total += size;
        if (total > MAX_UNCOMPRESSED_BYTES) throw new Error('Das entpackte Notizbuch ist zu groß. Bitte exportiere weniger Seiten.');
      }
      if (ext === 'sdocx') return await extractSamsung(zip, progress);
      if (ext === 'goodnotes') return await extractGoodnotes(zip, progress);
      // A .goodnotes.zip backup can contain individual .goodnotes documents.
      const nested = listZipFiles(zip, /\.goodnotes$/i);
      if (nested.length) {
        const inner = await JSZip.loadAsync(await nested[0].async('arraybuffer'));
        return await extractGoodnotes(inner, progress);
      }
      if (listZipFiles(zip, /\.page$/i).length) return await extractSamsung(zip, progress);
      return await extractGoodnotes(zip, progress);
    }
    throw new Error('Dieses Dateiformat wird nicht unterstützt. Wähle .goodnotes, .sdocx, .pdf, .png, .jpg oder .webp.');
  }

  function medianNumber(values) { const list = values.filter(Number.isFinite).sort((a,b)=>a-b); if (!list.length) return 0; const m = Math.floor(list.length/2); return list.length%2 ? list[m] : (list[m-1]+list[m])/2; }

  async function createTesseractWorker(language, progress, pageMode = '3') {
    const tesseractUrl = await loadScript('tesseract', () => !!global.Tesseract);
    progress('Ergänzende Erkennung wird vorbereitet. OCR-Engine und Sprachmodell werden geladen …');
    const logger = message => {
      if (!message) return;
      if (message.status === 'loading tesseract core') progress('OCR-Engine wird geladen …');
      else if (message.status === 'initializing tesseract') progress('OCR-Engine wird vorbereitet …');
      else if (message.status === 'loading language traineddata') progress('Sprachmodell wird geladen …');
      else if (message.status === 'recognizing text') progress('Text wird verglichen … ' + Math.round((message.progress || 0) * 100) + '%');
    };
    const workerUrl = tesseractUrl.includes('cdnjs.cloudflare.com')
      ? 'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/worker.min.js'
      : tesseractUrl.includes('unpkg.com')
        ? 'https://unpkg.com/tesseract.js@5.1.1/dist/worker.min.js'
        : 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js';
    const workerConfigurations = [
      { workerPath: workerUrl, corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0', langPath: 'https://tessdata.projectnaptha.com/4.0.0' },
      { workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js', corePath: 'https://unpkg.com/tesseract.js-core@5.0.0', langPath: 'https://raw.githubusercontent.com/naptha/tessdata/gh-pages/4.0.0' },
      { workerPath: 'https://unpkg.com/tesseract.js@5.1.1/dist/worker.min.js', corePath: 'https://cdnjs.cloudflare.com/ajax/libs/tesseract.js-core/5.0.0', langPath: 'https://tessdata.projectnaptha.com/4.0.0' }
    ];
    const errors = [];
    for (const config of workerConfigurations) {
      let worker = null;
      try {
        worker = await global.Tesseract.createWorker(language || 'deu+eng', 1, { ...config, logger, cacheMethod: 'write', gzip: true });
        try { await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: String(pageMode) }); } catch { /* worker defaults remain usable */ }
        return worker;
      } catch (error) { errors.push(config.workerPath + ': ' + (error?.message || 'Worker-Initialisierung fehlgeschlagen')); try { await worker?.terminate(); } catch {} }
    }
    throw new Error('Tesseract konnte nicht initialisiert werden. ' + errors.join(' | '));
  }

  function normalizeOcrText(value) {
    return String(value || '').replace(/\r/g, '').normalize('NFC').replace(/[\u00a0\t]+/g, ' ').replace(/[ ]+\n/g, '\n').trim();
  }

  function shouldUseAlternativeLine(alternativeText, alternativeConfidence, htrMeta) {
    const alt = normalizeOcrText(alternativeText);
    if (!alt) return false;
    const altConfidence = Math.max(0, Math.min(100, Number(alternativeConfidence) || 0));
    const htrConfidence = Math.max(0, Math.min(1, Number(htrMeta?.confidence) || 0));
    const alphabet = String(htrMeta?.alphabet || '');
    const hasUnsupported = Array.from(alt).some(char => !/\s/u.test(char) && !alphabet.includes(char));
    const htrText = normalizeOcrText(htrMeta?.text);
    const veryDifferentLength = htrText.length > 0 && alt.replace(/\s/g, '').length > htrText.replace(/\s/g, '').length * 1.55;
    // Trust Tesseract for high-confidence printed lines, low-confidence HTR, or Unicode
    // symbols/accented characters the compact German CTC alphabet cannot emit.
    return (altConfidence >= 78 && htrConfidence < 0.93)
      || (altConfidence >= 52 && htrConfidence < 0.48)
      || (hasUnsupported && altConfidence >= 42)
      || (veryDifferentLength && altConfidence >= 88)
      || (!htrText && altConfidence >= 38);
  }


  function tesseractLineResults(data, canvas) {
    const fromBlocks = (data?.blocks || []).flatMap(block =>
      (block?.paragraphs || []).flatMap(paragraph => paragraph?.lines || [])
    );
    let sourceLines = Array.isArray(data?.lines) && data.lines.length ? data.lines : fromBlocks;

    // Some Tesseract builds expose words but no line array. Group those words by
    // their native line IDs so that the worksheet converter still gets coordinates.
    if (!sourceLines.length && Array.isArray(data?.words)) {
      const words = data.words.filter(word => word?.text?.trim() && word?.bbox
        && [word.bbox.x0, word.bbox.y0, word.bbox.x1, word.bbox.y1].every(Number.isFinite));
      const hasLineIds = words.some(word => [word.block_num, word.par_num, word.line_num].every(value => Number.isFinite(Number(value))));
      const groups = new Map();
      if (hasLineIds) {
        for (const word of words) {
          const key = [word.block_num ?? 0, word.par_num ?? 0, word.line_num ?? 0].join(':');
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(word);
        }
      } else {
        // A few Tesseract wrappers omit line IDs. Cluster by vertical position
        // instead of accidentally merging every word on the page into one line.
        const sortedWords = words.slice().sort((a, b) => a.bbox.y0 - b.bbox.y0 || a.bbox.x0 - b.bbox.x0);
        const geometricGroups = [];
        for (const word of sortedWords) {
          const box = word.bbox;
          const center = (box.y0 + box.y1) / 2;
          const height = Math.max(1, box.y1 - box.y0);
          let best = null, bestDistance = Infinity;
          for (const group of geometricGroups) {
            const groupHeight = Math.max(1, group.bbox.y1 - group.bbox.y0);
            const distance = Math.abs(group.center - center);
            if (distance <= Math.max(3, Math.min(height, groupHeight) * 0.6) && distance < bestDistance) {
              best = group; bestDistance = distance;
            }
          }
          if (!best) {
            best = { words: [], center, bbox: { x0: box.x0, y0: box.y0, x1: box.x1, y1: box.y1 } };
            geometricGroups.push(best);
          }
          best.words.push(word);
          best.bbox.x0 = Math.min(best.bbox.x0, box.x0); best.bbox.y0 = Math.min(best.bbox.y0, box.y0);
          best.bbox.x1 = Math.max(best.bbox.x1, box.x1); best.bbox.y1 = Math.max(best.bbox.y1, box.y1);
          best.center = (best.center * (best.words.length - 1) + center) / best.words.length;
        }
        geometricGroups.forEach((group, index) => groups.set(String(index), group.words));
      }
      sourceLines = [...groups.values()].map(groupWords => {
        const ordered = groupWords.slice().sort((a, b) => a.bbox.x0 - b.bbox.x0);
        const confidence = ordered.map(word => Number(word.confidence)).filter(Number.isFinite);
        return {
          text: ordered.map(word => word.text).join(' '),
          bbox: {
            x0: Math.min(...ordered.map(word => word.bbox.x0)), y0: Math.min(...ordered.map(word => word.bbox.y0)),
            x1: Math.max(...ordered.map(word => word.bbox.x1)), y1: Math.max(...ordered.map(word => word.bbox.y1))
          },
          confidence: confidence.length ? confidence.reduce((a, b) => a + b, 0) / confidence.length : 0
        };
      });
    }

    return sourceLines.map(line => {
      const box = line?.bbox;
      const text = normalizeOcrText(line?.text);
      if (!text || !box || ![box.x0, box.y0, box.x1, box.y1].every(Number.isFinite)) return null;
      const left = Math.max(0, Math.min(canvas.width, Number(box.x0)));
      const top = Math.max(0, Math.min(canvas.height, Number(box.y0)));
      const right = Math.max(left, Math.min(canvas.width, Number(box.x1)));
      const bottom = Math.max(top, Math.min(canvas.height, Number(box.y1)));
      if (right - left < 2 || bottom - top < 2) return null;
      const rawConfidence = Number(line.confidence);
      return {
        text,
        confidence: Number.isFinite(rawConfidence) ? Math.max(0, Math.min(1, rawConfidence / 100)) : 0.6,
        engine: 'Tesseract (Druckschrift)',
        recognitionSource: 'tesseract-line',
        printed: true,
        left: Math.max(0, left - 1), top: Math.max(0, top - 1),
        right: Math.min(canvas.width, right + 1), bottom: Math.min(canvas.height, bottom + 1),
        height: bottom - top
      };
    }).filter(Boolean).sort((a, b) => a.top - b.top || a.left - b.left);
  }

  function layoutFromLineResults(lines, canvas, fallbackText = '') {
    const heights = lines.map(line => Math.max(1, Number(line.bottom) - Number(line.top))).filter(Number.isFinite);
    const centers = lines.map(line => (Number(line.top) + Number(line.bottom)) / 2).filter(Number.isFinite);
    const spacing = centers.slice(1).map((center, index) => Math.abs(center - centers[index]));
    return {
      width: canvas.width,
      height: canvas.height,
      lineCount: lines.length || ((fallbackText.match(/\n/g) || []).length + (fallbackText ? 1 : 0)),
      medianLineHeight: medianNumber(heights),
      medianLineSpacing: medianNumber(spacing),
      left: lines.length ? Math.min(...lines.map(line => line.left)) : 0,
      top: lines.length ? Math.min(...lines.map(line => line.top)) : 0,
      right: lines.length ? Math.max(...lines.map(line => line.right)) : canvas.width,
      bottom: lines.length ? Math.max(...lines.map(line => line.bottom)) : canvas.height
    };
  }

  function embeddedLineResults(layout) {
    return Array.isArray(layout?.lineBoxes) ? layout.lineBoxes.map(line => ({ ...line, printed: true })) : [];
  }

  async function runOcr(canvases, language, progress, embeddedTextPages = [], embeddedTextLayouts = []) {
    const requestedLanguage = language;
    // The German handwriting route also runs on pages with selectable PDF text.
    // This is intentional: a PDF can contain printed prompts AND handwritten answers.
    if (language === 'auto' || language === 'de-htr') {
      let worker = null;
      try {
        const recognizer = global.SchreibbotGermanHandwritingRecognition;
        if (!recognizer?.recognizePages) throw new Error('Das Handschriftmodell ist nicht eingebunden.');
        try { worker = await createTesseractWorker('deu+eng', progress, '7'); }
        catch (error) {
          console.warn('Zusätzliche Druckschrift-/Symbol-OCR nicht verfügbar; DE·HTR läuft allein:', error);
          progress('Zusatz-OCR nicht erreichbar. Deutsche Handschrift wird trotzdem erkannt …');
        }
        const hybrid = await recognizer.recognizePages(canvases, progress, embeddedTextPages, embeddedTextLayouts, worker ? async (lineCanvas, meta) => {
          const response = await worker.recognize(lineCanvas);
          const text = normalizeOcrText(response?.data?.text);
          const confidence = Number(response?.data?.confidence) || 0;
          const useAlternate = shouldUseAlternativeLine(text, confidence, meta);
          return {
            useAlternate,
            text,
            confidence: confidence / 100,
            engine: 'Tesseract (Druckschrift/Sonderzeichen)',
            // High-confidence Tesseract output is also used to classify print lines,
            // even when the handwriting model's transcription remains the better text.
            printed: !!text && confidence >= 82,
            classificationKnown: true
          };
        } : null);

        const emptyPages = (hybrid.pageTexts || []).map((page, index) => String(page || '').trim() ? -1 : index).filter(index => index >= 0);
        if (emptyPages.length && worker) {
          progress(emptyPages.length + ' Seite(n) sind noch leer. Vollseiten-OCR als zweite Stufe …');
          try { await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '3' }); } catch {}
          for (const pageIndex of emptyPages) {
            const fallback = await worker.recognize(canvases[pageIndex]);
            const text = normalizeOcrText(fallback?.data?.text);
            const lines = tesseractLineResults(fallback?.data, canvases[pageIndex]);
            if (text) hybrid.pageTexts[pageIndex] = text;
            if (lines.length) hybrid.lineResults[pageIndex] = lines;
            if (hybrid.layout?.pages) hybrid.layout.pages[pageIndex] = layoutFromLineResults(lines, canvases[pageIndex], text);
          }
          hybrid.text = hybrid.pageTexts.join('\n\n\n');
          hybrid.lineCount = (hybrid.lineResults || []).reduce((sum, lines) => sum + lines.length, 0);
          hybrid.method = (hybrid.method || 'DE·HTR') + ' + Vollseiten-Ersatz-OCR';
        }
        if (Array.isArray(hybrid.pageTexts)) {
          hybrid.printClassificationAvailable = !!worker;
          hybrid.handwritingRecognitionAvailable = true;
          return hybrid;
        }
      } catch (error) {
        console.warn('Automatische Handschrift-/Druckschrifterkennung nicht vollständig verfügbar:', error);
        progress('Automatische Erkennung teilweise nicht verfügbar. Standard-OCR wird verwendet …');
      } finally { try { await worker?.terminate(); } catch {} }
      language = 'deu+eng';
    }

    if (canvases.every((_, i) => String(embeddedTextPages?.[i] || '').trim())) {
      const pages = canvases.map((_, i) => String(embeddedTextPages[i] || '').replace(/\r/g, '').trim());
      const lineResults = canvases.map((_, i) => embeddedLineResults(embeddedTextLayouts?.[i]));
      const layouts = canvases.map((canvas, i) => embeddedTextLayouts?.[i] || layoutFromLineResults(lineResults[i], canvas, pages[i]));
      return {
        text: pages.join('\n\n\n'), pageTexts: pages, lineResults,
        confidence: 100, method: 'PDF-Textschicht · layouttreu',
        lineCount: lineResults.reduce((sum, lines) => sum + lines.length, 0),
        layout: { pages: layouts, source: 'pdf-text-layer', pageCount: canvases.length },
        printClassificationAvailable: false,
        handwritingRecognitionAvailable: requestedLanguage === 'de-htr' || requestedLanguage === 'auto' ? false : null
      };
    }

    const needsOcr = canvases.some((_, i) => !String(embeddedTextPages?.[i] || '').trim());
    let worker = null;
    if (needsOcr) worker = await createTesseractWorker(language || 'deu+eng', progress, '3');
    const pages = [], confidences = [], pageLayouts = [], lineResults = [];
    try {
      if (worker) {
        try { await worker.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: '3' }); } catch {}
      }
      for (let i = 0; i < canvases.length; i++) {
        const embeddedText = String(embeddedTextPages?.[i] || '').replace(/\r/g, '').trim();
        if (embeddedText) {
          progress('Text auf PDF-Seite ' + (i + 1) + ' wird direkt übernommen …');
          pages.push(embeddedText);
          confidences.push(100);
          const lines = embeddedLineResults(embeddedTextLayouts?.[i]);
          lineResults.push(lines);
          pageLayouts.push(embeddedTextLayouts?.[i] || layoutFromLineResults(lines, canvases[i], embeddedText));
          continue;
        }
        progress('Seite ' + (i + 1) + ' von ' + canvases.length + ' wird erkannt …');
        const result = await worker.recognize(canvases[i]);
        const text = normalizeOcrText(result?.data?.text);
        const lines = tesseractLineResults(result?.data, canvases[i]);
        pages.push(text);
        lineResults.push(lines);
        if (Number.isFinite(Number(result?.data?.confidence))) confidences.push(Number(result.data.confidence));
        pageLayouts.push(layoutFromLineResults(lines, canvases[i], text));
      }
    } finally { if (worker) await worker.terminate(); }
    return {
      text: pages.join('\n\n\n'), pageTexts: pages, lineResults,
      lineCount: lineResults.reduce((sum, lines) => sum + lines.length, 0),
      confidence: confidences.length ? confidences.reduce((a, b) => a + b, 0) / confidences.length : null,
      method: 'Tesseract · Standard-OCR',
      layout: { pages: pageLayouts, source: 'tesseract', pageCount: canvases.length },
      printClassificationAvailable: false,
      handwritingRecognitionAvailable: requestedLanguage === 'de-htr' || requestedLanguage === 'auto' ? false : null
    };
  }

  function init(options) {
    const fileInput = document.getElementById('handwritingImportFile');
    if (!fileInput) return;
    const status = document.getElementById('handwritingImportStatus');
    const fileLabel = document.getElementById('handwritingImportFileName');
    const startButton = document.getElementById('handwritingImportRun');
    const review = document.getElementById('handwritingImportText');
    const reviewWrap = document.getElementById('handwritingImportReview');
    const preview = document.getElementById('handwritingImportPreview');
    const applyButton = document.getElementById('handwritingImportApply');
    const createButton = document.getElementById('handwritingImportCreate');
    const targetSelect = document.getElementById('handwritingImportTarget');
    const languageSelect = document.getElementById('handwritingImportLanguage');
    let selectedFile = null, preparedPages = null, lastConfidence = null, preparedLayout = null, lastMethod = '', busy = false;

    fileInput.addEventListener('change', () => {
      selectedFile = fileInput.files?.[0] || null;
      preparedPages = null; lastConfidence = null; preparedLayout = null; lastMethod = ''; review.value = ''; reviewWrap.hidden = true; preview.hidden = true; preview.replaceChildren();
      fileLabel.textContent = selectedFile ? selectedFile.name + ' · ' + Math.ceil(selectedFile.size / 1024) + ' KB' : 'Noch keine Datei ausgewählt';
      startButton.disabled = !selectedFile || busy;
      applyButton.disabled = true; createButton.disabled = true;
      global.__schreibbotLastImport = null; document.dispatchEvent(new CustomEvent('schreibbot:import-ready'));
      setStatus(status, selectedFile ? 'Datei bereit. Starte die Erkennung.' : 'Noch keine Datei ausgewählt.', '');
    });

    async function recognise() {
      if (!selectedFile || busy) return;
      busy = true; startButton.disabled = true; applyButton.disabled = true; createButton.disabled = true;
      reviewWrap.hidden = true; preview.hidden = true; preview.replaceChildren();
      const progress = message => setStatus(status, message, 'working');
      let canvases = [];
      try {
        progress('Datei wird geöffnet …');
        const loaded = await loadDocumentPages(selectedFile, progress);
        canvases = loaded.canvases || [];
        if (!canvases.length) throw new Error('Es wurden keine Seiten zum Erkennen gefunden.');
        if (canvases.length > MAX_PAGES) throw new Error('Es können maximal ' + MAX_PAGES + ' Seiten pro Import verarbeitet werden.');
        preparedPages = canvases;
        const first = canvases[0];
        const img = document.createElement('canvas'); img.className = 'handwritingImportThumb';
        img.width = first.width; img.height = first.height;
        img.getContext('2d').drawImage(first, 0, 0);
        preview.appendChild(img); preview.hidden = false;
        const result = await runOcr(canvases, languageSelect.value, progress, loaded.textPages || [], loaded.textLayouts || []);
        lastConfidence = result.confidence;
        preparedLayout = result.layout || { pages: canvases.map(canvas => ({ width: canvas.width, height: canvas.height })), source: result.method || 'unknown', pageCount: canvases.length };
        preparedLayout.sourceDimensions = loaded.dimensions || canvases.map(canvas => ({ width: canvas.width, height: canvas.height, unit: 'px' }));
        preparedLayout.sourceFile = selectedFile?.name || '';
        preparedLayout.textPages = loaded.textPages || [];
        lastMethod = result.method || 'Texterkennung';
        global.__schreibbotLastImport = { canvases, result };
        document.dispatchEvent(new CustomEvent('schreibbot:import-ready'));
        review.value = result.text;
        reviewWrap.hidden = false;
        const confidence = lastConfidence == null ? '' : ' · Modell-Konfidenz (nur Richtwert) ca. ' + Math.round(lastConfidence) + '%';
        if (!result.text.trim()) {
          setStatus(status, 'Die Seiten wurden gelesen (' + canvases.length + '), aber es wurde kein Text sicher erkannt. Prüfe das Bild oder exportiere eine schärfere Vorlage.' + confidence, 'error');
          applyButton.disabled = true; createButton.disabled = true;
        } else {
          const methodInfo = lastMethod ? ' · Erkennung: ' + lastMethod : '';
          const confidenceNote = lastConfidence != null && lastConfidence < 72 ? ' · bitte besonders sorgfältig prüfen' : '';
          const layoutInfo = Number.isFinite(Number(result.lineCount)) ? ' · ' + result.lineCount + ' Zeilen mit Position erkannt' : '';
          const modelNote = result.handwritingRecognitionAvailable === false ? ' · Handschriftmodell nicht verfügbar; die Ersatz-OCR erkennt vor allem Druckschrift' : '';
          const printNote = result.handwritingRecognitionAvailable !== false && result.printClassificationAvailable === false ? ' · Druck-/Handschrift-Trennung eingeschränkt; unbekannte schwarze Zeilen werden vorsichtshalber nicht automatisch ersetzt' : '';
          setStatus(status, canvases.length + ' Seite(n) verarbeitet · Quelle: ' + loaded.name + methodInfo + layoutInfo + confidence + confidenceNote + modelNote + printNote + '. Erkannte Wörter kannst du im Textfeld direkt verbessern.', 'success');
          applyButton.disabled = false; createButton.disabled = false;
        }
      } catch (error) {
        console.error('Schreibbot-Handschriftimport fehlgeschlagen:', error);
        setStatus(status, error?.message || 'Die Datei konnte nicht verarbeitet werden.', 'error');
      } finally {
        busy = false; startButton.disabled = !selectedFile;
      }
    }

    function applyText() {
      const text = String(review.value || '').replace(/\r/g, '').trimEnd();
      if (!text.trim()) { setStatus(status, 'Es gibt keinen erkannten Text zum Übernehmen.', 'error'); return false; }
      // Apply approximate source-page format, writing size and line pitch before
      // rendering. The actual letterforms still come from the user's saved profile.
      try { options.applyLayout?.(preparedLayout); } catch (error) { console.warn('Import-Layout konnte nicht automatisch übernommen werden:', error); }
      options.textEl.value = text;
      const fontSelect = document.getElementById('fontPreset');
      if (fontSelect) { fontSelect.value = 'handwriting'; fontSelect.dispatchEvent(new Event('change', { bubbles: true })); }
      options.textEl.dispatchEvent(new Event('input', { bubbles: true }));
      options.textEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setStatus(status, 'Text wurde in den Editor übernommen. Deine gespeicherten Buchstaben und Wörter werden jetzt verwendet.', 'success');
      return true;
    }

    applyButton.addEventListener('click', applyText);
    createButton.addEventListener('click', async () => {
      if (!applyText()) return;
      const kind = targetSelect.value;
      createButton.disabled = true;
      try {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (kind === 'goodnotes') options.exportGoodnotes();
        else if (kind === 'samsung') options.exportSamsung();
        else if (kind === 'png') await options.exportPng();
        else await options.exportPdf();
      } catch (error) {
        console.error('Import-Export konnte nicht gestartet werden:', error);
        setStatus(status, 'Text wurde übernommen, der Export konnte aber nicht gestartet werden: ' + (error?.message || error), 'error');
      } finally { createButton.disabled = false; }
    });

    startButton.addEventListener('click', recognise);
  }

  global.SchreibbotHandwritingImport = { init };
})(window);
