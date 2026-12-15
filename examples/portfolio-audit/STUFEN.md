# Portfolio Audit 1.3.0 · Teams in zwei Stufen hinzufügen

[English](STAGES.md) · [Eigenständige Ausgabe und Prüfsummen](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) · [Einzelne Bereitstellung](ANLEITUNG.md) · [Prüfschlüssel sperren](SCHLUESSEL.md) · [Lesekonten bestätigen](LESEKONTEN.md)

Beginne mit Billing und nimm im zweiten Schritt Stock hinzu. Die Entscheidungen von Billing bleiben erhalten. **Bevor der Planner die Erweiterung beantragt**, signiert eine unabhängige Person offline den Prüfstand der gestoppten Installation. Die zweite Freigabeprüfung und der zweite Prüfstand verweisen auf diese signierte Datei. Eine Prüfperson mit eigenen Lesekonten kann abgeschlossene Tickets und Nachrichten später auch nach dem Abbau der Installation prüfen, solange die Dienste die Daten aufbewahren.

Diese Anleitung gilt für genau zwei aufeinanderfolgende Revisionen derselben erzeugten `portfolio`-Installation mit insgesamt **2–12 Teams**. Starte mit mindestens einem Team und lass mindestens eines für Revision 2 übrig. Behalte Ziele, Regeln, Konten, gemeinsame Pakete und die Reihenfolge der Teams bei. Beginne mit privaten Testzielen. Freigegebene Zustellungen können echte Tickets und Raumnachrichten erzeugen.

## 1. Installation und unabhängige Vergleichswerte vorbereiten

