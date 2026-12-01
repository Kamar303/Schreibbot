# Schreibbot – Arbeitsblatt-Update v98

## Verbesserungen

- PDF-Textebenen liefern jetzt echte Zeilen- und Seitenkoordinaten für die Arbeitsblatt-Umwandlung. Die Positionen werden anhand der PDF-Seitenansicht umgerechnet und berücksichtigen auch gedrehte Textobjekte.
- Bei PDFs mit auswählbarem Drucktext wird zusätzlich nach handschriftlichen Ergänzungen auf derselben Seite gesucht. Überlappende OCR-Zeilen werden abgeglichen, damit Text nicht doppelt auftaucht.
- Tesseract-Ersatz-OCR übergibt jetzt einzelne Zeilen samt Position und Konfidenz, statt nur den erkannten Fließtext zurückzugeben. Die Zeilen-Ergebnisse werden auch bei seitenweisem Fallback gespeichert. Wenn nur einzelne Wörter geliefert werden, gruppiert die Funktion sie anhand ihrer Zeilen-IDs oder vertikalen Position.
- Drucktext und Handschrift werden besser unterschieden. Wenn die Zusatz-OCR nicht verfügbar ist, werden unbekannte schwarze Zeilen im Modus „Nur Handschrift“ vorsichtshalber nicht automatisch entfernt.
- Der erkannte Text kann jetzt auch im Arbeitsblatt-Modus direkt kontrolliert und korrigiert werden. Korrekturen werden positionsgenau übernommen, solange die Zahl der Zeilen pro Seite gleich bleibt.
- Beim Entfernen der ursprünglichen Schrift bleiben lange horizontale/vertikale Arbeitsblattlinien eher erhalten.
- Die Handschrift wird bei längeren korrigierten Zeilen stärker verkleinert, damit sie seltener über den ursprünglichen Zeilenbereich hinausläuft.

## Geänderte Dateien

- `handwriting-import.js`
- `handwriting-recognition.js`
- `worksheet-converter.js`
- `index.html`

## Prüfung

JavaScript-Syntaxprüfungen für alle Projekt-JavaScript-Dateien und eingebettete Skripte sowie gezielte Logiktests für PDF-Zeilenboxen, Tesseract-Wortgruppierung und manuelle Zeilenkorrekturen wurden erfolgreich ausgeführt. Eine visuelle Prüfung mit einem echten Arbeitsblatt-Scan war in diesem Durchlauf nicht möglich.
