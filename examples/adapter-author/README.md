# Einen eigenen Ticketadapter in Python bauen

Du übernimmst die Schnittstelle von `forge/tickets@1.0.0` aus einem signierten IT-Projekt und implementierst sie als `partner/tickets@1.0.0` mit SQLite. Der Git-Leser liefert eine Revision. Nach der Freigabe entsteht ein Ticket. Beim nächsten Abgleich liefert der Adapter die Ticketnummer und einen Nachrichtentext. Die Nachricht ans Team braucht eine eigene Freigabe. Wenn du direkt den Wechsel zwischen JavaScript und Python ausprobieren möchtest, starte mit dem [optionalen Test für Version 1.1.0](#optional-die-tickethistorie-mit-version-110-übertragen).

Starte im Stammverzeichnis einer vertrauenswürdigen OrgKit-Laufzeit mit `starter adapter` und `review-adapter` oder in einem vorbereiteten Quellprojekt mit installierten Abhängigkeiten. Die Befehle funktionieren in PowerShell und einer POSIX-Shell. Verwende Node.js 24 und Python 3.12 mit SQLite unter dem Befehlsnamen `python`. Der Gesamttest benötigt zusätzlich Git und eine lokale HTTP-Verbindung auf `127.0.0.1`. Alle Daten bleiben lokal.

## 1. Das signierte Beispiel offline einlesen

Wähle für `../ticket-katalog` und `../ticket-python` zwei neue Verzeichnisse in einem privaten, beschreibbaren Arbeitsbereich. OrgKit legt beide an. Das [Transferbeispiel](../project-transfer/README.md) enthält die öffentlichen Testschlüssel und die [Prüfsumme](../project-transfer/sample/SHA256.txt). Für fremde Projekte prüfst du beide unabhängig vom Absender der Datei.

```sh
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json ../ticket-katalog --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8
```

Prüfe in der Vorschau das Zielverzeichnis, den Blueprint `lab/review@1.0.0` und die zwölf Releases einschließlich `forge/tickets@1.0.0`. Ersetze `PRUEFWERT` im zweiten Aufruf durch den Wert des Felds `review` aus deiner Vorschau. Die Prüfsumme nach `--sha256` bleibt unverändert.

```sh
node bin/orgkit.js unpack-blueprint examples/project-transfer/sample/review.json ../ticket-katalog --policy examples/project-transfer/sample/trust.json --sha256 7debd806800add892022dc41111b37590f4b138be61c4e8219c7d02cb0314ad8 --review PRUEFWERT
```

Der Import erzeugt lokale Register und `../ticket-katalog/policy.json`. Das Feld `providers` ist leer. Die mitgelieferten Adapter erhalten keine Ausführungsrechte.

## 2. Die Schnittstelle übernehmen

```sh
node bin/orgkit.js starter adapter partner/tickets ../ticket-python --policy ../ticket-katalog/policy.json --from forge/tickets@1.0.0 --language python
node bin/orgkit.js check ../ticket-python/component.json
node bin/orgkit.js review-adapter ../ticket-python --policy ../ticket-katalog/policy.json
```

Wähle hier die **Komponente** `forge/tickets` als Vorlage. So bleiben die Namen der Anschlüsse und die Abhängigkeit von Git erhalten. Die Capability `forge/queue` allein würde nur einen Ausgang namens `value` erzeugen.

| Anschluss | Aufgabe |
| --- | --- |
| `head` | Empfängt Projekt und Commit über `forge/revision@1.0.0`. |
| `queue` | Liefert über `forge/queue@1.0.0` die Anzahl erstellter Tickets. |
| `queue.open` | Erstellt ein Ticket für eine bereits beobachtete Revision mit einer gültigen Zustellungs-ID. |
| `queue.recent` | Liest bis zu 20 Tickets, neueste zuerst. |
| `queue.created` | Meldet beim nächsten Abgleich ein bestätigtes Ticket mit Nachrichtentext. |

Die erste Prüfung meldet `handlerChanged: false`. In `../ticket-python/contracts.json` findest du die Schemata, die Fingerabdrücke der öffentlichen Schlüssel und die geprüften Versionen. Die Funktionen in `adapter/handlers.py` sind noch Platzhalter.

## 3. Die Ticketlogik einsetzen und prüfen

Prüfe [tickets.py](tickets.py) und führe die [Python-Tests](test_tickets.py) aus. Sie verwenden temporäre SQLite-Datenbanken und prüfen unter anderem ungültige Revisionen, gleichzeitige Wiederholungen und die Wiederherstellung nach einem abgebrochenen Schreibvorgang.

```sh
python -B -m unittest discover -s examples/adapter-author -p test_tickets.py
```

Der nächste Befehl überschreibt die Platzhalterdatei. Verwende ihn nur im frisch erzeugten Projekt. Der Beispielcode erwartet genau den Paketnamen `partner/tickets`.

```sh
node -e "require('node:fs').copyFileSync('examples/adapter-author/tickets.py', '../ticket-python/adapter/handlers.py')"
node bin/orgkit.js review-adapter ../ticket-python --policy ../ticket-katalog/policy.json
```

Erwarte `handlerChanged: true`, `executed: false` und `providerGrantsAdded: 0`. Die Prüfung vergleicht die Schnittstelle und die Vertragsauswahl mit dem Katalog. Sie führt die fünf Dateien unter `adapter/` mit ihren SHA-256-Werten auf. Nur `handlers.py` darf dort vom generierten Stand abweichen. Ein geänderter Handler allein belegt keine funktionierende Implementierung.

Die Python-Tests prüfen die mitgelieferte Datei. Wenn du eigene Logik entwickelst, passe die Tests an deine Kopie an und halte sie außerhalb von `adapter/`. Für eine Veröffentlichung signierst du `component.json` separat und verpackst mit `bundle` das ganze Verzeichnis `adapter/` einschließlich SDK, Lizenz und `routes.json`. Die erzeugte README beschreibt die Befehle. Bewahre Schlüssel und Betreiberdateien außerhalb des Projekts auf.

## 4. Git, Tickets und Teamprotokoll zusammen testen

```sh
node qualification/portable/adapter.mjs .
```

Der [Gesamttest](../../qualification/portable/adapter.mjs) erzeugt **eine eigene temporäre Kopie** aus den mitgelieferten Beispieldateien. Änderungen in `../ticket-python` fließen dort nicht ein. Der Test erzeugt lokale Git-Repositories und Testschlüssel, prüft die Adapterdateien gegen den Git-Stand, signiert Komponente, Blueprint und Python-Paket und installiert sie in einer getrennten Testumgebung. Er startet einen lokalen Hub und simuliert die Rollen für Planung und Freigabe.

Erwarte zwei Tickets und zwei Einträge im lokalen Teamprotokoll für zwei verschiedene Commits. Der Test prüft auch, dass der Hub unberechtigte Freigaben und einen nach der Installation geänderten Handler zurückweist. Nach dem Abbau sind keine Ressourcen mehr aktiv. Ein erfolgreicher Lauf gibt folgendes Ergebnis aus.

```json
{"passed":true,"runner":"python","commits":2,"tickets":2,"notices":2,"approvals":4,"unauthorizedDenied":true,"changedHandlerDenied":true,"remaining":0}
```

## Optional die Tickethistorie mit Version 1.1.0 übertragen

Der folgende [Test](../../qualification/portable/history.mjs) läuft unabhängig von den Schritten 1 bis 4. Er erzeugt einen eigenen signierten Katalog und beide Adapter in einem temporären Verzeichnis. Verwende dieselben Werkzeuge wie für den Gesamttest.

```sh
node qualification/portable/history.mjs .
```

Der Test wechselt von [JavaScript](../ticket-history/handlers.mjs) zu [Python](tickets.py) und zurück. Beim ersten Wechsel ist das zweite Ticket bereits angelegt. Seine Meldung `queue.created` steht noch aus. Der Import übernimmt diesen Zustand ohne Meldung. Erst der nächste Abgleich erzeugt das Ereignis. Am Ende erwartest du vier Tickets, vier Teamnachrichten und acht Freigaben.

Für eigene Entwürfe folge der [Anleitung für beide Sprachen](../../docs/adapter-starter.md#optional-ticket-history-in-python-and-javascript). Die Vorlage `records/reference@1.0.0` ergänzt `queue` um den Anschluss `history`. Der Katalog aus Schritt 1 enthält diese Vorlage nicht. Die Python-Datei aktiviert den zusätzlichen Ausgang `history.pending` und den Export erst für die Komponentenversion `1.1.0`. Der Ausgang zählt noch ausstehende Ticketereignisse. Die [Anleitung zum Transfer](../../docs/ticket-history.md) beschreibt die erforderlichen Berechtigungen und die Prüfung des Zielsystems.

Die [Python-Tests zur Übertragung](test_history.py) laufen auch ohne Hub. Sie prüfen unter anderem, dass ein fehlgeschlagener Import keine Teilbestände hinterlässt und ein erneuter Import keine bestehenden Tickets überschreibt.

```sh
python -B -m unittest discover -s examples/adapter-author -p test_history.py
```

## Grenzen im Betrieb

- Der Betreiber erteilt die Freigabe im Hub. Der Adapter prüft die Zustellungs-ID und die beobachtete Revision. Eine Wiederholung derselben Zustellung liefert denselben Beleg. Eine neue Zustellungs-ID kann für denselben Commit ein weiteres Ticket anlegen.
- Der Betreiber prüft die [Installation](../../docs/preview.md#review-a-bundle) und erlaubt `forge/queue#recent` zum Lesen und `forge/queue#open` für den freigegebenen Ablauf. Nur `recent` gehört in `readOnly`. Für die Wiederholung unterbrochener Abgleiche verwendet der Test [durableApply](../../docs/providers.md#durable-apply) mit `partner/tickets`.
- `destroy` trennt die Komponente und erhält ihre SQLite-Datei mit Tickets, Belegen und Ereignisverlauf. Der Gesamttest räumt sein eigenes temporäres Verzeichnis anschließend auf. In einem echten Betrieb legst du Aufbewahrung und Sicherung selbst fest.
- Alle Testrollen laufen unter demselben Betriebssystemkonto. Prüfe fremden Python-Code vor der Ausführung und trenne produktive Signaturschlüssel von der Laufzeitumgebung.
