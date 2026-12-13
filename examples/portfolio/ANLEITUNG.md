# OrgKit Portfolio 1.0.0

[English](README.md) · [Offline-Editor](index.html) · [Download](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0)

Verfolge einen Git-Commit vom Prüfbericht bis zum Ticket und zur Teamnachricht. Jedes Projekt hat ein eigenes Git-Arbeitsverzeichnis, einen Bericht, eine Ticketliste und ein Teamprotokoll. Ticket und Nachricht brauchen jeweils eine Freigabe. Beide bleiben im lokalen SQLite-Speicher. Externe Ticketdienste oder Chats werden nicht angesprochen.

## Demo starten

Optional kannst du vor dem Entpacken die Herkunft der ZIP-Datei prüfen. Führe diesen Befehl im Download-Ordner mit der [GitHub CLI](https://cli.github.com/manual/gh_attestation_verify) und Internetzugang aus.

```sh
gh attestation verify orgkit-portfolio-1.0.0.zip --repo JanWein/OrgKit --source-ref refs/tags/portfolio-v1.0.0 --signer-workflow JanWein/OrgKit/.github/workflows/portfolio.yml
```

Entpacke `orgkit-portfolio-1.0.0.zip` in einen privaten Ordner. Das Paket enthält die geprüfte, unveränderte OrgKit-Laufzeit 1.12.0. Öffne [index.html](index.html) im Browser, um das Portfolio offline auf Deutsch oder Englisch zu bearbeiten. Für Studio brauchst du Node.js 24, Git und Zugriff auf die lokale Loopback-Adresse. Führe alle Befehle im Ordner mit `portfolio.mjs` aus.

Wenn du mit dem Quellcode arbeitest, kannst du `ORGKIT_RUNTIME` auf den absoluten Pfad zum entpackten [Laufzeitpaket 1.12.0](https://github.com/JanWein/OrgKit/releases/tag/v1.12.0) setzen, in dem `bin/orgkit.js` liegt. Nimm Betriebsdaten und private Dateien von der Versionsverwaltung aus. `node portfolio.mjs --help` zeigt alle Befehle auf Englisch.

```sh
node portfolio.mjs demo Demo
node portfolio.mjs start Demo
```

Die Demo legt die drei lokalen Testprojekte Web, Mobile und Support an und stellt sie bereit. Du solltest **zwölf Komponenten und drei offene Ticketanfragen** sehen. Für eigene Projektnamen speichere den Download aus dem Editor als `Portfolio.json` und ersetze den ersten Befehl durch `node portfolio.mjs demo Demo Portfolio.json`. Die Einrichtung übernimmt nur IDs und Projektkennungen. Die zwei Freigaberegeln pro Projekt bleiben erhalten. Verwende für jede Einrichtung einen neuen Ordner.

## Einen Commit in Studio verfolgen

1. Öffne die Adresse hinter `OrgKit Studio` und die Datei hinter `Private login file`. Kopiere die Zeile unter **Operator** in **Access token** und wähle **Continue → betrieb**. Halte die Datei privat. Sie enthält beide Rollen für diese lokale Übung.
2. Öffne im Projektmenü **Operations → Actions**. Rufe für `produkte/web` die Aktionen `head.current` und `result.current` mit `{}` auf. Vergleiche Projektkennung und Commit und prüfe, ob der Status `success` lautet.
3. Prüfe unter **Deliveries** den Auftrag `produkte/web/review`. Wähle **approve → Back to deliveries → Process due deliveries**. Das verarbeitet alle fälligen Freigaben, auch außerhalb der aktuellen Ansicht. Unter **Actions → queue.recent** sollte ein Ticket stehen. `channel.recent` sollte noch leer sein.
4. Wähle **Revisions → Reconcile now**. Prüfe unter **Deliveries** bei `produkte/web/notify` die Ticketnummer und den Commit. Gib die Nachricht gesondert frei und lasse sie verarbeiten. Kontrolliere das Ergebnis mit `channel.recent`. Unerwünschte Anfragen lehnst du mit **reject** ab.
5. Drücke im Terminal **Strg+C**. Starte die Sitzung erneut mit `node portfolio.mjs start Demo`. Ticket, Nachricht und offene Anfragen bleiben erhalten. Verwende die neue Zugangsdatei.

## Eigene Git-Projekte verbinden

Verwende ein bis zwölf vertrauenswürdige lokale Git-Arbeitsverzeichnisse. Die nativen Adapter laufen mit deinen Benutzerrechten. Sie lesen HEAD und vorhandene Prüfberichte. Für die Tests ist dein eigener Prüfprozess zuständig. Schütze die Berichte vor Schreibzugriffen durch die geprüften Projekte.

Speichere `Portfolio.json` aus dem Editor. Erstelle die private Datei `Connections.json` im Editor oder erzeuge eine Vorlage mit leeren Pfaden.

```sh
node portfolio.mjs template Portfolio.json Connections.json
```

Trage für jedes Projekt ein eigenes Arbeitsverzeichnis und eine eigene Berichtsdatei mit absoluten Pfaden ein. IDs und Projektkennungen müssen eindeutig sein und dürfen höchstens 48 Zeichen enthalten. Die ID beginnt mit einem kleinen lateinischen Buchstaben. Erlaubt sind Kleinbuchstaben, Ziffern und Bindestriche. Die IDs `constructor` und `prototype` sind reserviert. Die Projektkennung darf auch Großbuchstaben, Punkte und Unterstriche enthalten und mit einer Ziffer beginnen.

```json
{
  "teams": [
    {
      "id": "web",
      "project": "Web-2",
      "repository": "C:/Git/Web",
      "report": "C:/Reports/web.json"
    }
  ]
}
```

Der Bericht muss bei der Einrichtung bereits vorliegen. Verwende genau diese fünf Felder in UTF-8 und höchstens 4096 Byte. Ersetze den Beispielwert für `commit` durch die vollständige geprüfte Revision aus `git rev-parse HEAD`. Erlaubte Zustände sind `pending`, `failure` und `success`. Das Feld `creator` allein belegt die Identität des Schreibers nicht.

```json
{
  "project": "Web-2",
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "creator": "local-ci",
  "context": "project/verify",
  "state": "pending"
}
```

Wähle für `Live` einen neuen Ordner außerhalb aller verbundenen Arbeitsverzeichnisse. Prüfe in der Vorschau die privaten Pfade und den Zielordner. Ersetze danach `INIT_DIGEST` durch den ausgegebenen Wert von `review`. Die Prüfsumme erfasst Konfiguration, Identität der Arbeitsverzeichnisse und Zielordner. Commits und Berichte können sich unabhängig davon ändern.

```sh
node portfolio.mjs init Live Connections.json
node portfolio.mjs init Live Connections.json --review INIT_DIGEST
node portfolio.mjs start Live
```

**Die Bereitstellung steht jetzt noch aus.** Öffne Studio in zwei Tabs. Wähle als **Planner** den Weg **betrieb → Propose → Submit proposal**. Öffne als **Operator** den Vorschlag unter **betrieb → Operations → Proposals**. Vergleiche ihn mit `Live/Connections.json` und `Live/installation/betrieb-policy.json`, bevor du **Approve deployment** wählst.

Wähle nach neuen Commits oder Berichten **Revisions → Reconcile now**. Der erste passende Erfolg je Projekt und Commit fordert ein Ticket an. Spätere Änderungen ziehen offene Anfragen nicht zurück. Lehne überholte Anfragen vor der Verarbeitung ab.

Bei Vorschau, Bestätigung und Start prüft das Programm Gerätekennung und Inode des Arbeitsverzeichnisses und seines `.git`-Eintrags. Ist `.git` eine Verweisdatei für einen Worktree, prüft es zusätzlich deren Prüfsumme. Die Prüfungen bestätigen keine veränderlichen Inhalte. Während der Sitzung gibt es keine laufende Überwachung. Berichte kannst du am selben Pfad ersetzen.

Beende Studio, bevor du den gesamten Datenordner sicherst. Behalte den Installationspfad und die ursprünglichen Arbeitsverzeichnisse bei. Ein ausgetauschter Ordner oder eine Wiederherstellung auf einem anderen Datenträger kann den Neustart am selben Pfad verhindern. Prüfe eine neue Einrichtung, falls das Original fehlt.

## Installierten Blueprint weitergeben

Beende Studio und wähle einen neuen Ausgabeordner außerhalb der Installation und der Arbeitsverzeichnisse. Die Vorschau sollte zwölf Pakete und keine Adapter zeigen. Prüfe Projektkennungen und Fingerabdrücke der Schlüssel. Ersetze `SHARE_DIGEST` durch den Wert von `review` aus dieser Vorschau.

```sh
node portfolio.mjs share Live Outbox
node portfolio.mjs share Live Outbox --review SHARE_DIGEST
```

Die [Übergabe](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/transfer.md) enthält `werkstatt/betrieb@1.0.0` und die signierten Abhängigkeiten. In `Outbox` liegen nur `blueprint.json`, `keys.json`, `trust.json`, `SHA256.txt`, `forge.pub` und `werkstatt.pub`. Adapter, Berechtigungen, private Pfade und Betriebsdaten bleiben vor Ort.

`demo` und `init` erzeugen pro Installation einen neuen Signaturschlüssel für `werkstatt`. Übermittle dem Empfänger die Exportwerte `sha256` und `fingerprints.werkstatt` über einen vertrauenswürdigen Kanal, der von `Outbox` unabhängig ist.

## Portfolio auf dem Zielrechner übernehmen

1. Nutze eine eigene vertrauenswürdige Kopie des Pakets. Lege den empfangenen Ordner als `Outbox` neben `portfolio.mjs` ab. Lass dir **beide** erwarteten Werte getrennt von der Übergabe bestätigen. Ersetze `HASH` durch die vollständige SHA-256-Prüfsumme von `blueprint.json` und `FINGERPRINT` durch den Fingerabdruck des öffentlichen Schlüssels von `werkstatt`. Die Dateien in `Outbox` allein belegen die Herkunft nicht.
2. Erstelle auf dem Zielrechner eine neue private [Connections.json](#eigene-git-projekte-verbinden). Übernimm für jede Gruppe `id` und `project` exakt, einschließlich Groß- und Kleinschreibung. Trage die absoluten Pfade deiner eigenen vorhandenen Git-Arbeitsverzeichnisse und Prüfberichte ein. Wähle für `Received` einen neuen Ordner außerhalb der Arbeitsverzeichnisse und der Übergabe.
3. Gib im ersten Befehl beide Werte mit jeweils 64 Hexadezimalzeichen in Kleinschreibung an. Die Vorschau prüft die Archivprüfsumme, Herausgeberschlüssel, signierten Pakete und Projektzuordnungen. Sie sollte `providerGrantsReceived: 0` anzeigen. Brich bei Abweichungen ab. Prüfe die lokalen Pfade und den Zielordner, bevor du im zweiten Befehl für `DIGEST` den ausgegebenen Wert von `review` einsetzt.

```sh
node portfolio.mjs adopt Received Connections.json --from Outbox --sha256 HASH --publisher FINGERPRINT
node portfolio.mjs adopt Received Connections.json --from Outbox --sha256 HASH --publisher FINGERPRINT --review DIGEST
node portfolio.mjs start Received
```

Die ursprünglichen Paketsignaturen bleiben erhalten. Auf dem Zielrechner werden Kopien zweier geprüfter Adapter aus dem eigenen Paket als `local/projects@1.0.0` und `local/check@1.0.0` signiert. Der lokale Blueprint `recipient/company` bindet `werkstatt/betrieb@1.0.0` unter dem Knoten `source` ein.

Die Bereitstellung erfordert weiterhin zwei Rollen. Nutze die neue private Zugangsdatei. Wähle als **Planner** den Weg **betrieb → Propose → Submit proposal**. Prüfe als **Operator** die lokalen [Verbindungen](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/connections.md) und den Vorschlag unter **Operations → Proposals**, bevor du **Approve deployment** wählst. Folge den [Schritten für Ticket und Nachricht](#einen-commit-in-studio-verfolgen) für Web mit `source/produkte/web`, `source/produkte/web/review` und `source/produkte/web/notify`.

Um das ursprünglich signierte Portfolio unverändert weiterzugeben, rufe `node portfolio.mjs share Received NextOutbox` auf. Vergleiche die Prüfsumme mit `HASH` und wiederhole den Befehl mit `--review` und dem Wert von `review` aus der neuen Vorschau. Der lokale Blueprint, die Adapter und die Zugangsdaten bleiben auf dem Zielrechner.

### Lokale Sperrlisten

Wenn du eine [Sperrliste](https://github.com/JanWein/OrgKit/blob/v1.12.0/docs/revocation.md) verwendest, setze `ORGKIT_REVOCATIONS` für jeden Befehl auf den absoluten Dateipfad. Die Sperre eines benötigten Pakets verhindert den Import und Export auch nach der Vorschau. Sperren anderer Pakete bleiben lokal. Der Empfänger führt eine eigene Liste. Sperren werden zwischen den Installationen nicht automatisch zugestellt.

## Veröffentlichtes Beispiel ausprobieren

Das optionale Paket `orgkit-portfolio-example-1.0.0.zip` enthält einen signierten Entwurf für `billing` (`Billing_v2.4-x`) und `stock` (`2_Stock.eu`). Prüfe die Herkunft wie oben mit diesem Dateinamen. Entpacke das Beispiel und suche den Ordner `Outbox`. Nutze seinen absoluten Pfad sowie die Prüfsumme und den Fingerabdruck aus den [Versionshinweisen](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0). Der Test erstellt temporäre Git-Projekte, führt den Betrieb beim Empfänger aus und exportiert das signierte Portfolio erneut. Die Originaldateien bleiben unverändert.

```sh
node configured.mjs receive "ABSOLUTER_PFAD_ZU_OUTBOX" HASH FINGERPRINT
```

Das Beispiel und die veröffentlichten Prüfwerte stehen unter gemeinsamer Verwaltung. Lass dir für den Echtbetrieb beide Werte über einen getrennten, vertrauenswürdigen Kanal bestätigen.

## Prüfungen wiederholen

```sh
node --test check/test.mjs
node restart.mjs
node configured.mjs
```

- Die Adaptertests prüfen fehlerhafte Berichte, doppelte Felder und wiederholte Aufrufe.
- Beim Neustart bleiben ein Web-Ticket, eine Ablehnung für Mobile und eine offene Anfrage für Support erhalten. Ein neuer Empfänger prüft zwölf Komponenten und sechs Freigaberegeln ohne Ausführungsrechte.
- Der Konfigurationstest entfernt vor der Übernahme die temporäre Installation des Absenders. Er prüft die Ablehnung bei falscher Prüfsumme, falschem Herausgeber, falscher Projektkennung, ungültiger Bestätigung und verändertem Archiv. Der Empfänger verwendet eigene Arbeitsverzeichnisse und prüft, ob der nächste Export dieselbe Prüfsumme und dieselben Schlüsselfingerabdrücke hat.

Die Übungen simulieren beide Rollen unter einem Benutzerkonto. Der Nachweis mit unabhängigen Betreibern oder externen Zustellungen steht aus.
