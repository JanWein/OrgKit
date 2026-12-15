# Den Teamkanal wechseln und Zustellbelege behalten

[English](HISTORY.md) · [Adapter Checks 1.3.0](ANLEITUNG.md) · [Prüfung und Übergabe](UEBERGABE.md)

Ein Git-Commit löst ein Ticket aus. Das Team erhält eine Nachricht mit einem Zustellbeleg. Wenn die Organisation ihren Nachrichtenkanal von Node.js auf Python umstellt, soll die erste Nachricht ihren ursprünglichen Beleg behalten. Ein zweiter Commit soll genau ein neues Ticket und eine neue Nachricht erzeugen.

## Wechsel ausprobieren

Nutze das [geprüfte Paket](ANLEITUNG.md#paket-vorbereiten) mit OrgKit 1.36.0, Node.js 24, Python 3.12 mit SQLite als `python` und Git mit Unterstützung für `git --no-lazy-fetch version`. Entpacke das Paket in einen neuen, kurzen Pfad. Verwende ein isoliertes Testkonto ohne Geheimnisse, Dienstzugänge oder konfigurierte Prüfschlüsselrichtlinie. Der Test erzeugt temporäre Schlüssel und eine eigene Richtlinie.

Starte den Test in einer separaten Umgebung ohne `ORGKIT_REVOCATIONS`, `ORGKIT_REVIEWER_POLICY` oder `ORGKIT_REVIEWER_POLICY_SHA256`. Behalte die Richtlinien des Betriebs unverändert bei. Die Freigabe erfordert alle 4.918 unveränderten Dateien der mitgelieferten Laufzeit. Bei einem Start aus dem Quellcode muss `ORGKIT_RUNTIME` auf eine frisch entpackte Ausgabe 1.36.0 verweisen. Sichere das Paket, die Suchpfade und die verwendeten Programme vor Änderungen durch andere Benutzer.

```sh
node history-demo.mjs
```

Kontrolliere `executed: false`, `providerGrantsAdded: 0`, die Prüfsummen, Berechtigungen und automatischen Schritte. Ersetze anschließend `PREVIEW_SHA256` durch den Wert `approval` dieser Vorschau. Damit erlaubst du **native Codeausführung** und automatische Entscheidungen für diesen lokalen Test.

```sh
node history-demo.mjs --approve PREVIEW_SHA256
```

Der Test führt zwei Prüfungen mit je 32 Schritten aus, veröffentlicht zwei Versionen in temporären lokalen Registern, prüft die bereitgestellten Adapter und startet einen lokalen Hub. Git, Tickets und Nachrichten bleiben auf dem Rechner. Jede Version umfasst 7 signierte Definitionen im Team, 9 im Projekt, 10 im IT-Bereich und 11 in der Organisation.

Erwarte zwei Commits, zwei Tickets, zwei Nachrichten, vier Zustellfreigaben und `remaining: 0`. Der Hub blockiert den Wechsel, solange eine Nachricht auf Freigabe wartet. `preservedReference: true` bestätigt, dass der erste Beleg die Migration überstanden hat. Nach dem Abbau der Testumgebung wird der erste Prüfschlüssel gesperrt. `withdrawnBlocked: true` und `activeReceiptMatched: true` bestätigen, dass nur noch die zweite Übergabe die Prüfung besteht. Diese Kontrolle lässt laufende Installationen unverändert. Ein Betreiber verwaltet alle Rollen und die erfundenen Testdaten.

## Beispiel-Blueprints behalten

Wähle ein neues Zielverzeichnis und prüfe die **Exportvorschau** gesondert.

```sh
node history-demo.mjs --export editions
node history-demo.mjs --export editions --approve EXPORT_APPROVAL
```

Verwende deren `approval` als `EXPORT_APPROVAL`. Der freigegebene Befehl führt den kompletten Test durch und speichert acht signierte Definitionspakete, acht öffentliche Schlüssel, `trust.json` und `SHA256SUMS.txt`. Verwirf unvollständige Ausgaben bei Fehlern. Die Dateinamen kombinieren `team`, `project`, `division` oder `company` mit `1.0.0` oder `1.1.0` und `.orgkit.json`. Die Pakete enthalten weder ausführbare Adapter noch Betriebsdaten. Verwende beim Einlesen eines Teams mit `unpack-blueprint` die Option `--part`.

Ersetze für diesen lokalen Vergleich `OLD_SHA` und `NEW_SHA` durch die Prüfsummen der beiden Organisationsdateien aus `SHA256SUMS.txt`.

```sh
node compare.mjs editions/company-1.0.0.orgkit.json OLD_SHA editions/trust.json editions/company-1.1.0.orgkit.json NEW_SHA editions/trust.json
```

Der [Vergleich](compare.mjs) nutzt temporäre Kataloge und `review-update`. Er erwartet zwei vollständige Blueprints mit demselben Namen und einer neueren zweiten Version. Teamteile lassen sich damit nicht vergleichen. Im Beispiel zeigt `update.resources` nur für `source/division/project/desk/team` einen Wechsel der veröffentlichten Komponente und des Anbieters. Bindungen, Abläufe und Exporte bleiben gleich. Der Vergleich erteilt keine Ausführungsrechte und verschiebt keine Daten. Nutze bei echten Übergaben separat freigegebene Richtlinien und unabhängig bestätigte Prüfsummen. Eine mitgelieferte Richtlinie allein begründet kein Vertrauen.

Vergleiche bei der Organisation `update.review` mit `updateReview` aus dem Testlauf. Die zusätzliche Prüfsumme `comparison` bindet auch die Übergaben und die gewählten Vertrauensrichtlinien ein. Sie kann bei anderen Empfängern abweichen.

## Eigenen Kanal vorbereiten

Verwende neue Pfade. Auf jedem Rechner erzeugt die erste Zeile einmalig den Beispielkatalog. Die weiteren Befehle signieren den [Vertrag](history.json) und die [Schnittstellenvorlage](history-reference.json) beim Herausgeber.

```sh
node demo.mjs sample
node orgkit-runtime-1.36.0/bin/orgkit.js keygen records
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint records.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish history.json records-registry --key records.key
node orgkit-runtime-1.36.0/bin/orgkit.js publish history-reference.json records-registry --key records.key
```

Lass `records.key` beim Herausgeber. Lege `records-registry` und `records.pub` auf jedem Test- und Empfängerrechner neben `sample` ab. Verwende als `RECORDS_KEY` den bestätigten **Fingerabdruck des öffentlichen Schlüssels**. Ersetze `HISTORY_SHA` und `REFERENCE_SHA` durch die jeweiligen `sha256`-Werte der Veröffentlichungen. Die neue Richtlinie behält die Festlegungen für `forge` und die leere Liste der Anbieterrechte in `providers`.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/policy.json'); p.sources.records={location:'../../records-registry',publicKey:'../../records.pub',fingerprint:'RECORDS_KEY',snapshot:{'records/channel-history@1.0.0':'HISTORY_SHA','records/channel-reference@1.0.0':'REFERENCE_SHA'}}; fs.writeFileSync('sample/catalog/standard.json',JSON.stringify(p,null,2),{flag:'wx'})"
node history-suite.mjs sample/catalog/standard.json RECORDS_KEY history-suite.json
```

Erzeuge ein neues Node.js-Projekt. Setze die Komponentenversion auf `1.1.0` und ersetze nur die erzeugte Handlerdatei durch das [Beispiel](history-channel.mjs). Prüfe alle Dateien, bevor du sie mit deiner Git-Identität eincheckst.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter acme/channel portable --from records/channel-reference@1.0.0 --language node --policy sample/catalog/standard.json
node -e "const fs=require('node:fs'), path='portable/component.json', p=JSON.parse(fs.readFileSync(path)); p.version='1.1.0'; fs.writeFileSync(path,JSON.stringify(p,null,2)+'\n'); fs.copyFileSync('history-channel.mjs','portable/adapter/handlers.mjs')"
```

```sh
git -C portable init
git -C portable -c core.autocrlf=false add -- adapter component.json contracts.json
git -C portable commit -m "Review portable channel"
git -C portable rev-parse HEAD
```

Verwende für Python ein neues Verzeichnis, `partner/channel`, `--language python`, [history-channel.py](history-channel.py) und `adapter/handlers.py`. Version und Testsuite bleiben gleich.

Trage als `COMMIT` die vollständige Git-ID ein, um `plan.json` zu erzeugen. Prüfe die Verträge, das Dateiinventar und die erwarteten Schritte.

```sh
node checks.mjs plan portable history-suite.json --policy sample/catalog/standard.json --commit COMMIT --out plan.json
```

Ersetze nach der Freigabe `TEST_APPROVAL` durch den Wert `approval` des Plans. Der nächste Befehl führt den eingecheckten Handler nativ aus.

```sh
node checks.mjs run portable history-suite.json --policy sample/catalog/standard.json --commit COMMIT --approve TEST_APPROVAL --state test-state --out report.json
```

Fahre mit [Prüfung, Signatur und Übergabe](UEBERGABE.md) fort. Verwende dabei dieses Repository, die erzeugte Testsuite und die neue Richtlinie. Erstelle `operator.json` aus `standard.json`. Verwende bei Veröffentlichung, Richtlinie und Installation die Version `1.1.0` für Kanal und Adapter. Das Team benötigt `project` und enthält sieben Definitionen. Setze `nodes.desk.inputs.project` auf denselben Wert wie `nodes.repo.inputs.project`. Die Testsuite prüft jeweils eine Implementierung. Mit `node --test history-channel.test.mjs` testest du die Übernahme zwischen beiden Beispieladaptern über die letzten 20 Nachrichten hinaus.

## Vertrag für den Verlauf

Im Betrieb liefert `channel` die Ticket- und Nachrichtenzähler und `history` die Anzahl `retained`. Übertrage den Verlauf über **history** mit `records/channel-history@1.0.0`. Halte die Feldreihenfolge für den Prüfsummenvergleich beim Zurücklesen genau ein.

| Feld | Vorgabe |
| --- | --- |
| `project` | Pflichtangabe nach `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$`. Ein Projekt je Speicher. |
| `notices` | Liste mit 0–512 Einträgen in Einfügereihenfolge, ältester zuerst. |
| 1. `delivery` | Eindeutige Zeichenfolge aus 64 Hexadezimalziffern mit Kleinbuchstaben. |
| 2. `commit` | Zeichenfolge aus 40 oder 64 Hexadezimalziffern mit Kleinbuchstaben. |
| 3. `number` | Ganze Zahl von 1 bis einschließlich 9007199254740991. |
| 4. `reference` | Eindeutige Zeichenfolge aus 1–128 sichtbaren ASCII-Zeichen ohne Leerzeichen. Unverändert übernehmen. |

Rekonstruiere jede Nachricht exakt als `PROJECT · Review ticket #NUMBER opened for commit COMMIT.` Eine identische Wiederholung liefert den ursprünglichen Beleg. Veränderte Eingaben unter derselben Zustell-ID scheitern. Bei voller Kapazität bleiben vorhandene Belege erhalten und neue Zustellungen werden abgelehnt. Das Betriebsjournal bleibt lokal. Keiner der beiden Adapter importiert den alten Speicher der Version 1.0.0.

## Prüfung beim Betreiber

Kläre ausstehende Zustellungen auf den betroffenen Wegen, halte Schreibvorgänge an und sichere beide Speicher. Das Ziel muss leer sein oder exakt den Anfang des eingehenden Verlaufs für dasselbe Projekt enthalten. Brich bei Abweichungen oder Verkürzungen ab.

Prüfe beide Empfangsbelege anhand der aktuellen Vertrauensentscheidungen. Erteile auf beiden Seiten `durableApply` für das jeweilige Paket und `migrate` für den Verlaufsvertrag. Hinterlege auf beiden Seiten denselben geprüften Eintrag in `migrationRoutes`. Das [Hub-Beispiel](history-hub.mjs) verwendet `migration-route` für `division/project/desk/team` und bindet beide Komponenten und den Vertrag an ihre Prüfsummen. Prüfe Lese-, Schreib- und Bereitstellungsrechte getrennt.

Gemeinsam genutzte Blueprints enthalten keine einmaligen Übertragungsanweisungen. Der [lokale Entwurf](history-cutover.mjs) erstellt private temporäre Kopien der verschachtelten Ebenen, setzt `transfer: "history"` am konkreten Kanal und aktualisiert die Festlegungen der übergeordneten Ebenen. Prüfe den Migrationsplan, vergleiche den zurückgelesenen Verlauf und wechsle dann zur signierten Zielversion ohne Übertragungsanweisung. Bewahre die Quelle auf, bis Ziel und Zustellbelege geprüft sind.
