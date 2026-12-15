# OrgKit Adapter Checks 1.3.0

[English](README.md) · [Prüfformat v1](README.md#v1) · [Belege in v2](README.md#v2) · [Download](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0)

**Den Anbieter eines Teamkanals wechseln.** [Übertrage den unterstützten Verlauf von Node.js nach Python](VERLAUF.md), behalte die Zustellbelege und vergleiche die signierten Blueprints aus beiden Versionen. Starte die Vorschau mit `node history-demo.mjs --export editions`. Die [lokale Prüfschlüsselrichtlinie](UEBERGABE.md#aktuelle-berechtigung-eines-prüfers) kann auch frühere Belege nach einem Widerruf sperren. Die [Ausgabe 1.2.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.2.0) bleibt verfügbar.

Teste Ticketadapter und Teamkanäle für Node.js und Python. Prüfe mit Beispieldaten, ob sie wiederholte Zustellungen richtig behandeln. Lass den Testbericht auf einem getrennten Rechner signieren. Die Prüfsuiten laufen offline ohne Hub und Zugangsdaten. Die optionale [Organisationsprobe](#einen-teamkanal-in-einer-organisation-testen) verwendet einen temporären lokalen Hub und echte Git-Commits.

**Eigenen Kanal weitergeben.** Die [Anleitung zur Übergabe](UEBERGABE.md) führt vom geprüften Git-Commit bis zum signierten Team. Der Empfänger kann die fünf Adapterdateien vor dem Einsatz prüfen. [Version 1.1.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.1.0) bleibt verfügbar. Prüfprogramm, Testsuiten und Laufzeit sind unverändert. Die neue Übergabe benötigt einen genauen Commit und einen gültigen signierten Nachweis. Wähle unter Windows einen kurzen Zielpfad.

## Paket vorbereiten

Lade [orgkit-adapter-checks-1.3.0.zip](https://github.com/JanWein/OrgKit/releases/download/adapter-checks-v1.3.0/orgkit-adapter-checks-1.3.0.zip) herunter. Optional prüfst du vor dem Entpacken mit der GitHub CLI und Netzwerkzugriff, welcher Workflow das Archiv erstellt hat.

```sh
gh attestation verify orgkit-adapter-checks-1.3.0.zip --repo JanWein/OrgKit --source-ref refs/tags/adapter-checks-v1.3.0 --signer-workflow JanWein/OrgKit/.github/workflows/adapter-checks.yml
```

Entpacke das Archiv in einen neuen, privaten Ordner. Führe die folgenden Befehle in `orgkit-adapter-checks-1.3.0` aus. Lass `ORGKIT_RUNTIME` ungesetzt, damit die Prüfungen die enthaltene Laufzeit `orgkit-runtime-1.36.0` verwenden. Für ältere Nachweise bleibt [Adapter Checks 1.0.0 mit Laufzeit 1.13.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.0.0) verfügbar. Jede Kombination hat eigene Prüfsummen und Freigabewerte.

Für alle Beispiele brauchst du auch unter Windows Node.js 24, Python 3.12 mit SQLite als `python` und Git im `PATH`. Prüfe mit `git --no-lazy-fetch version`, ob Git die Option für die Commit-Prüfung kennt. Ein npm-Build entfällt.

Verwende für jedes Ergebnis einen **neuen Dateinamen** und für jede Einrichtung und jeden Testlauf ein **neues Verzeichnis**. Die Befehle legen ihre Ziele selbst an. Wähle für `--state` und `--out` Pfade außerhalb des geprüften Adapterprojekts.

## 1. Vier Beispiele offline vorbereiten

```sh
node demo.mjs NEW
```

Die Demo importiert den signierten Beispielkatalog und erstellt die Richtlinie `NEW/catalog/policy.json` sowie vier Projekte. Sie führt keinen Adapter aus. Die JSON-Ausgabe enthält für jedes Projekt den Freigabewert `approval` für den nativen Plan. Liest du die Ausgabe als `result` ein, findest du den Wert für den Python-Kanal unter `result["python-channel"].approval`.

| Projekt              | Komponente        | Prüfsuite                    |
| -------------------- | ----------------- | ---------------------------- |
| `NEW/node`           | `acme/tickets`    | [queue.json](queue.json)     |
| `NEW/python`         | `partner/tickets` | [queue.json](queue.json)     |
| `NEW/node-channel`   | `acme/channel`    | [channel.json](channel.json) |
| `NEW/python-channel` | `partner/channel` | [channel.json](channel.json) |

Öffne [queue.json](queue.json). Zwei Fälle mit insgesamt **32 Schritten** prüfen dieselben Verträge in getrennten Arbeitsverzeichnissen. Fünf Aufrufe müssen abgelehnt werden.

- `head` liefert Projekt und Commit. Für eine unbekannte Revision, ein falsches Projekt oder eine fehlende Zustellungs-ID muss `queue.open` scheitern.
- Eine Wiederholung derselben Zustellung liefert dieselbe Ticketnummer. Eine neue Zustellungs-ID kann für denselben Commit ein weiteres Ticket erzeugen. `queue.recent` liefert die neuesten Tickets zuerst.
- Der nächste Abgleich meldet `queue.created`. Eine wiederholte `operationId` muss die ursprüngliche Antwort liefern, auch wenn weitere Tickets warten. Beide Fälle enden mit zwei Aufrufen von `destroy`.

## 2. Den Plan für den Ticketadapter prüfen

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js review-adapter NEW/node --policy NEW/catalog/policy.json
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

Von den vier Befehlen in `checks.mjs` startet nur `run` den Adapter. Jeder Schritt läuft in einem eigenen Prozess. Die Schritte eines Falls teilen sich ihren Zustand. Ein erfolgreicher Lauf ergänzt die geprüfte Aussage um `predicate.completed` und schreibt sie als unsignierten Bericht in `report.json`. Bewahre den Bericht mit der Zuordnung zum kontrollierten Lauf auf. Prüfe bei einem Fehler den genannten Fall und Schritt. Eine erwartete Ablehnung erfordert eine gültige Fehlerantwort des Adapters.

Für den Python-Adapter ersetze `NEW/node` in den Befehlen durch `NEW/python`. Verwende seinen eigenen Freigabewert und neue Pfade, etwa `python-plan.json`, `PYTHON-STATE`, `python-report.json` und `python-proof.json`. Nach Änderungen an Code, Verträgen, Prüfsuite oder Umgebung prüfst du den Plan erneut.

## 4. Auf einem getrennten Rechner signieren

Verwende eine eigene vertrauenswürdige Kopie des Pakets. Stelle denselben geprüften Adapter, den Katalog und die Prüfsuite unter den gezeigten Pfaden bereit. Erzeuge den Plan dort erneut und vergleiche `approval`. Übernimm `report.json` nur aus einem nachvollziehbaren Lauf. Prüfe, wer ihn unter welchen Bedingungen ausgeführt hat. Ein passender Bericht allein belegt keine Ausführung.

Erzeuge einmalig ein Ed25519-Schlüsselpaar, falls du noch keines hast. **Der private Schlüssel `reviewer.key` darf für den Adapter niemals erreichbar sein.** Führe auf dem Signierrechner kein `run` aus.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse NEW/node queue.json --policy NEW/catalog/policy.json --approve APPROVAL --report report.json --key reviewer.key --out proof.json
```

Gib `proof.json` und `reviewer.pub` weiter. Teile dem Empfänger den Fingerabdruck `fingerprint` des öffentlichen Schlüssels über einen unabhängigen, vertrauenswürdigen Kanal mit.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint reviewer.pub
```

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

## Einen Kanal für einen bestimmten Git-Commit prüfen

Verwende [channel.json](channel.json) für einen Kanal, der `forge/queue@1.0.0` benötigt und `forge/channel@1.0.0` anbietet. Vergleiche beide Herausgeber und Prüfsummen vor der Freigabe. Die zwei Fälle umfassen 32 Schritte mit fünf erwarteten Ablehnungen. [Node.js](channel.mjs) erzeugt für jede Nachricht eine UUID. [Python](channel.py) leitet den Beleg aus der Zustellungs-ID ab. Beide müssen bei Wiederholung den ursprünglichen Beleg liefern, geänderte Eingaben ablehnen und unter `channel.recent` die neueste Nachricht zuerst anzeigen.

### Belege in der Prüfsuite

In [Version 2](README.md#v2) vergibt der Adapter eigene Belegnummern. Setze `apiVersion` auf `orgkit/adapter-checks-v2`. Nur erfolgreiche `invoke`-Schritte in v2 können Belegmarker in `expect.output` verwenden. In v1 bleiben alle Sollwerte wörtlich, auch Objekte mit `$receipt`.

- Beim ersten erfolgreichen Schreiben mit `delivery` und Schritt-ID `first` muss der ganze Sollwert `{"$receipt":"first"}` lauten. Das Prüfprogramm merkt sich die zurückgegebene Zeichenfolge. Sie darf weder leer sein noch nur aus Leerraum bestehen und umfasst höchstens 400 Unicode-Codepunkte. Das Aktionsschema muss sowohl die Schritt-ID als Musterwert als auch die tatsächliche Antwort zulassen.
- Bei einer erfolgreichen Wiederholung bleiben Anfrage und Marker gleich. Der Schritt hat eine neue ID. Verschiedene Zustellungen brauchen verschiedene Belege.
- Ein Lesezugriff am selben Anschluss kann einen früheren Beleg verwenden, etwa `"reference":{"$receipt":"first"}`. Alle weiteren Felder und die Reihenfolge müssen übereinstimmen. Schritt-IDs und Belege gelten nur im jeweiligen Fall.

### Den Test an Git binden

Ersetze `PROJECT` durch die Wurzel eines lokal verwalteten Checkouts mit eigenem `.git`-Ordner. Verwende eine vertrauenswürdige Git-Konfiguration. Als Beispiel eignen sich `NEW/python-channel` und `NEW/node-channel`. Für den ersten Commit im frisch erzeugten Beispiel prüfst du zuerst die Dateien. Verwende deine konfigurierte Git-Identität.

```sh
git -C NEW/python-channel init
git -C NEW/python-channel add -- .
git -C NEW/python-channel commit -m "Review local channel"
git -C NEW/python-channel rev-parse HEAD
```

Ersetze `FULL_OID` durch die vollständige Commit-ID mit 40 oder 64 Hexadezimalzeichen in Kleinschreibung. Das Prüfprogramm liest `component.json`, `contracts.json` und die fünf Dateien unter `adapter/` direkt aus Git. Änderungen ohne Commit bleiben unberücksichtigt. Prüfe den gewählten Commit. Stelle für `review-adapter` sicher, dass die Arbeitskopie einschließlich der Zeilenenden mit dem Commit übereinstimmt. Für einen Entwurf ohne Git lässt du `--commit FULL_OID` durchgehend weg.

**Testrechner.** Prüfe zuerst Quellcode und Plan. Ersetze vor dem letzten Befehl `CHANNEL_APPROVAL` durch `approval` aus `channel-plan.json`. Ein anderer Commit, der Wechsel zwischen nativem und Containerbetrieb oder ein anderes Container-Image ändert den Freigabewert. Im nativen Modus sind Betriebssystem und Interpreterversionen nicht gebunden.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js review-adapter PROJECT --policy NEW/catalog/policy.json
node checks.mjs plan PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --out channel-plan.json
node checks.mjs run PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --approve CHANNEL_APPROVAL --state CHANNEL-STATE --out channel-report.json
```

Die Befehle verwenden das native Profil. Für Docker ergänze bei **allen vier** Befehlen von `checks.mjs` ab der Planung `--container NAME@sha256:DIGEST`. Beachte die [Hinweise zur Testumgebung](#2-den-plan-für-den-ticketadapter-prüfen).

**Signierrechner.** Erzeuge dort denselben Plan erneut. Vergleiche Commit, Freigabewert und Bericht mit dem nachvollziehbaren Lauf. Verwende nur hier den privaten [Prüfschlüssel](#4-auf-einem-getrennten-rechner-signieren).

```sh
node checks.mjs endorse PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --approve CHANNEL_APPROVAL --report channel-report.json --key reviewer.key --out channel-proof.json
```

**Empfänger.** Prüfe mit deinem Checkout, dem vertrauenswürdigen Katalog und dem unabhängig bestätigten öffentlichen Schlüssel. Erwarte `verified: true`.

```sh
node checks.mjs verify PROJECT channel.json --policy NEW/catalog/policy.json --commit FULL_OID --evidence channel-proof.json --public-key reviewer.pub
```

Auch die Ticketprüfung akzeptiert `--commit`. Damit bindet die Signatur den Commit und die Prüfsummen der sieben Dateien. Wenn du zusätzlich mit `--adapter` eine Veröffentlichung prüfst, muss deren signiertes Feld `metadata.bundle.revision` die vollständige Commit-ID enthalten. Prüfe Urheberschaft und Herkunft des Repositorys gesondert.

## Einen Git-Commit bis zur Teamnachricht verfolgen

Der Blueprint [desk.json](desk.json) kombiniert die Ticketverwaltung und das lokale Teamprotokoll. Er erwartet eine Revision über `head` und stellt `queue` und `channel` bereit. Der übergeordnete Blueprint [project.json](project.json) bindet das Git-Repository an. Für das Ticket und die Nachricht ist jeweils eine eigene Entscheidung erforderlich.

Für den **Integrationstest** brauchst du zusätzlich Git und lokale Verbindungen zum temporären Hub. Der Test führt die mitgelieferten Beispiele nativ aus. Nutze dafür ein Testkonto ohne Zugangsdaten. Die Rollen und Freigaben sind automatisiert.

```sh
node --test checks.test.mjs
```

Der [Test](checks.test.mjs) prüft beide Ticketadapter und signiert die Berichte mit einem temporären Schlüssel. Er veröffentlicht die Node-Komponente, das Adapterpaket und den ersten Blueprint in einem lokalen Testregister. Eine Version mit geändertem Einstiegspunkt und eine zurückgezogene Version müssen scheitern. Der [Empfänger](workflow.mjs) installiert die geprüfte Fassung, erzeugt einen Git-Commit und prüft nach jeder Entscheidung die tatsächlichen Tickets und Nachrichten. Die temporären Testdaten werden anschließend entfernt. Dieser Test liest keine selbst bearbeiteten Adapterprojekte.

Für ein eigenes Projekt kannst du in `desk.json` den Knoten `tracker` durch eine kompatible Komponente ersetzen. Wähle deinen eigenen Namensraum und aktualisiere den Verweis in `project.json`. Prüfe jede Veröffentlichung erneut. Rechte und Pfade zum Checkout bleiben beim Betreiber.

## Einen Teamkanal in einer Organisation testen

Die [Organisationsprobe](channel-demo.mjs) verwendet ausschließlich den mitgelieferten Python-Kanal. Die Vorschau zeigt `executed: false` und führt keinen Adapter aus.

```sh
node channel-demo.mjs
```

Prüfe Code und Plan. Verwende ein isoliertes Testkonto ohne Geheimnisse mit Git, Python, Node.js und Zugriff auf den lokalen Hub. Der nächste Befehl **führt nativen Code aus**. Er verwendet temporäre Schlüssel und automatisierte Freigaben. Es gibt keinen Containerbetrieb. Ersetze `DEMO_APPROVAL` durch `approval` aus dieser Vorschau.

```sh
node channel-demo.mjs --approve DEMO_APPROVAL
```

Ohne getrennte Bestätigung meldet die Probe `endorsed: false`. Team, Projekt, Abteilung und Organisation übernehmen nacheinander 6, 8, 9 und 10 signierte Definitionen. Auf Organisationsebene führen zwei lokale Git-Commits mit vier automatischen Testfreigaben und zwei Neustarts zu zwei Tickets und zwei Nachrichten. Prüfe, ob der Hub ein manipuliertes Skript gesperrt (`changedHandlerDenied: true`) und das Projekt entfernt hat (`remaining: 0`). Über die CLI der Probe lassen sich keine fremden Kanäle im Hub betreiben.

**Optionaler Nachweis.** Wiederhole die [Kanalprüfung](#den-test-an-git-binden) nativ für das unveränderte Beispiel `NEW/python-channel`. Lass `--commit FULL_OID` bei allen vier Befehlen weg. Wähle neue Pfade, darunter `python-channel-proof.json` für den Nachweis. Bestätige den Fingerabdruck des Prüfschlüssels unabhängig und setze ihn für `EXPECTED_SHA256` ein. Gib alle drei Optionen bei beiden Aufrufen an.

Die Probe prüft vor der Ausführung den Nachweis und anschließend die zugehörige Veröffentlichung. Erwarte `endorsed: true`. Verwende für `DEMO_APPROVAL` den Wert `approval` auf der obersten Ebene der neuen Vorschau. Der Wert `adapterPlan.approval` gehört zu `checks.mjs`.

```sh
node channel-demo.mjs --evidence python-channel-proof.json --public-key reviewer.pub --fingerprint EXPECTED_SHA256
node channel-demo.mjs --evidence python-channel-proof.json --public-key reviewer.pub --fingerprint EXPECTED_SHA256 --approve DEMO_APPROVAL
```

## Einen eigenen Adapter beisteuern

**Teamkanal.** Erzeuge aus dem Katalog der Demo ein Python-Projekt.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter team/channel NEW/team-channel --policy NEW/catalog/policy.json --from forge/channel-log@1.0.0 --language python
```

Implementiere `NEW/team-channel/adapter/handlers.py`. Für einen lokalen Versuch kopierst du [channel.py](channel.py) in diese Datei. Ändere in `_component` den erwarteten Paketnamen von `partner/channel` auf `team/channel`. Setze bei der [Kanalprüfung](#den-test-an-git-binden) für `PROJECT` den Pfad `NEW/team-channel` ein.

**Ticketadapter.** Der Starter übernimmt die Anschlüsse `head` und `queue` der Komponente `forge/tickets@1.0.0` in die Vorlage.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js starter adapter team/tickets NEW/local --policy NEW/catalog/policy.json --from forge/tickets@1.0.0 --language node
```

Ersetze im frischen Projekt den Platzhalter in `NEW/local/adapter/handlers.mjs` durch den geprüften Inhalt von [tickets.mjs](tickets.mjs). Ändere in `component(request)` den erwarteten Paketnamen von `acme/tickets` auf `team/tickets`. Lass den Einstiegspunkt, die Routendatei, das SDK und die Lizenz unverändert. Lege zusätzliche Tests außerhalb von `adapter/` ab.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js review-adapter NEW/local --policy NEW/catalog/policy.json
node checks.mjs plan NEW/local queue.json --policy NEW/catalog/policy.json --out local-plan.json
node checks.mjs run NEW/local queue.json --policy NEW/catalog/policy.json --approve LOCAL_APPROVAL --state LOCAL-STATE --out local-report.json
```

Ersetze `LOCAL_APPROVAL` vor dem letzten Befehl durch `approval` aus `local-plan.json`. Teste anschließend in einer Arbeitskopie, was eine geänderte Sortierung bewirkt. Ändere für `queue.recent` in der SQL-Abfrage `ORDER BY number DESC` in `ORDER BY number ASC`. Bei einem neu geplanten und freigegebenen Lauf muss `tickets-newest-first` scheitern. Stelle die Reihenfolge wieder her und prüfe die endgültige Fassung mit frischen Ausgabepfaden. Signiere nur einen nachvollziehbaren, erfolgreichen Lauf.
