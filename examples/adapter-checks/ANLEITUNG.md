# OrgKit Adapter Checks 1.0.0

[English](README.md) · [Prüfformat v1](README.md#v1) · [Download](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0)

Prüfe, ob ein Ticketadapter für Node.js oder Python dieselben Aufträge verlässlich verarbeitet. Die Beispiele verwenden erfundene Git-Revisionen und lokale SQLite-Datenbanken. Du kannst einen Prüflauf freigeben, seinen Bericht getrennt signieren und den Nachweis auf einem anderen Rechner prüfen. Ein Hub, echte Tickets und Zugangsdaten sind dafür nicht erforderlich.

## Paket vorbereiten

Lade `orgkit-adapter-checks-1.0.0.zip` herunter. Optional prüfst du vor dem Entpacken mit der GitHub CLI und Netzwerkzugriff, welcher Workflow das Archiv erstellt hat.

```sh
gh attestation verify orgkit-adapter-checks-1.0.0.zip --repo JanWein/OrgKit --source-ref refs/tags/adapter-checks-v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/adapter-checks.yml
```

Entpacke das Archiv in einen neuen, privaten Ordner. Führe die folgenden Befehle in `orgkit-adapter-checks-1.0.0` aus. Lass `ORGKIT_RUNTIME` ungesetzt, damit die Prüfungen die enthaltene Laufzeit `orgkit-runtime-1.13.0` verwenden. Installiere Node.js 24 und für den Python-Adapter Python 3.12 mit SQLite unter dem Befehlsnamen `python`. Ein npm-Build entfällt.

Verwende für jedes Ergebnis einen **neuen Dateinamen** und für jede Einrichtung und jeden Testlauf ein **neues Verzeichnis**. Die Befehle legen ihre Ziele selbst an. Wähle für `--state` und `--out` Pfade außerhalb des geprüften Adapterprojekts.

## 1. Beide Beispiele offline vorbereiten

```sh
node demo.mjs NEW
```

Die mitgelieferte CLI liest den signierten Beispielkatalog ein und erstellt die Richtlinie `NEW/catalog/policy.json` sowie zwei Projekte. Unter `NEW/node` liegt `acme/tickets`, unter `NEW/python` liegt `partner/tickets`. Die Demo zeigt für beide Projekte den jeweiligen Freigabewert `approval`. Sie führt keinen Adapter aus.

Öffne [queue.json](queue.json). Zwei Fälle mit insgesamt **32 Schritten** prüfen dieselben Verträge in getrennten Arbeitsverzeichnissen. Fünf Aufrufe müssen abgelehnt werden.

- `head` liefert Projekt und Commit. Für eine unbekannte Revision, ein falsches Projekt oder eine fehlende Zustellungs-ID muss `queue.open` scheitern.
- Eine Wiederholung derselben Zustellung liefert dieselbe Ticketnummer. Eine neue Zustellungs-ID kann für denselben Commit ein weiteres Ticket erzeugen. `queue.recent` liefert die neuesten Tickets zuerst.
- Der nächste Abgleich meldet `queue.created`. Eine wiederholte `operationId` muss die ursprüngliche Antwort liefern, auch wenn weitere Tickets warten. Beide Fälle enden mit zwei Aufrufen von `destroy`.

## 2. Den Plan prüfen

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js review-adapter NEW/node --policy NEW/catalog/policy.json
node checks.mjs plan NEW/node queue.json --policy NEW/catalog/policy.json --out node-plan.json
```

Prüfe vor der Freigabe den Quellcode, `component.json`, `contracts.json` und die fünf Dateien unter `adapter/`. Vergleiche Versionen, Prüfsummen und Herausgeber der Verträge `forge/revision@1.0.0` und `forge/queue@1.0.0` mit deiner vertrauenswürdigen Quelle. Kontrolliere in `node-plan.json` die Komponente und das Dateiinventar unter `statement.subject` sowie Prüfsuite, Laufzeit, Sprache, Umgebung und geplante Operationen unter `statement.predicate`. Lies auch die Eingaben und Sollwerte in `queue.json`.

**Nativ nur vertrauenswürdigen Code starten.** Das Prüfprogramm übergibt keine Dienstziele oder Zugangsdaten. Nativer Code hat trotzdem die Datei- und Netzwerkrechte seines Betriebssystemkontos. Nutze eine getrennte Testumgebung ohne produktive Daten oder Schlüssel.

Für Docker füge bei `plan`, `run`, `endorse` und `verify` jeweils dasselbe Argument `--container NAME@sha256:DIGEST` hinzu. Ersetze `NAME` durch den Image-Namen und `DIGEST` durch dessen SHA-256-Wert mit 64 Hexadezimalzeichen in Kleinschreibung. Stelle das geprüfte Image vorab lokal mit `node` bzw. `python3` bereit. Der Test startet ohne Netzwerk, bindet den Adapter schreibgeschützt ein und erlaubt Schreibzugriff auf `/state`. Prüfe auch den Docker-Host. Erzeuge für dieses Profil einen eigenen Plan.

## 3. Den freigegebenen Adapter ausführen

Ersetze `APPROVAL` durch den vollständigen Wert `approval` aus deinem geprüften Plan.

```sh
node checks.mjs run NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --state NEW-STATE --out report.json
```

Nur `run` startet den Adapter. Jeder Schritt läuft in einem eigenen Prozess. Die Schritte eines Falls teilen sich ihren Zustand. Ein erfolgreicher Lauf ergänzt die geprüfte Aussage um `predicate.completed` und schreibt sie als unsignierten Bericht in `report.json`. Bewahre den Bericht mit der Zuordnung zum kontrollierten Lauf auf. Prüfe bei einem Fehler den genannten Fall und Schritt. Eine erwartete Ablehnung erfordert eine gültige Fehlerantwort des Adapters.

Für den Python-Adapter ersetze `NEW/node` in den Befehlen durch `NEW/python`. Verwende seinen eigenen Freigabewert und neue Pfade, etwa `python-plan.json`, `PYTHON-STATE`, `python-report.json` und `python-proof.json`. Nach Änderungen an Code, Verträgen, Prüfsuite oder Umgebung prüfst du den Plan erneut.

## 4. Auf einem getrennten Rechner signieren

Verwende eine eigene vertrauenswürdige Kopie des Pakets. Stelle denselben geprüften Adapter, den Katalog und die Prüfsuite unter den gezeigten Pfaden bereit. Erzeuge den Plan dort erneut und vergleiche `approval`. Übernimm `report.json` nur aus einem nachvollziehbaren Lauf. Prüfe, wer ihn unter welchen Bedingungen ausgeführt hat. Ein passender Bericht allein belegt keine Ausführung.

Erzeuge einmalig ein Ed25519-Schlüsselpaar, falls du noch keines hast. **Der private Schlüssel `reviewer.key` darf für den Adapter niemals erreichbar sein.** Führe auf dem Signierrechner kein `run` aus.

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --report report.json --key reviewer.key --out proof.json
```

Gib `proof.json` weiter. Bestätige den öffentlichen Schlüssel `reviewer.pub` dem Empfänger über einen unabhängigen, vertrauenswürdigen Kanal.

## 5. Den Nachweis prüfen

Prüfe mit einer eigenen Kopie des Adapters, einer vertrauenswürdigen Katalogrichtlinie und dem bestätigten öffentlichen Schlüssel.

```sh
node checks.mjs verify NEW/node queue.json --policy NEW/catalog/policy.json --evidence proof.json --public-key reviewer.pub
```

Erwarte `verified: true`, den Fingerabdruck `verifier` und den bekannten Wert `approval`. Der Abschlusszeitpunkt darf höchstens 30 Tage zurückliegen und höchstens 60 Sekunden in der Zukunft liegen.

**Veröffentlichtes Paket abgleichen.** Wenn dein Katalog auch die signierte Komponente und das signierte Adapterpaket enthält, ergänze den Node-Befehl `verify` um `--adapter PUBLISHER/NAME@VERSION`. Setze die exakte Adapterversion ein und verwende unter `--policy` deine eigene Katalogrichtlinie. Prüfe in `publication` beide Herausgeber, die Prüfsummen, den Einstiegspunkt und das Dateiinventar. Die Demo erstellt lokale Entwürfe und veröffentlicht sie nicht. Überspringe diesen Schritt bei der Demo.

Optional kannst du den Nachweis auf einem weiteren Rechner mit Python 3.12 prüfen. Verwende einen **selbst erzeugten und geprüften** Plan. Installiere die Abhängigkeit aus `requirements.txt` in einer separaten Python-Umgebung aus einer vertrauenswürdigen Paketquelle.

```sh
python -m pip install -r requirements.txt
python -B verify.py node-plan.json proof.json reviewer.pub
```

Python prüft den Nachweis gegen die Plandatei. Es rekonstruiert den Plan weder aus dem Adapter noch aus dem Katalog. Beide Prüfwege bestätigen die Signatur und die Übereinstimmung mit dem Plan. Die Signatur gibt die Aussage der prüfenden Stelle wieder. Sie garantiert weder die Sicherheit des Codes noch das Verhalten an einem echten Ticketsystem. Sie erteilt keine Betriebsrechte.

## Einen Git-Commit bis zur Teamnachricht verfolgen

Der Blueprint [desk.json](desk.json) kombiniert die Ticketverwaltung und das lokale Teamprotokoll. Er erwartet eine Revision über `head` und stellt `queue` und `channel` bereit. Der übergeordnete Blueprint [project.json](project.json) bindet das Git-Repository an. Für das Ticket und die Nachricht ist jeweils eine eigene Entscheidung erforderlich.

Für den **Integrationstest** brauchst du zusätzlich Git und lokale Verbindungen zum temporären Hub. Der Test führt die mitgelieferten Beispiele nativ aus. Nutze dafür ein Testkonto ohne Zugangsdaten. Die Rollen und Freigaben sind automatisiert.

```sh
node --test checks.test.mjs
```

Der [Test](checks.test.mjs) erzeugt beide Adapter und signiert die Berichte mit einem temporären Schlüssel. Er veröffentlicht die Node-Komponente, das Adapterpaket und den ersten Blueprint in einem lokalen Testregister. Eine Version mit geändertem Einstiegspunkt und eine zurückgezogene Version müssen scheitern. Der [Empfänger](workflow.mjs) installiert die geprüfte Fassung, erzeugt einen Git-Commit und prüft nach jeder Entscheidung die tatsächlichen Tickets und Nachrichten. Die temporären Testdaten werden anschließend entfernt. Dieser Test liest keine selbst bearbeiteten Adapterprojekte.

Für ein eigenes Projekt kannst du in `desk.json` den Knoten `tracker` durch eine kompatible Komponente ersetzen. Wähle deinen eigenen Namensraum und aktualisiere den Verweis in `project.json`. Prüfe jede Veröffentlichung erneut. Rechte und Pfade zum Checkout bleiben beim Betreiber.

## Einen eigenen Adapter beisteuern

Erzeuge aus dem Katalog der Demo ein neues Projekt. Der Starter übernimmt die Anschlüsse `head` und `queue` der Komponente `forge/tickets@1.0.0` in die Vorlage.

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js starter adapter team/tickets NEW/local --policy NEW/catalog/policy.json --from forge/tickets@1.0.0 --language node
```

Ersetze im frischen Projekt den Platzhalter in `NEW/local/adapter/handlers.mjs` durch den geprüften Inhalt von [tickets.mjs](tickets.mjs). Ändere in `component(request)` den erwarteten Paketnamen von `acme/tickets` auf `team/tickets`. Lass den Einstiegspunkt, die Routendatei, das SDK und die Lizenz unverändert. Lege zusätzliche Tests außerhalb von `adapter/` ab.

```sh
node orgkit-runtime-1.13.0/bin/orgkit.js review-adapter NEW/local --policy NEW/catalog/policy.json
node checks.mjs plan NEW/local queue.json --policy NEW/catalog/policy.json --out local-plan.json
node checks.mjs run NEW/local queue.json --policy NEW/catalog/policy.json --approve LOCAL_APPROVAL --state LOCAL-STATE --out local-report.json
```

Ersetze `LOCAL_APPROVAL` vor dem letzten Befehl durch `approval` aus `local-plan.json`. Teste anschließend in einer Arbeitskopie, was eine geänderte Sortierung bewirkt. Ändere für `queue.recent` in der SQL-Abfrage `ORDER BY number DESC` in `ORDER BY number ASC`. Bei einem neu geplanten und freigegebenen Lauf muss `tickets-newest-first` scheitern. Stelle die Reihenfolge wieder her und prüfe die endgültige Fassung mit frischen Ausgabepfaden. Signiere nur einen nachvollziehbaren, erfolgreichen Lauf.
