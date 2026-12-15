# Eine IT-Organisation mit drei getrennten Schlüsseln veröffentlichen

[English](publisher-layers.md) · [Befehle offline zusammenstellen](../examples/project-directory/publish.html#de) · [Befehlszeilenprogramm](../examples/project-directory/publish-layer.mjs)

Jeder Herausgeber signiert seinen eigenen Teil der Lösung für Gitea, CI, Tickets und Matrix. Die nächste Stelle erhält einen Ordner mit öffentlichen Dateien. Der Empfänger kann die gesamte Organisation prüfen, ohne fremde private Schlüssel zu benötigen. Die Veröffentlichung vergibt keine Ausführungsrechte und startet keine Adapter.

Arbeite jede Zeile von links nach rechts ab. Die Zahlen geben an, wie viele signierte Definitionen einschließlich früherer Versionen im jeweiligen Ordner liegen.

| Stufe | `forge` · Team und Projekt | `departments` · IT-Bereich | `organisations` · Organisation |
| --- | --- | --- | --- |
| 0 · CI-Ergebnis | 10 | 11 | 12 |
| 1 · zusätzlich Ticketzähler | 12 | 14 | 16 |
| 2 · zusätzlich Nachrichtenzähler | 14 | 17 | 20 |

## Einen Herausgeber einrichten

Öffne im Ordner der entpackten [OrgKit-Laufzeit 1.37.0](../START.md) ein Terminal mit Node.js 24. Jeder Herausgeber verwahrt sein privates Verzeichnis `../vault` auf dem eigenen Rechner außerhalb von Git, gemeinsamen Ordnern und Veröffentlichungen. Führe `keygen` einmal für deine Rolle aus. Ersetze bei den anderen Herausgebern `forge` in beiden Pfaden durch `departments` oder `organisations`.

```sh
node bin/orgkit.js keygen ../vault/forge
node bin/orgkit.js fingerprint ../vault/forge.pub
```

Sichere den Schlüssel separat. Verwende den angezeigten `fingerprint` in allen Stufen dieser Rolle als `SIGNER_SHA256`. Ersetze die Platzhalter für Prüfsummen durch 64 hexadezimale Zeichen in Kleinschreibung. Eine Probe mit drei lokal verwalteten Identitäten ist möglich. Sie belegt keine unabhängige Nutzung.

## Stufe 0 prüfen und signieren

Beginne mit `forge`. Wähle einen neuen Zielordner. Die Vorschau benötigt keinen privaten Schlüssel und schreibt keine Dateien.

```sh
node examples/project-directory/publish-layer.mjs forge 0 ../forge-0 SIGNER_SHA256
```

Erwarte `published: false`. Prüfe jedes Manifest unter `releases[].manifest`, seine Version und die Prüfsumme. Kontrolliere die festgelegten Abhängigkeiten, Projekteingaben, Freigaberegeln für Tickets und Nachrichten sowie die sichtbaren Ausgaben. Lass dir jeden Fingerabdruck in `signers` direkt vom jeweiligen Herausgeber über einen getrennten vertrauenswürdigen Weg bestätigen. Halte bei Abweichungen an.

Erst nach Zustimmung wiederholst du den Befehl mit `--review` und dem Pfad zu deinem Schlüssel. Ersetze `REVIEW` durch den Wert `review` aus genau dieser Vorschau. Ändern sich Ziel oder Eingaben, prüfe die Vorschau erneut.

```sh
node examples/project-directory/publish-layer.mjs forge 0 ../forge-0 SIGNER_SHA256 --review REVIEW --key ../vault/forge.key
```

Erwarte `published: true`. Notiere den zurückgegebenen Wert `sha256` für `policy.json` separat. Bewahre den Ordner unverändert für die nächste Stufe auf. Gib **nur den vollständigen öffentlichen Ordner** an die nächste Stelle weiter. Bestätige ihr die Prüfsumme der Richtlinie separat. Eine mitgelieferte Prüfsumme allein belegt keine Herkunft.

## Das Projekt weitergeben

Der IT-Bereich erhält `../forge-0`. Vergleiche die Prüfsumme der Richtlinie und den Fingerabdruck des Herausgebers mit den getrennt bestätigten Werten.

```sh
node bin/orgkit.js hash ../forge-0/policy.json
node bin/orgkit.js fingerprint ../forge-0/key-forge.pub
```

Setze die bestätigte Prüfsumme der Richtlinie für `UPSTREAM_SHA256` und den eigenen Fingerabdruck des IT-Bereichs für `SIGNER_SHA256` ein. Prüfe die Vorschau vor dem zweiten Befehl.

```sh
node examples/project-directory/publish-layer.mjs departments 0 ../departments-0 SIGNER_SHA256 --upstream ../forge-0/policy.json --upstream-sha256 UPSTREAM_SHA256
node examples/project-directory/publish-layer.mjs departments 0 ../departments-0 SIGNER_SHA256 --upstream ../forge-0/policy.json --upstream-sha256 UPSTREAM_SHA256 --review REVIEW --key ../vault/departments.key
```

Die Organisation erhält `../departments-0` und lässt sich beide bisherigen Fingerabdrücke bestätigen. Verwende die Prüfsumme der Richtlinie des IT-Bereichs und die Signaturidentität der Organisation.

```sh
node examples/project-directory/publish-layer.mjs organisations 0 ../organisations-0 SIGNER_SHA256 --upstream ../departments-0/policy.json --upstream-sha256 UPSTREAM_SHA256
node examples/project-directory/publish-layer.mjs organisations 0 ../organisations-0 SIGNER_SHA256 --upstream ../departments-0/policy.json --upstream-sha256 UPSTREAM_SHA256 --review REVIEW --key ../vault/organisations.key
```

## Stufen 1 und 2 veröffentlichen

Jeder Herausgeber gibt zusätzlich **seine eigene vorherige Stufe** und die dafür gesicherte Prüfsumme der Richtlinie als `PREVIOUS_SHA256` an. Der IT-Bereich verbindet zum Beispiel den neuen Projektstand mit seiner bisherigen Veröffentlichung.

```sh
node examples/project-directory/publish-layer.mjs departments 1 ../departments-1 SIGNER_SHA256 --upstream ../forge-1/policy.json --upstream-sha256 UPSTREAM_SHA256 --previous ../departments-0/policy.json --previous-sha256 PREVIOUS_SHA256
```

Erzeuge die Befehle je Rolle und Stufe im [Offline-Formular](../examples/project-directory/publish.html#de). Nur bei `forge` entfallen beide Angaben zum vorgelagerten Herausgeber. Prüfe und signiere jede Stufe erneut mit den ursprünglichen Schlüsseln. Bei einem Abbruch halte den unvollständigen Ordner zurück und beginne mit einem neuen Ziel. Für dieses Profil sind Vorlagen und Herausgeber festgelegt. Für andere Entwürfe siehe [eigene Vorlagen erstellen](authoring.md).

## Als Empfänger installieren

Bestätige die drei Fingerabdrücke direkt mit den Herausgebern und prüfe bei jeder Übergabe die Prüfsumme der Organisationsrichtlinie. Bewahre deine eigenen Schlüssel getrennt auf.

- **Spätere Versionen übernehmen.** Beginne bei [Schritt 2](spaetere-updates.md#2-als-empfänger-installieren). Überspringe alle Befehle mit `publish-edition.mjs`. Ersetze `../edition0`, `../edition1` und `../edition2` durch `../organisations-0`, `../organisations-1` und `../organisations-2`. Prüfe jede Katalogaufnahme und jede Bereitstellung separat.
- **Alle drei Stufen vorab bestätigen.** Folge der [Anleitung für vorbereitete Updates](organisationswechsel.md#neue-testumgebung-vorbereiten). Überspringe die Erzeugung des Testkatalogs. Verwende bei der Installation mit `--updates` die Datei `../organisations-2/policy.json` und ihre bestätigte Prüfsumme.