Verwende Node.js 24, PowerShell 7 und den [OrgKit-Quellstand für Portfolio Audit 1.3.0](https://github.com/JanWein/OrgKit/tree/portfolio-audit-v1.3.0). Für die Installation eignet sich auch die OrgKit-Laufzeit 1.24.0. Verwende für die optionale Schlüsselliste das separate Prüfwerkzeug 1.3.0. Vergleiche vor dem Entpacken den SHA-256-Wert des eigenständigen ZIPs mit der veröffentlichten Prüfsumme. Das Prüfwerkzeug benötigt keine npm-Pakete. Für die Signatur brauchst du OpenSSL 3.

Lege für jede Rolle eigene geschützte Arbeitsordner außerhalb von Quellcode, Versionsverwaltung und synchronisierten Verzeichnissen an. Im Beispiel liegen `orgkit-source`, `orgkit-portfolio-audit-1.3.0` und `private` nebeneinander. Verwende neue Dateinamen und UTF-8-JSON mit eindeutigen Schlüsseln. Führe die Befehle einzeln aus und brich bei Fehlern oder Abweichungen ab. Bewahre die erzeugten Dateien samt Zeilenenden unverändert auf.

- **Installation.** Erstelle `private/connections.json` für **alle** Teams nach der [Anleitung für den Betrieb](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/projektziele.md#dateien-für-den-betrieb-vorbereiten). Jedes Team braucht drei getrennte, geschützte Dateien für CI-Lesezugriff, Ticketanlage und Matrix-Versand. Schütze den Herausgeberschlüssel `live/catalog/forge.key`.
- **Planung und Betrieb.** Der Planner reicht beide Vorschläge einzeln ein. Eine andere Person prüft und genehmigt sie als Operator, entscheidet über jede Zustellung und stoppt die Installation zur Prüfung. Verwendet getrennte Hub-Sitzungen. Der lokale Start erfolgt unter einem gemeinsamen Betriebssystemkonto. Schränkt auch den Zugriff auf Rechner und Dateien ein.
- **Signatur und Nachprüfung.** Eine unabhängige Person verwahrt den Signaturschlüssel offline. Für die Nachprüfung gelten eigene Lesekonten und unabhängig bestätigte URLs. Zugangsdaten des Betriebs, ursprüngliche Vorschläge und Installation bleiben vor Ort. Behandle Prüfdateien und Prüfstände vertraulich.

Baue Studio im Quellverzeichnis und erstelle einmalig `private/live`. Die allgemeine Form lautet `node examples/projects/staged-portfolio.mjs NEW_DIRECTORY CONFIG ID... [--port NUMBER]`. Gib jede anfängliche Team-ID nur einmal an. Halte ab dem Hub-Port drei aufeinanderfolgende Ports frei.

```powershell
npm ci --ignore-scripts
npm run build
node examples/projects/staged-portfolio.mjs ../private/live ../private/connections.json billing --port 4344
```

Das Skript hinterlegt zehn gemeinsame Pakete und zwei signierte Versionen von `forge/live-portfolio`. `company.json` bindet die erste Gruppe über `0.9.0` ein. `next-company.json` enthält alle Teams über `1.0.0`. Beide verwenden dieselben Verbindungen des Betriebs. Beim Einrichten kontaktiert das Skript keine Zielsysteme und meldet `deployed: false`.

Bestätige vor dem ersten Vorschlag über einen von der Installation unabhängigen, vertrauenswürdigen Kanal den Ed25519-Fingerabdruck des Herausgebers, beide Prüfsummen der signierten Manifeste und die anfänglichen IDs. Vergleiche sie mit `live/staged-targets.json`. Übernimm erst dann die drei Felder in `private/approved-targets.json`. Ergänze die unabhängig freigegebene vollständige Liste `teams` in der Reihenfolge der Konfiguration. Prüfe mit den Betreibern der Dienste die numerischen Repository-IDs, Ticketkonten, CI-Kontexte und CI-Konten sowie Raum-IDs und Absender. Behalte die exakte Schreibweise der URLs einschließlich abschließendem Schrägstrich bei. Ersetze sämtliche Beispielwerte.

```json
{
  "initial": ["billing"],
  "publisher": "PUBLISHER_SHA256",
  "versions": { "0.9.0": "SUBSET_MANIFEST_SHA256", "1.0.0": "FULL_MANIFEST_SHA256" },
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "repositoryId": 73,
        "author": "billing-issues"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21billing%3Aexample.org/",
        "sender": "@billing-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    },
    {
      "id": "stock",
      "project": "Stock",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/stock/",
        "repositoryId": 84,
        "author": "stock-issues"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21stock%3Aexample.org/",
        "sender": "@stock-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    }
  ]
}
```

Verwende dieselbe freigegebene Datei für beide Vorschläge. Gleiche `policy.json`, `worker/policy.json`, `hub.json` sowie die Regeln unter `worker/check` und `worker/issues` mit der [Konfiguration der Installation](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/projektziele.md#installation-prüfen-und-bereitstellen) ab. Lass die Installation am ursprünglichen Speicherort.

## 2. Signatur und Lesekonten vorbereiten

Sichere je Revision drei unabhängige Werte im geschützten Änderungsprotokoll. Ersetze die Platzhalter in den Befehlen durch jeweils **64 kleingeschriebene Hexadezimalzeichen**. Beschaffe die Vergleichswerte unabhängig von den zu prüfenden Dateien.

| Platzhalter              | Herkunft                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------- |
| `R1_SHA256`, `R2_SHA256` | `sha256` aus `plan-stage` vor der Freigabe                                                |
| `C1_SHA256`, `C2_SHA256` | `sha256` aus `capture-stage` nach dem Stoppen                                             |
| `K1_SHA256`, `K2_SHA256` | SHA-256 des öffentlichen Signaturschlüssels im DER-Format für SubjectPublicKeyInfo (SPKI) |

**Offline signieren.** Verwende einen eigenen vertrauenswürdigen Ed25519-Schlüssel, der sich vom Herausgeberschlüssel unterscheidet. Für die zweite Stufe ist ein anderer Signaturschlüssel zulässig. Für je einen neuen Schlüssel führe die Befehle in einem geschützten Offline-Verzeichnis mit `$Stufe = 1` und später `$Stufe = 2` aus. Wähle die Passphrase an der Eingabeaufforderung. OpenSSL kann Dateien überschreiben. Wähle unbenutzte Namen.

```powershell
$Stufe = 1
openssl genpkey -algorithm ED25519 -aes-256-cbc -out "witness-$Stufe.key"
openssl pkey -in "witness-$Stufe.key" -pubout -out "checkpoint-$Stufe.pub"
openssl pkey -pubin -in "checkpoint-$Stufe.pub" -pubout -outform DER -out "checkpoint-$Stufe.der"
(Get-FileHash -LiteralPath "checkpoint-$Stufe.der" -Algorithm SHA256).Hash.ToLowerInvariant()
```

Hinterlege den ausgegebenen Fingerabdruck über den getrennten vertrauenswürdigen Kanal. Bewahre den [öffentlichen SPKI-Schlüssel im PEM-Format](https://docs.openssl.org/3.5/man1/openssl-pkey/) unverändert als `checkpoint-1.pub` oder `checkpoint-2.pub` auf. Eine Prüfsumme über den PEM-Text ergibt einen falschen Fingerabdruck. Der private Schlüssel bleibt offline.

**Lesekonten.** Bereite die [versionierte Datei](LESEKONTEN.md) mit eigenen Lesekonten für **alle Teams ab der ersten Stufe** vor, einschließlich Stock. Bestätige die URLs und Kontoangaben unabhängig. Bewahre `readers.json` und die getrennten Token-Dateien geschützt auf. Sichere den freigegebenen SHA-256-Wert der exakten `readers.json` separat als `ACCESS_SHA256`. Der folgende Aufruf prüft die Konten aller Teams ohne Abruf von Tickets und Nachrichten.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers approved-targets.json readers.json ACCESS_SHA256
```

Ältere Installationen können weiterhin `verify-stage` mit einer [Zugangsdatei ohne Versionsfeld](ANLEITUNG.md#3-mit-getrennten-lesekonten-bei-den-diensten-nachprüfen) und ohne `ACCESS_SHA256` verwenden. Dann entfällt die Kontoprüfung. Das folgende Beispiel nutzt `verify-stage-as` und die versionierte Datei.

## 3. Erste Revision freigeben und Prüfstand sichern

Starte die Dienste in einem eigenen Terminal aus dem Quellverzeichnis.

```powershell
node bin/orgkit.js team ../private/live
```

1. Öffnet die angezeigte Hub-Adresse in getrennten Sitzungen und wählt **portfolio**. Der Planner prüft die anfängliche `company.json` und wählt **Propose → Submit proposal**.
2. Öffne als Operator unter **Operations → Proposals** den Vorschlag und klappe **Configuration and release pins** auf. Sichere das vollständige Objekt als `private/proposal-1.json`. Halte die Kennung `review` geheim. Prüfe den Planner, die Ausgangsrevision 0, Paketversionen und Prüfsummen, vier `create`-Vorgänge je aktivem Team und beide Freigaberegeln.
3. Führe in einem zweiten Terminal im Ordner `private` **vor** der Auswahl von **Approve deployment** den folgenden Befehl aus. Sichere den ausgegebenen Wert als `R1_SHA256` getrennt von der Datei. Prüfe `revision: 1` und die anfängliche Teamzahl. Vorschläge verfallen nach fünf Minuten. Bei Ablauf oder Änderung wiederhole die Prüfung mit neuen Dateien.

```powershell
node ../orgkit-portfolio-audit-1.3.0/audit.mjs plan-stage proposal-1.json approved-targets.json review-1.json
```

Genehmige nur den geprüften Vorschlag. Folge den [getrennten Freigaben für Ticket und Nachricht](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/docs/projektziele.md#ticket-und-nachricht-einzeln-freigeben). Prüfe unter **Deliveries** Repository, Commit und CI-Ergebnis vor der Ticketfreigabe. **Process due deliveries** kann auch Aufträge anderer Teams ausführen. Bestätige das Ticket in Gitea und wähle **Revisions → Reconcile now**, damit der Nachrichtenauftrag vorliegt, auch wenn er warten soll. Prüfe Raum und Nachricht vor der gesonderten Freigabe. Behalte berechtigte Ablehnungen bei.

Stoppe Hub, Worker und Registry mit **Strg+C**. Lass die Ressourcen bestehen. Die Erfassung prüft die ruhenden Datenspeicher, die freigegebene Revision, die Protokollkette, den signierten Katalog, Adapter, Regeln, Ereignisse und Belege des Workers. Führe in `private` den folgenden Befehl aus.

```powershell
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture-stage live review-1.json R1_SHA256 checkpoint-1.json
```

Sichere `C1_SHA256` und vergleiche die Zahlen mit den Betriebsaufzeichnungen. Lass die Installation bis zur Signatur gestoppt. **Vom ersten Prüfstand bis zur zweiten Bereitstellung bleiben alle Zustellentscheidungen unverändert.** Verzichte in dieser Zeit auf Versand, Wiederholungen und Abgleich. Beantrage die zweite Bereitstellung erst nach Abschluss des ersten Prüfstands.

## 4. Beide Prüfstände signieren und nachprüfen

Führe diesen Schritt zuerst mit `$Stufe = 1` und nach der zweiten Erfassung mit `$Stufe = 2` aus. Übergib Prüfdatei und Prüfstand vertraulich an die signierende Person. Sie vergleicht beide Prüfsummen mit dem unabhängigen Protokoll und kontrolliert die eingebettete Prüfung, Entscheidungen und Protokollkette. Für Revision 2 bestätigt sie zusätzlich den ersten Prüfstand. Bei jeder Abweichung vor der Signatur stoppen.

```powershell
(Get-FileHash -LiteralPath "review-$Stufe.json" -Algorithm SHA256).Hash.ToLowerInvariant()
(Get-FileHash -LiteralPath "checkpoint-$Stufe.json" -Algorithm SHA256).Hash.ToLowerInvariant()
```

[Signiere die gesamte Datei des Prüfstands](https://docs.openssl.org/3.5/man1/openssl-pkeyutl/#ed25519-and-ed448-algorithms) einschließlich des letzten Zeilenumbruchs. Die getrennte Signatur besteht aus 64 unveränderten Bytes. Lass das JSON unverändert, übergib es direkt und behalte die Signatur im Binärformat.

```powershell
openssl pkeyutl -sign -rawin -inkey "witness-$Stufe.key" -in "checkpoint-$Stufe.json" -out "checkpoint-$Stufe.sig"
openssl pkeyutl -verify -rawin -pubin -inkey "checkpoint-$Stufe.pub" -in "checkpoint-$Stufe.json" -sigfile "checkpoint-$Stufe.sig"
```

Übergib dem berechtigten Operator und der Prüfperson den exakten Prüfstand, den öffentlichen Schlüssel und die Signatur. Bewahre den ersten Satz für alle weiteren Befehle auf. Die Prüfperson arbeitet in einem eigenen geschützten Ordner neben ihrer Kopie des Prüfwerkzeugs. Planung und Erfassung funktionieren offline. Die Nachprüfung ruft für abgeschlossene Zustellungen die Dienste auf.

```powershell
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig readers.json ACCESS_SHA256 R1_SHA256
```

## 5. Übrige Teams aufnehmen und die Verbindung prüfen

Starte dieselbe Installation erneut. Öffne als Planner **Code**, ersetze den gesamten Entwurf durch den Inhalt von `live/next-company.json` und wähle **Update canvas**, dann **Propose → Submit proposal**. Lass `live/company.json` vorerst unverändert. Der Hub verwendet die aktive Revision. Der entsprechende API-Aufruf für den Planner ist `POST /v1/projects/portfolio/plan` mit dem eingelesenen neuen Blueprint als `root` und `propose` auf `true`.

Sichere als Operator `proposal-2.json` wie zuvor. Erwarte Ausgangsrevision 1, `check` für bestehende und `create` für neue Ressourcen. Vergleiche die ursprünglichen Ziele und Bindungen. Alle drei folgenden Prüfkommandos benötigen die fünf Argumente für den signierten ersten Prüfstand in der gezeigten Reihenfolge. Führe die Prüfung in `private` aus.

```powershell
node ../orgkit-portfolio-audit-1.3.0/audit.mjs plan-stage proposal-2.json approved-targets.json review-2.json checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Prüfe Revision 2 und die vollständige Teamzahl. Sichere `R2_SHA256` **vor der Freigabe**. Genehmige den geprüften Vorschlag. Bestätige Revision 2 und den Erhalt der bisherigen Entscheidungen, bevor du weitere Aufträge bearbeitest. Prüfe jeden wartenden Auftrag einzeln. Stoppe anschließend wieder alle drei Dienste.

Vergleiche erst nach erfolgreicher Bereitstellung `next-company.json` mit dem geprüften zweiten Entwurf. Sichere die erste Startdatei und kopiere die freigegebene Datei für die Prüfung der gestoppten Installation bytegenau nach `company.json`. Führe die Befehle in `private` einzeln aus und stoppe bei einem Fehler.

```powershell
Copy-Item -LiteralPath ./live/company.json -Destination ./company-initial.json
Copy-Item -LiteralPath ./live/next-company.json -Destination ./live/company.json
if ((Get-FileHash -LiteralPath ./live/company.json).Hash -ne (Get-FileHash -LiteralPath ./live/next-company.json).Hash) {
  throw 'Startdatei stimmt nicht mit dem zweiten Entwurf überein.'
}
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture-stage live review-2.json R2_SHA256 checkpoint-2.json checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Sichere `C2_SHA256`. Wiederhole die Offline-Signatur mit `$Stufe = 2`. Die Prüfperson gibt zuerst den zweiten Prüfstand an und am Ende den unveränderten ersten.

```powershell
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-2.json C2_SHA256 checkpoint-2.pub K2_SHA256 checkpoint-2.sig readers.json ACCESS_SHA256 R2_SHA256 checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

## Ergebnisse einordnen

Mit `node qualification/staged-audit.mjs` im vorbereiteten Quellverzeichnis kannst du den [lokalen Test](https://github.com/JanWein/OrgKit/blob/portfolio-audit-v1.3.0/qualification/staged-audit.mjs) wiederholen. Er verwendet echte Instanzen von Hub, Registry und Worker mit simulierten Gitea- und Matrix-Endpunkten und lokalen Testidentitäten. Billing lehnt den ersten Ticketauftrag ab. Für einen späteren erfolgreichen Commit wird ein Ticket erstellt. Der Nachrichtenauftrag wartet. Nach der Erweiterung wird genau diese Nachricht zugestellt. Stock erhält nach erfolgreicher CI-Prüfung ein Ticket und eine Nachricht.

| revision | teams | pairs | waiting | rejected |
| -------- | ----- | ----- | ------- | -------- |
| 1        | 1     | 0     | 1       | 1        |
| 2        | 2     | 2     | 0       | 1        |

- `teams` zählt aktive Teams, `pairs` vollständige Paare aus Ticket und Nachricht. `waiting` und `rejected` zählen einzelne Aufträge. Die Zahlen umfassen auch die erste Stufe. Zulässig sind unberührte wartende Aufträge und Ablehnungen vor Freigabe und Versand. Prüfe ungeklärte, fehlgeschlagene, laufende sowie freigegebene, noch nicht zugestellte Aufträge gesondert. Wiederhole keine Zustellung allein für ein positives Prüfergebnis.
- Bei jedem abgeschlossenen Ticket prüft das Werkzeug Repository und Ticket in Gitea, auch bei wartender oder abgelehnter Nachricht. Es ruft nur abgeschlossene Nachrichten in Matrix ab. Ein wartender oder abgelehnter Ticketauftrag erzeugt keine Anfrage. Ohne abgeschlossene Tickets gibt es keine Netzwerkanfragen. Die Angaben für alle Lesekonten müssen trotzdem gültig sein. `verify-stage-as` ergänzt unter `readers` die Anzahl der geprüften Gitea- und Matrix-Konten. Für die obigen Entscheidungen erwarte in Revision 1 ein Gitea-Konto und kein Matrix-Konto, in Revision 2 je zwei Konten.
- Die Grenzen gelten über alle Teams hinweg. Zulässig sind 1.000 Datensätze einschließlich wartender und abgelehnter Ticketaufträge, 2.000 Aufträge, 20.000 Ereignisse, 100.000 Prüfprotokolleinträge und 1 MiB je JSON-Datei. SQLite benötigt den ursprünglichen Journalmodus `delete`. Für GET-Anfragen gelten fünf Sekunden Zeitlimit und 1 MiB Antwortgröße. Weiterleitungen, fehlende Einträge, Schwärzungen oder erkennbare Matrix-Ersetzungen verhindern die Bestätigung.
- Die Erfassung erfordert einen lückenlosen Verlauf ohne fehlgeschlagene Bereitstellung, pausierte Wiederherstellung, Abbau oder dritte Revision. Die zweite Erfassung kontrolliert den ersten Teil der Protokollkette und die ursprünglichen Routen, Ressourcen, Aufträge und Belege erneut. Nur wartende Aufträge dürfen ihren Status ändern.
- Die Signatur bindet die vorliegenden Bytes an einen vertrauenswürdigen Schlüssel. Sie belegt weder die Identität der Person am Schlüssel noch die Richtigkeit der Daten vor der Signatur, durchgängigen Betrieb, unabhängige CI-Ergebnisse, die Abwesenheit doppelter Zustellungen oder das Lesen der Nachricht. Sichere Abweichungen und kläre sie mit dem Betrieb.
