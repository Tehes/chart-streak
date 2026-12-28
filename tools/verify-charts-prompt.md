# Jahrescharts für Chart Streak ergänzen

> Bitte ergänze die Jahrescharts 2027 gemäß unserem dokumentierten Prüfprozess.
> Recherchiere und verifiziere sämtliche neuen ISRCs, validiere den gesamten Datenbestand
> und erstelle einen Abschlussbericht mit allen vorgenommenen Änderungen und offenen Fällen.

Ersetze 2027 durch das gewünschte Jahr. Arbeite lokal. Die Einzelprüfung übernimmt Codex
im laufenden Auftrag. Es ist kein separater KI-Dienst nötig.

## Quellen sammeln

1. Prüfe den Arbeitsbaum und sichere den Stand der bisherigen Jahresdateien für den Vergleich.
   Setze `END_YEAR` in `config.js` auf das letzte veröffentlichte Chartjahr.
2. Führe `deno task scrape` aus. Es verwendet lokales Chrome (optional über
   `CHROME_EXECUTABLE_PATH`) und legt ausschließlich fehlende Jahresdateien an.
   Kontrolliere die 100 Ränge, Künstler, Titel und Detail-URLs auf offiziellecharts.de.
   Untersuche unerwartete Abweichungen, bevor du fortfährst.
3. Starte `deno task enrich` für neue, unbearbeitete Plätze. Für eine vollständige
   erneute Prüfung verwende `deno task enrich 2027`, für einen einzelnen Platz
   `deno task enrich 2027 46`. Ein vorhandenes `isrc: null` gilt als bearbeitet.
   Enrichment schreibt nur einen temporären JSONL-Bericht. Der Pfad steht im Terminal.
4. Bearbeite jede Zeile einzeln, auch bei wiederkehrenden Aufnahmen. Vergleiche
   `previous` mit der aktuellen Detailseite und kläre Unterschiede. Bestehende bestätigte
   Zuordnungen bleiben erhalten. Lege nötige Korrekturen mit Begründung zur Entscheidung vor.
   Bei Abruffehlern enthält die Zeile `errors`, der Prozess endet mit einem Fehlerstatus.
   Wiederhole die betroffenen Plätze. Ein gescheiterter Abruf belegt keine fehlende ISRC.

## Aufnahme einzeln beurteilen

1. Prüfe auf der Detailseite von Offizielle Deutsche Charts das Jahr und die tatsächlich
   gechartete Veröffentlichung. Berücksichtige Datum, Format, Label, Katalognummer und EAN.
   In `chart.editions` markiert `chartEntry` den Link auf den gesuchten Titel. Mehrere
   Pressungen und verschiedene Versionen auf derselben Single sind möglich.
2. Vergleiche die EAN mit `releases`. Der Prüfmodus berücksichtigt bei einer 13-stelligen
   EAN mit führender Null auch die zwölfstellige UPC. Behalte führende Nullen in Quelldaten.
   Kontrolliere Interpret, Titel, Datum und Katalognummer auch bei gleichem Barcode.
3. Überprüfe in der MusicBrainz-Trackliste die Position, den Versionszusatz und die
   Aufnahme. Bevorzuge die zur Chartfassung gehörige Single- oder Radioversion.
   Prüfe ausdrücklich genannte Remixe, Gastbeiträge und Sprachfassungen. Eine ähnliche
   Laufzeit allein belegt keine Übereinstimmung. Eine MusicBrainz-Aufnahme kann mehrere
   ISRCs enthalten, auch von späteren Veröffentlichungen.
4. Vergleiche die Kandidaten in `checks` mit der Chartfassung. Prüfe die zurückgegebene
   ISRC, Künstler, Titel und Version. Dokumentiere die aktuelle Abspielbarkeit getrennt
   anhand von `readable` und `availableInGermany`. Ein fehlender oder gesperrter
   Deezer-Treffer entwertet einen belegten historischen Code nicht.
5. Vergleiche zusätzlich die Freitexttreffer aus MusicBrainz
   (`recordings`) und Deezer (`results`). Recherchiere Zweifelsfälle einzeln, etwa bei
   [IFPI](https://isrcsearch.ifpi.org/), Discogs, Labels oder den Künstlern selbst. Verwerfe abweichende Neuaufnahmen, Karaoke,
   Livefassungen und Cover, sofern sie nicht selbst gechartet sind.

## Eintragen und prüfen

- Trage `releaseYear` als Zahl und `isrc` in Großbuchstaben ohne Bindestriche ein.
  Bewahre eine belegte historische ISRC auch bei einer späteren digitalen Neuveröffentlichung.
  Verwende `null`, wenn sich die Aufnahme nicht sicher zuordnen lässt.
- Ergänze `alternativeIsrcs` nur für belegte gleichwertige Fassungen. Lasse das Feld
  andernfalls weg. Keine Vorschau-URLs, Anbieter-IDs, Farben oder Laufzeiten übernehmen.
- Prüfe bei wiederkehrenden Detail-URLs alle Jahrgänge auf dieselbe Zuordnung.
  Prüfe das Format mit `^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$` und untersuche Mehrfachbelegungen
  verschiedener Charttitel einschließlich der Alternativen.
- Berichte die geänderten Plätze samt Nachweisen, offenen Fällen und Abweichungen zwischen
  Aufnahme und Streamingverfügbarkeit.

## Abschluss

- Pflege nur die Jahresdatei unter `data/charts/`. Bei widersprüchlichen Belegen
  recherchiere weiter und lege offene Entscheidungen vor. Übernimm ausschließlich
  bestätigte Codes. Erfinde kein Jahr. Dokumentiere begründete Abweichungen von den
  offiziellen Angaben im Abschlussbericht.
- Führe `deno task check` und `deno test` aus. Vergleiche den Diff mit dem Ausgangszustand.
  Die Prüfung vergleicht bestätigte Codes und ihre Reihenfolge mit Git HEAD. Nur bei
  ausdrücklich bestätigten Korrekturen verwende `deno task check --accept-changes`
  und danach `deno task merge --accept-changes`. Struktur- und Zuordnungskonflikte
  bleiben in jedem Fall Fehler.
- Erzeuge mit `deno task merge` die kompakte Spieldatei. Gleiche Detail-URLs werden
  einmal übernommen. Ungeklärte Einträge mit `isrc: null` verbleiben in der Jahresdatei.
  Aufnahmen vor 1978 behalten ihr Jahr und liegen in der ersten Auswahlgruppe.
- Prüfe die Anzahl der Plätze, Wiederholungen, neuen Aufnahmen und offenen Fälle.
  Berichte Abweichungen mit Quellen und nenne historische Codes ohne verfügbaren
  Stream gesondert. Temporäre Berichte gehören außerhalb des Repositories.
  Commit und Veröffentlichung erfordern einen eigenen Auftrag.
