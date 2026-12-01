/* Schreibbot v100 – Arbeitsblatt-Modus: Seite, Bilder und übrigen Text behalten, nur die Schrift in die eigene Handschrift tauschen. */
(function (global) {
  'use strict';
  const $ = id => document.getElementById(id);
  const WORD = /[A-Za-zÄÖÜäöüß]{2,}/g;
  // Häufige deutsche (Schul-)Wörter, grob nach Häufigkeit; Nomen und Anreden stehen schon groß geschrieben. Dazu kommen deine gespeicherten Wörter und alle sicheren Wörter des Dokuments.
  const LEX = ('der die das und ist nicht ein eine einen einem einer ich du er sie es wir ihr mit von zu auf für in im an am aus bei nach vor über unter durch ohne um bis auch noch nur schon sehr wie was wer wo wann warum wenn dass oder aber denn weil als so ja nein Hallo Danke Bitte guten morgen Tag Abend Nacht Tschüss Name Datum Klasse Aufgabe Aufgaben Lösung Lösungen Antwort Antworten Frage Fragen Beispiel Text Satz Sätze Wort Wörter schreibe rechne ergänze verbinde kreuze markiere unterstreiche male zeichne lies beantworte beschreibe erkläre berechne ordne richtig falsch Zahl Zahlen Zeit Woche Montag Dienstag Mittwoch Donnerstag Freitag Samstag Sonntag Januar Februar März April Mai Juni Juli August September Oktober November Dezember heute gestern Jahr Monat Haus Hund Katze Mutter Vater Kind Kinder Freund Freunde Schule Lehrer Lehrerin Schüler Buch Heft Stift Tisch Stuhl Wasser Brot Milch Apfel Baum Blume Sonne Mond Stern Himmel Erde Welt Land Stadt Dorf Straße Auto Bus Zug Fahrrad spielen lernen arbeiten gehen kommen machen sehen sagen geben nehmen haben sein werden können müssen sollen wollen dürfen gut besser schön groß klein neu alt jung lang kurz viel viele wenig mehr alle alles jeder kein keine mein dein unser eins zwei drei vier fünf sechs sieben acht neun zehn zwölf hundert tausend erste zweite dritte mal immer nie oft manchmal hier dort da dann jetzt nun wieder zusammen zwischen gegen seit während wegen Mathe Deutsch Englisch Sachunterricht Kunst Musik Sport Religion Geschichte Biologie Physik Chemie').split(/\s+/);
  const norm = w => w.toLowerCase().replace(/ß/g, 'ss');

  // ---------- Smarte Wortkorrektur ----------
  function dist(a, b, max) { // Damerau-Levenshtein mit frühem Abbruch
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let p2 = null, p = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const c = [i]; let rowMin = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
        c[j] = v; rowMin = Math.min(rowMin, v);
      }
      if (rowMin > max) return max + 1;
      p2 = p; p = c;
    }
    return p[b.length];
  }
  function buildVocab(lines, known) {
    const vocab = new Map();
    const add = (w, rank) => { const k = norm(w); if (k.length >= 3 && !vocab.has(k)) vocab.set(k, { w: k, disp: w, rank }); };
    (known || []).forEach(w => add(String(w), -1));          // eigene gespeicherte Wörter haben Vorrang
    LEX.forEach((w, i) => add(w, i));
    const count = new Map();
    lines.forEach(l => (l.text.match(WORD) || []).forEach(w => count.set(norm(w), (count.get(norm(w)) || 0) + 1)));
    lines.forEach(l => (l.text.match(WORD) || []).forEach(w => { if (l.printed || count.get(norm(w)) > 1) add(w, 300); }));
    return vocab;
  }
  function fixWord(tok, vocab, weak, atStart) {
    const k = norm(tok);
    if (k.length < 3 || vocab.has(k)) return tok;
    const cap = /^[A-ZÄÖÜ]/.test(tok);
    if (k.length < 5 && !weak) return tok;                    // kurze Wörter nur bei unsicherer Zeile anfassen
    if (cap && !atStart && !weak) return tok;                 // Eigennamen mitten im Satz schützen
    const max = k.length >= 8 ? 2 : 1;
    let best = null, bestScore = Infinity;
    for (const e of vocab.values()) {
      const bonus = e.rank < 0 ? -2 : e.rank / 400;
      let s = Infinity;
      if (weak && e.w.length > k.length && e.w.startsWith(k) && e.w.length <= k.length * 2 + 2) s = 1 + (e.w.length - k.length) * .6 + bonus; // abgeschnitten: „hal“ → „Hallo“
      const d = dist(k, e.w, max);
      if (d <= max) s = Math.min(s, d * 3 + bonus);
      if (s < bestScore) { bestScore = s; best = e; }
    }
    if (!best) return tok;
    const out = (cap || /^[A-ZÄÖÜ]/.test(best.disp)) ? best.w[0].toUpperCase() + best.w.slice(1) : best.w;
    return tok === tok.toUpperCase() && tok.length > 2 ? out.toUpperCase() : (best.disp.toLowerCase().replace(/ß/g, 'ss') === best.w && /[ßäöü]/i.test(best.disp) ? (cap ? best.disp[0].toUpperCase() + best.disp.slice(1) : best.disp) : out);
  }
  function correctLine(text, confidence, vocab) {
    const weak = Number(confidence) < .8;
    return text.replace(WORD, (w, off) => fixWord(w, vocab, weak, off <= 1));
  }

  // ---------- Tinte entfernen (Bilder und Linien bleiben, nur dunkle/farbige Striche verschwinden) ----------
  function eraseInk(ctx, box, pad) {
    const x0 = Math.max(0, Math.floor(box.left - pad)), y0 = Math.max(0, Math.floor(box.top - pad));
    const x1 = Math.min(ctx.canvas.width, Math.ceil(box.right + pad)), y1 = Math.min(ctx.canvas.height, Math.ceil(box.bottom + pad));
    const w = x1 - x0, h = y1 - y0; if (w < 3 || h < 3) return null;
    const img = ctx.getImageData(x0, y0, w, h), d = img.data, rs = [], gs = [], bs = [];
    const edge = (x, y) => { const i = (y * w + x) * 4; rs.push(d[i]); gs.push(d[i + 1]); bs.push(d[i + 2]); };
    for (let x = 0; x < w; x += 2) { edge(x, 0); edge(x, h - 1); }
    for (let y = 0; y < h; y += 2) { edge(0, y); edge(w - 1, y); }
    const med = a => a.sort((p, q) => p - q)[a.length >> 1], bg = [med(rs), med(gs), med(bs)];
    const mask = new Uint8Array(w * h); let n = 0, sr = 0, sg = 0, sb = 0;
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      if (Math.abs(d[p] - bg[0]) + Math.abs(d[p + 1] - bg[1]) + Math.abs(d[p + 2] - bg[2]) > 150) mask[i] = 1;
    }
    // Preserve long, thin worksheet rules and table borders. They often cross the
    // OCR box and must remain visible after the original letters have been removed.
    const protectedPixels = new Uint8Array(w * h);
    const minHorizontalRun = Math.max(18, Math.round(w * 0.58));
    for (let y = 0; y < h; y++) {
      let run = 0, longest = 0, start = 0, bestStart = 0;
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x]) { if (!run) start = x; run++; if (run > longest) { longest = run; bestStart = start; } }
        else run = 0;
      }
      if (longest >= minHorizontalRun && h <= Math.max(54, w * 0.22)) {
        for (let x = bestStart; x < bestStart + longest; x++) protectedPixels[y * w + x] = 1;
      }
    }
    const minVerticalRun = Math.max(22, Math.round(h * 0.58));
    for (let x = 0; x < w; x++) {
      let run = 0, longest = 0, start = 0, bestStart = 0;
      for (let y = 0; y < h; y++) {
        if (mask[y * w + x]) { if (!run) start = y; run++; if (run > longest) { longest = run; bestStart = start; } }
        else run = 0;
      }
      if (longest >= minVerticalRun && w <= Math.max(54, h * 0.22)) {
        for (let y = bestStart; y < bestStart + longest; y++) protectedPixels[y * w + x] = 1;
      }
    }
    for (let i = 0; i < w * h; i++) {
      if (protectedPixels[i]) { mask[i] = 0; continue; }
      if (mask[i]) { const p = i * 4; n++; sr += d[p]; sg += d[p + 1]; sb += d[p + 2]; }
    }
    const m2 = mask.slice();                                   // 1 px verbreitern: Anti-Aliasing-Rand mit entfernen
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!mask[i] && !protectedPixels[i] && (mask[i - 1] || mask[i + 1] || mask[i - w] || mask[i + w])) m2[i] = 1;
    }
    for (let i = 0; i < w * h; i++) if (m2[i] && !protectedPixels[i]) { const p = i * 4; d[p] = bg[0]; d[p + 1] = bg[1]; d[p + 2] = bg[2]; d[p + 3] = 255; }
    ctx.putImageData(img, x0, y0);
    return n > 20 ? `rgb(${Math.round(sr / n * .8)},${Math.round(sg / n * .8)},${Math.round(sb / n * .8)})` : '#1a1a1a';
  }

  // ---------- Umwandlung ----------
  const isPrinted = l => {
    const source = String(l?.recognitionSource || '');
    // A known per-line classifier result always wins, including for Tesseract
    // fallback lines. This prevents a handwriting line from being reclassified
    // as print merely because Tesseract supplied its transcript.
    if (source === 'pdf-text-layer') return true;
    if (l?.classificationKnown === true) return l?.printed === true;
    if (l?.printed === true) return true;
    // The HTR segmenter only emits handwriting candidates. If no independent
    // print classifier was available, keep those candidates on the handwriting
    // path rather than silently treating every dark line as printed text.
    if (source === 'htr-line-crop') return false;
    if (l?.inkColorOnly || l?.eraseHue) return false;
    // Tesseract-only fallback has no independent handwriting classifier.
    if (source === 'tesseract-line' || /Tesseract/i.test(l?.engine || '')) return true;
    // Unknown legacy black text remains protected by default.
    return true;
  };

  const isSelectedForMode = (line, mode) => mode === 'all'
    || (mode === 'hand' && !line.printed)
    || (mode === 'print' && line.printed);

  const finiteCoordinate = value => value !== null && value !== undefined
    && String(value).trim() !== '' && Number.isFinite(Number(value));
  function readLineBounds(line) {
    const box = line?.bbox || line?.bounds || line || {};
    const left = line?.left ?? box.left ?? box.x0;
    const top = line?.top ?? box.top ?? box.y0;
    const right = line?.right ?? box.right ?? box.x1;
    const bottom = line?.bottom ?? box.bottom ?? box.y1;
    if (![left, top, right, bottom].every(finiteCoordinate)) return null;
    const bounds = { left: Number(left), top: Number(top), right: Number(right), bottom: Number(bottom) };
    return bounds.right - bounds.left >= 4 && bounds.bottom - bounds.top >= 4 ? bounds : null;
  }

  // Apply the user's corrections to the positioned OCR lines only when the line
  // structure still matches. That avoids shifting every following line after an edit.
  function applyReviewedText(result, value, pageCount) {
    const source = Array.isArray(result?.lineResults) ? result.lineResults : [];
    const lineResults = source.map(lines => (lines || []).map(line => ({ ...line })));
    const text = String(value ?? result?.text ?? '').replace(/\r/g, '').trimEnd();
    const parts = pageCount === 1 ? [text] : text.split(/\n{3,}/);
    let alignedLines = 0, unalignedPages = 0;
    if (parts.length !== pageCount) return { lineResults, alignedLines, unalignedPages: pageCount };
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
      const recognized = lineResults[pageIndex] || [];
      const edited = parts[pageIndex].split(/\n/).map(line => line.trim()).filter(Boolean);
      if (edited.length !== recognized.length) {
        if (recognized.length || edited.length) unalignedPages++;
        continue;
      }
      for (let lineIndex = 0; lineIndex < recognized.length; lineIndex++) {
        if (edited[lineIndex]) {
          recognized[lineIndex].text = edited[lineIndex];
          alignedLines++;
        }
      }
      lineResults[pageIndex] = recognized;
    }
    return { lineResults, alignedLines, unalignedPages };
  }

  async function convert(canvases, lineResults, o) {
    let inputLines = 0, rejectedLines = 0;
    const pages = canvases.map((_, i) => {
      const candidates = Array.isArray(lineResults?.[i]) ? lineResults[i] : [];
      inputLines += candidates.length;
      const page = canvases[i];
      return candidates.map(line => {
        const bounds = readLineBounds(line);
        if (!bounds || !String(line?.text || '').trim()) { rejectedLines++; return null; }
        // Clamp OCR coordinates to the actual page; malformed/out-of-range boxes
        // must not erase or draw outside the page canvas.
        const clipped = {
          left: Math.max(0, Math.min(page.width, bounds.left)),
          top: Math.max(0, Math.min(page.height, bounds.top)),
          right: Math.max(0, Math.min(page.width, bounds.right)),
          bottom: Math.max(0, Math.min(page.height, bounds.bottom))
        };
        if (clipped.right - clipped.left < 4 || clipped.bottom - clipped.top < 4) { rejectedLines++; return null; }
        return { ...line, ...clipped, text: String(line.text).trim(), printed: isPrinted(line) };
      }).filter(Boolean);
    });
    const all = pages.flat();
    const handwritingCount = all.filter(line => !line.printed).length;
    const printedCount = all.length - handwritingCount;

    // Preserve the original transcript to count all changes (local and remote).
    all.forEach(line => { line.original = line.text; });
    if (o.smart) {
      const vocab = buildVocab(all, o.known);
      all.forEach(line => { line.text = correctLine(line.text, line.confidence, vocab); });
    }

    // The optional cloud AI is independent from the local word correction and
    // only receives lines which the user chose to replace. It never receives
    // page images, coordinates, or the document itself.
    let aiAttempted = false, aiCorrected = 0, aiError = '';
    const aiTargets = all.filter(line => isSelectedForMode(line, o.mode));
    if (typeof o.ai === 'function' && aiTargets.length) {
      aiAttempted = true;
      try {
        const before = aiTargets.map(line => line.text);
        const corrected = await o.ai(before);
        if (!Array.isArray(corrected) || corrected.length !== before.length) {
          throw new Error('Die KI hat nicht dieselbe Anzahl Textzeilen zurückgegeben.');
        }
        corrected.forEach((value, index) => {
          if (typeof value !== 'string') return;
          const candidate = value.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
          if (!candidate || candidate.length > Math.max(240, before[index].length * 2.5)) return;
          if (candidate !== before[index]) aiCorrected++;
          aiTargets[index].text = candidate;
        });
      } catch (error) {
        aiError = String(error?.message || error || 'Unbekannter KI-Fehler').slice(0, 240);
        console.warn('Schreibbot-KI-Korrektur nicht verfügbar; lokale Erkennung wird verwendet:', error);
      }
    }

    let done = 0, fixed = 0;
    const out = canvases.map((src, i) => {
      const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
      const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(src, 0, 0);
      for (const l of pages[i]) {
        if (!isSelectedForMode(l, o.mode)) continue;
        const H = Math.max(8, l.bottom - l.top), W = l.right - l.left;
        const ink = eraseInk(ctx, l, Math.max(2, H * .06)) || '#1a1a1a';
        o.draw(ctx, l.text, l.left, l.bottom - H * .24, H * .8 * o.scale, ink, W * 1.05);
        done++; if (l.original !== l.text) fixed++;
      }
      return c;
    });
    return {
      canvases: out, done, fixed, total: all.length, inputLines, rejectedLines,
      handwritingCount, printedCount, positioned: all.length,
      aiAttempted, aiChecked: aiAttempted ? aiTargets.length : 0, aiCorrected, aiError,
      correctedLineResults: pages.map(page => page.map(line => ({ ...line })))
    };
  }

  // ---------- Minimaler PDF-Writer (JPEG-Seiten) ----------
  function pdfFromCanvases(cs) {
    const enc = new TextEncoder(), parts = [], offs = []; let len = 0;
    const push = b => { const u = typeof b === 'string' ? enc.encode(b) : b; parts.push(u); len += u.length; };
    const obj = (n, body) => { offs[n] = len; push(n + ' 0 obj\n' + body + '\nendobj\n'); };
    push('%PDF-1.4\n'); obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Count ' + cs.length + ' /Kids [' + cs.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
    cs.forEach((c, i) => {
      const p = 3 + i * 3, w = (c.width * .75).toFixed(2), h = (c.height * .75).toFixed(2);
      const jpg = Uint8Array.from(atob(c.toDataURL('image/jpeg', .92).split(',')[1]), ch => ch.charCodeAt(0));
      obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${p + 1} 0 R >> >> /Contents ${p + 2} 0 R >>`);
      offs[p + 1] = len; push(`${p + 1} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${c.width} /Height ${c.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`); push(jpg); push('\nendstream\nendobj\n');
      const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
      obj(p + 2, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    });
    const total = 3 + cs.length * 3, xref = len;
    push('xref\n0 ' + total + '\n0000000000 65535 f \n');
    for (let i = 1; i < total; i++) push(String(offs[i]).padStart(10, '0') + ' 00000 n \n');
    push('trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(parts, { type: 'application/pdf' });
  }

  // ---------- Oberfläche ----------
  function init(opts) {
    const run = $('hwWsRun'); if (!run) return;
    const status = $('hwWsStatus'), out = $('hwWsOut'), step3 = $('hwStep3');
    const say = (t, type) => { status.className = 'handwritingImportStatus' + (type ? ' is-' + type : ''); status.textContent = t; };
    const save = opts.download || ((blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.style.display = 'none'; document.body.appendChild(a); a.click(); a.remove(); });
    const button = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.addEventListener('click', fn); return b; };
    const syncFlow = () => { // Umschalter „Arbeitsblatt“ / „Neuer Text“
      const v = (document.querySelector('input[name="hwFlow"]:checked') || {}).value || 'sheet';
      $('hwFlowSheet').hidden = v !== 'sheet'; $('hwFlowText').hidden = v !== 'text';
      document.querySelectorAll('.hwFlowTabs label').forEach(l => l.classList.toggle('is-active', l.querySelector('input').checked));
    };
    document.querySelectorAll('input[name="hwFlow"]').forEach(r => r.addEventListener('change', syncFlow)); syncFlow();
    document.addEventListener('schreibbot:import-ready', () => { // Schritt 3 erscheint erst nach erfolgreicher Erkennung
      const ok = !!global.__schreibbotLastImport;
      run.disabled = !ok; out.replaceChildren(); say('Bilder und der übrige Text bleiben an ihrer Stelle.');
      if (step3) { step3.hidden = !ok; if (ok) step3.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    });
    run.addEventListener('click', async () => {
      const last = global.__schreibbotLastImport; if (!last) return;
      run.disabled = true; out.replaceChildren(); say('Arbeitsblatt wird in deiner Handschrift neu gesetzt …', 'working');
      try {
        const reviewed = applyReviewedText(last.result, $('handwritingImportText')?.value, last.canvases.length);
        const aiEnabled = !!$('hwWsAi')?.checked;
        if (aiEnabled) say('Lokale Korrektur und KI-Prüfung der ausgewählten Textzeilen laufen …', 'working');
        const res = await convert(last.canvases, reviewed.lineResults, {
          mode: $('hwWsMode').value,
          smart: $('hwWsSmart').checked,
          scale: (Number($('hwWsScale').value) || 100) / 100,
          draw: opts.drawHandwritingLine,
          known: opts.knownWords ? opts.knownWords() : [],
          ai: aiEnabled ? opts.aiCorrect : null
        });
        if (!res.done) {
          if (!res.positioned) {
            say('Die Erkennung hat ' + (res.inputLines || 0) + ' Textzeile(n) geliefert, aber keine davon hat gültige Seitenpositionen. Bitte starte „Handschrift erkennen“ erneut. Bei einer PDF kann „Neuer Text“ den erkannten Text trotzdem übernehmen.', 'error');
          } else if ($('hwWsMode').value === 'hand' && !res.handwritingCount) {
            say(res.positioned + ' positionierte Zeile(n) wurden erkannt, aber keine als Handschrift eingestuft. Prüfe die Vorlage oder wähle „Handschrift + gedruckter Text“, wenn wirklich beide Textarten ersetzt werden sollen.', 'error');
          } else if ($('hwWsMode').value === 'print' && !res.printedCount) {
            say(res.positioned + ' positionierte Zeile(n) wurden erkannt, aber keine als Drucktext eingestuft. Wähle „Handschrift + gedruckter Text“, wenn beide Textarten ersetzt werden sollen.', 'error');
          } else {
            say('Es wurden ' + res.positioned + ' Zeile(n) mit Positionen erkannt, aber keine passende Zeile für diese Auswahl gefunden. Prüfe die Erkennungsart und die Vorlage.', 'error');
          }
          return;
        }
        const pdf = pdfFromCanvases(res.canvases), file = new File([pdf], 'arbeitsblatt-meine-handschrift.pdf', { type: 'application/pdf' });
        const strip = document.createElement('div'); strip.className = 'hwStrip'; res.canvases.forEach(c => strip.appendChild(c));
        const bar = document.createElement('div'); bar.className = 'hwExportBar';
        if (navigator.canShare && navigator.canShare({ files: [file] })) bar.appendChild(button('📤 Teilen / in GoodNotes öffnen', 'primary', () => navigator.share({ files: [file], title: 'Arbeitsblatt in meiner Handschrift' }).catch(e => { if (e && e.name !== 'AbortError') save(pdf, file.name); })));
        bar.appendChild(button('⬇ PDF speichern', 'secondary', () => save(pdf, file.name)));
        const more = document.createElement('details'); more.className = 'hwMore';
        const sum = document.createElement('summary'); sum.textContent = 'Einzelne Seiten als PNG'; more.appendChild(sum);
        const pngBar = document.createElement('div'); pngBar.className = 'hwExportBar'; more.appendChild(pngBar);
        res.canvases.forEach((c, i) => pngBar.appendChild(button('⬇ Seite ' + (i + 1), 'secondary', () => c.toBlob(b => b && save(b, 'arbeitsblatt-seite-' + (i + 1) + '.png'), 'image/png'))));
        const tip = document.createElement('p'); tip.textContent = 'GoodNotes: Importieren → PDF · Samsung Notes: Hinzufügen → PDF';
        out.append(strip, bar, more, tip);
        const reviewInfo = reviewed.unalignedPages ? ' · ' + reviewed.unalignedPages + ' Seite(n) konnten wegen geänderter Zeilenumbrüche nicht positionsgenau übernommen werden' : ' · ' + reviewed.alignedLines + ' geprüfte Zeilen übernommen';
        if (res.aiAttempted && !res.aiError && !reviewed.unalignedPages && Array.isArray(res.correctedLineResults)) {
          const correctedReview = res.correctedLineResults.map(page => page.map(line => line.text).join('\n')).join('\n\n\n');
          const reviewField = $('handwritingImportText');
          if (reviewField) reviewField.value = correctedReview;
        }
        const aiInfo = !res.aiAttempted ? '' : res.aiError
          ? ' · KI nicht erreichbar (' + res.aiError + '); lokale Erkennung wurde weiterverwendet'
          : ' · KI hat ' + res.aiCorrected + ' von ' + res.aiChecked + ' ausgewählten Zeile(n) korrigiert; Textkontrolle aktualisiert';
        say(res.done + ' von ' + res.total + ' erkannten Zeilen umgewandelt (' + res.handwritingCount + ' Handschrift, ' + res.printedCount + ' Drucktext), ' + res.fixed + ' Zeile(n) korrigiert' + aiInfo + reviewInfo + '. Bilder und der übrige Text blieben erhalten.', res.aiError || reviewed.unalignedPages ? 'working' : 'success');
      } catch (e) { console.error(e); say(e?.message || 'Umwandlung fehlgeschlagen.', 'error'); }
      finally { run.disabled = !global.__schreibbotLastImport; }
    });
  }
  global.SchreibbotWorksheet = { init, convert, correctLine, buildVocab, applyReviewedText, pdfFromCanvases };
})(window);
