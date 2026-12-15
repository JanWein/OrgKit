# Ein signiertes Portfolio für zwei Bereitstellungen übergeben

[English](portfolio-handoff.md) · OrgKit 1.36.0

Der Herausgeber signiert einen Entwurf für Billing und eine zweite Version, die zusätzlich Stock enthält. Der empfangende Betrieb bestimmt die Repositorys, CI-Regeln und Matrix-Räume. Der Herausgeber braucht nur die Team-IDs und Projektcodes. **Der private Signaturschlüssel bleibt beim Herausgeber.**

Verwende auf beiden Seiten Node.js 24. Führe die Befehle im Verzeichnis `orgkit-runtime-1.36.0` des [geprüften Laufzeitpakets](../START.md#verify-and-open) oder im passenden Quellverzeichnis mit installierten Abhängigkeiten aus (`npm ci --ignore-scripts`, für Studio anschließend `npm run build`). Nach der Installation der Software funktionieren Herausgabe und Übernahme offline. Beide Befehle lassen die Dienste gestoppt und starten keine Bereitstellung. Verwende neue lokale Verzeichnisse außerhalb von Laufzeitpaket, Versionsverwaltung und synchronisierten Ordnern.

## 1. Herausgeber · Beide Versionen festlegen

Lege `../issuer/projects.json` in einem geschützten Arbeitsordner an. Gib 2–12 Teams in UTF-8-JSON mit höchstens 1 MiB an. Auf oberster Ebene ist nur `teams` zulässig. Jeder Eintrag enthält genau `id` und `project`. Verwende in allen Objekten eindeutige Schlüssel. Verbindungsdaten und Geheimnisse bleiben aus dieser Datei heraus.

```json
{
  "teams": [
    { "id": "billing", "project": "Billing" },
    { "id": "stock", "project": "Stock" }
  ]
}
```

Wähle eindeutige IDs nach `^[a-z][a-z0-9-]{0,47}$` mit Ausnahme von `constructor` und `prototype`. Auch die Projektcodes müssen eindeutig sein und dem Muster `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$` entsprechen. Empfänger sehen beide Felder.

Die allgemeine Form lautet `node examples/projects/publish-stages.mjs NEW_DIRECTORY PROJECTS.json ID...`. Gib die IDs der ersten Gruppe als einzelne Argumente an. Wähle mindestens eine ID, jede nur einmal, und lass mindestens ein Team für die Erweiterung übrig.

```powershell
node examples/projects/publish-stages.mjs ../issuer/release ../issuer/projects.json billing
```

Prüfe die JSON-Ausgabe. Erwarte `projects: 2`, `initial: ["billing"]` und `deployed: false`. Sichere `publisher`, `versions`, `sha256` und `initialSha256` für den nächsten Schritt. Die Ausgabe enthält keine Zugangsdaten oder privaten Pfade.

Derselbe Herausgeber `forge` signiert zwei unveränderliche Haupt-Blueprints, `forge/live-portfolio@0.9.0` für Billing und `forge/live-portfolio@1.0.0` für Billing und Stock. Jede Übertragungsdatei enthält den jeweiligen Haupt-Blueprint und dieselben zehn gemeinsamen Paketversionen. Schütze den gesamten Herausgeberordner und halte `../issuer/release/catalog/forge.key` geheim. Eine neue Herausgabe erzeugt einen neuen Schlüssel, dessen Vertrauenswürdigkeit erneut zu prüfen ist.

## 2. Herausgeber und Betrieb · Dateien übergeben und Werte bestätigen

Gib aus `../issuer/release/Outbox` **nur die folgenden fünf Dateien** an den berechtigten Empfänger weiter. Erhalte den exakten Inhalt samt Zeilenenden.

| Datei                | Zweck                                                   |
| -------------------- | ------------------------------------------------------- |
| `forge.pub`          | Öffentlicher Schlüssel für beide Versionen              |
| `blueprint.json`     | Übertragungsdatei für alle Teams, Version `1.0.0`       |
| `initial.json`       | Übertragungsdatei für die erste Gruppe, Version `0.9.0` |
| `SHA256.txt`         | Prüfsumme von `blueprint.json`                          |
| `initial-SHA256.txt` | Prüfsumme von `initial.json`                            |

Lege die Dateien beim Empfänger in `../private/Outbox` ab. Ausführbarer Adaptercode, Zugangsdaten, Berechtigungen und Worker-Daten bleiben vor Ort.

**Bestätige die folgenden Werte über einen vertrauenswürdigen Kanal, der von der Dateiübertragung unabhängig ist.** Prüfe vor dem produktiven Einsatz den Fingerabdruck mit dem freigegebenen Herausgeber. Vergleiche beide Dateiprüfsummen, beide Manifestprüfsummen und die vereinbarte erste Gruppe mit dem Freigabeprotokoll. Wer die Dateien austauschen kann, könnte auch die beiliegenden Prüfsummen ersetzen. Jeder Fingerabdruck und jede Prüfsumme besteht aus 64 kleingeschriebenen Hexadezimalzeichen.

| Ausgabe des Herausgebers | Bezugswert                                              | Verwendung                             |
| ------------------------ | ------------------------------------------------------- | -------------------------------------- |
| `publisher`              | Öffentlicher Ed25519-Schlüssel, SHA-256 über DER-SPKI   | `--publisher` und Prüffeld `publisher` |
| `sha256`                 | Gesamte Datei `blueprint.json`                          | `--sha256`                             |
| `initialSha256`          | Gesamte Datei `initial.json`                            | `--initial-sha256`                     |
| `versions["0.9.0"]`      | Signiertes Manifest des ersten Haupt-Blueprints         | Prüffeld `versions["0.9.0"]`           |
| `versions["1.0.0"]`      | Signiertes Manifest des Haupt-Blueprints für alle Teams | Prüffeld `versions["1.0.0"]`           |

Die Übertragungsdatei und das darin enthaltene Manifest haben unterschiedliche Prüfsummen. Verwende auf der Befehlszeile die beiden **Dateiprüfsummen**. Bewahre die beiden **Manifestprüfsummen** für den Vergleich mit `staged-targets.json` und die unabhängige Prüfung auf.

## 3. Betrieb · Lokale Dienste verbinden und beide Versionen übernehmen

Erstelle `../private/connections.json` für **alle** Teams nach der [Anleitung zu Konfiguration und Zugangsdaten](projektziele.md#dateien-für-den-betrieb-vorbereiten). Übernimm jede ID und jeden Projektcode exakt. Jedes Team braucht ein eigenes Repository und einen eigenen Raum, CI-Kontext und CI-Konto sowie drei getrennte geschützte Dateien für CI-Lesezugriff, Ticketanlage und Matrix-Versand. Beginne mit privaten Testzielen. Die Einrichtung prüft lokale Dateien. Kontrolliere Konten und Zugriffsrechte bei den Diensten separat.

Du kannst die Teams anders anordnen als der Herausgeber. Behalte in den Prüfdaten für beide Stufen die Reihenfolge deiner lokalen Konfiguration bei. Ersetze `PUBLISHER_SHA256`, `FULL_FILE_SHA256` und `INITIAL_FILE_SHA256` durch die unabhängig bestätigten Werte. Gib erneut die vereinbarten IDs der ersten Gruppe an. Halte ab dem Hub-Port drei aufeinanderfolgende Ports frei. Der Standardwert ist 4344.

```powershell
node examples/projects/staged-portfolio.mjs ../private/live ../private/connections.json billing --from ../private/Outbox --publisher PUBLISHER_SHA256 --sha256 FULL_FILE_SHA256 --initial-sha256 INITIAL_FILE_SHA256 --port 4344
```

- Gib für die Übernahme `--from`, `--publisher`, `--sha256` und `--initial-sha256` immer gemeinsam an. Ohne diese vier Optionen erzeugt die lokale Herausgabe einen neuen Herausgeberschlüssel.
- Liegt die erste Übertragungsdatei separat, ergänze den vollständigen Übernahmebefehl um `--initial FILE`. Damit ändert sich nur der Pfad zu `initial.json`. Der öffentliche Schlüssel und `blueprint.json` kommen weiterhin aus `--from`. Beide Dateiprüfsummen bleiben erforderlich.
- Stoppe bei Abweichungen. Prüfe mit dem Herausgeber Dateien, Freigabeprotokoll und Teamliste. Behalte die ursprünglichen Vergleichswerte bei. Wähle für den nächsten Versuch ein neues Ausgabeverzeichnis.

Der Empfänger prüft beide Übertragungsdateien, Signaturen, gemeinsame Pakete und die erwarteten Entwürfe. Adaptercode und Berechtigungen stammen aus der lokalen Einrichtung des Empfängers. Der Empfänger benötigt keinen privaten Herausgeberschlüssel. Die JSON-Ausgabe enthält `projects`, `port`, `publisher`, `initial`, `versions` und `deployed`. Prüfe im Beispiel zwei Projekte, Port 4344, nur Billing in `initial` und `deployed: false`.

## 4. Betrieb · Die bestehende Installation vor den Freigaben prüfen

Setze [Portfolio Audit 1.3.0, Schritt 1](../examples/portfolio-audit/STUFEN.md#1-installation-und-unabhängige-vergleichswerte-vorbereiten) **beim Vergleich mit `live/staged-targets.json`** fort. Überspringe den dortigen Befehl zum Erstellen der Installation. Sie ist bereits eingerichtet.

1. Vergleiche `publisher`, `initial` und beide Werte unter `versions` mit dem unabhängigen Protokoll. Ergänze die unabhängig freigegebene vollständige Liste `teams` für `approved-targets.json`. Behalte deren Reihenfolge und alle Ziele bei.
2. Prüfe `live/company.json` für den ersten Vorschlag. Führe vor der Freigabe `plan-stage` aus. Erfasse die gestoppte erste Revision und lass den Prüfstand vor dem Antrag auf Erweiterung offline signieren.
3. Reiche `live/next-company.json` für alle Teams ein. Verwende den signierten ersten Prüfstand für jedes Prüfkommando der zweiten Stufe. Prüfe den zweiten Vorschlag vor der Freigabe. Aktualisiere nach erfolgreicher zweiter Bereitstellung gemäß der Anleitung `company.json` für die Erfassung im gestoppten Zustand und prüfe beide Prüfstände. Gib Tickets und Raumnachrichten einzeln frei.

Für einen lokalen Probelauf starte `node qualification/staged-audit.mjs --adopt` im passenden Quellverzeichnis mit installierten Abhängigkeiten. Der Test übt die Übernahme und beide Prüfstufen mit simulierten HTTP-Endpunkten. Prüfe die realen Zugriffsrechte, das Verhalten der Dienste und die unabhängige Verwahrung der Schlüssel zusätzlich.

## Lesekonten

[Lege die erwarteten Konten fest](../examples/portfolio-audit/LESEKONTEN.md), bevor du Belege annimmst. Nutze `verify-stage-as` für beide Stufen. Das Token eines genehmigten Kontos darf sich zwischen Prüfungen ändern. Verwahre die freigegebene Liste der Lesekonten getrennt von der Richtlinie für Signaturschlüssel.
