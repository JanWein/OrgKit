# Einen mit Git geprüften Teamkanal übergeben

[English](HANDOFF.md) · [Adapter Checks 1.3.0 vorbereiten](ANLEITUNG.md#paket-vorbereiten) · [Integrationstest](handoff.test.mjs)

Ein Anbieter veröffentlicht einen Teamkanal als Komponente und Adapter. Ein zweiter Herausgeber verbindet die Komponente mit der Ticketverwaltung. Der Empfänger prüft das signierte Team und den unabhängigen Prüfbericht. Anschließend kann er den geprüften Code zur Installation bereitstellen. Dafür sind keine Änderungen am OrgKit-Kern nötig.

Verwende Node.js 24 und Git mit Unterstützung für `git --no-lazy-fetch version`. Arbeite im entpackten Paket mit der enthaltenen Laufzeit OrgKit 1.36.0. Wähle unbenutzte Ziele in privaten Ordnern außerhalb des Adapter-Repositorys. Alle Richtlinien müssen `"providers": {}` enthalten. Das Beispiel nutzt lokale Register. Verwende für jede Rolle eine eigene vertrauenswürdige Umgebung. Erzeuge die Schlüssel jeder Rolle nur einmal. Halte alle `.key`-Dateien geheim und vom Testrechner fern. Bestätige Fingerabdrücke und Prüfsummen über einen getrennten vertrauenswürdigen Kanal.

## 1. Entwicklung und Test

Prüfe für das Beispiel zuerst das erzeugte Projekt und erstelle einmalig einen Commit mit deiner Git-Identität.

```sh
node demo.mjs sample
git -C sample/node-channel init
git -C sample/node-channel -c core.autocrlf=false add -- adapter component.json contracts.json
git -C sample/node-channel commit -m "Review team channel"
git -C sample/node-channel rev-parse HEAD
```

Ersetze `COMMIT` überall durch die vollständige Git-ID in Kleinbuchstaben. Jede weitere Rolle kann mit `node demo.mjs sample` in einer frischen Paketkopie den Katalog anlegen. Klone das ursprüngliche Repository separat unter eigener Verwaltung und ersetze `sample/node-channel` in den Befehlen durch den Pfad zum Klon. Ein neu erstellter Commit kann eine andere ID haben.

```sh
node checks.mjs plan sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --out plan.json
```

Prüfe die [Testsuite](channel.json), den Commit, die Unterzeichner der Verträge, das Dateiinventar und die 32 geplanten Schritte. Ersetze `TEST_APPROVAL` durch `approval` aus `plan.json`. Der folgende Befehl **führt nativen Adaptercode aus**. Verwende synthetische Daten und ein isoliertes Konto ohne Zugangsdaten.

```sh
node checks.mjs run sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --approve TEST_APPROVAL --state test-state --out report.json
```

Nur der Testrechner führt diesen Befehl aus. Für [Containertests](ANLEITUNG.md#2-den-plan-für-den-ticketadapter-prüfen) ergänze jeden Aufruf von `checks.mjs` und `handoff.mjs` um denselben Parameter `--container NAME@sha256:DIGEST`. Beginne mit einem neuen Plan. Das Testprofil bestimmt die Testumgebung. Über die Isolation im Betrieb entscheidet der Betreiber gesondert.

## 2. Prüfstelle

Erstelle den Plan unabhängig erneut. Bestätige `TEST_APPROVAL`, den tatsächlichen Lauf und die Herkunft von `report.json` vor der Signatur. Ein passender Bericht allein belegt die Ausführung nicht. Der Prüfschlüssel muss sich von den Schlüsseln der Herausgeber unterscheiden.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen reviewer
node checks.mjs endorse sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --approve TEST_APPROVAL --report report.json --key reviewer.key --out proof.json
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint reviewer.pub
```

Gib `proof.json` und `reviewer.pub` weiter. Setze für `REVIEWER` den unabhängig bestätigten Fingerabdruck ein. Der Nachweis läuft nach 30 Tagen ab.

## 3. Herausgeber des Kanals

Rufe für `source`, `team` und `receive` zuerst die gezeigte Vorschau auf. Prüfe `written: false`, das Ziel, die Prüfsummen der Richtlinien, den Commit, den Nachweis und die gewählten Veröffentlichungen. Wiederhole zum Schreiben denselben Befehl mit `--approve DIGEST`. Verwende jeweils `approval` auf der **obersten Ebene** dieser Vorschau. Jede Phase hat eine eigene Freigabe. Kein Aufruf von `handoff.mjs` startet Adapter oder vergibt Rechte.

Verwende die öffentliche HTTPS-Adresse des Repositorys ohne Zugangsdaten, Abfrageparameter oder Fragment und die passende Lizenzkennung. Die Beispieladresse dient der Veranschaulichung. Prüfe die Zuordnung zum Herausgeber separat.

```sh
node handoff.mjs source sample/node-channel channel.json --policy sample/catalog/policy.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --source https://example.org/team/project --license MIT --out release
```

Prüfe nach der Freigabe das normalisierte Manifest, die fünf Adapterdateien aus dem Commit und die Herkunftsangaben in `release`. Veröffentliche nur diese geprüften Dateien. Änderungen ohne Commit bleiben unberücksichtigt.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen acme
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint acme.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish release/component.json acme-registry --key acme.key
node orgkit-runtime-1.36.0/bin/orgkit.js bundle acme/driver 1.0.0 release/adapter acme-registry --key acme.key --provenance release/provenance.json
```

Gib `acme-registry` und `acme.pub` an den Team-Herausgeber und den Empfänger. Beide legen sie neben `sample` ab und erzeugen ihre eigene `operator.json`. Setze für `ACME` den bestätigten Fingerabdruck ein. Die oberste `sha256`-Angabe aus `publish` ist `COMPONENT_SHA`, die aus `bundle` ist `DRIVER_SHA`. Behalte die ursprünglichen `forge`-Einträge einschließlich der Adaptervorlage.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/policy.json'); p.sources.acme={location:'../../acme-registry',publicKey:'../../acme.pub',fingerprint:'ACME',snapshot:{'acme/channel@1.0.0':'COMPONENT_SHA','acme/driver@1.0.0':'DRIVER_SHA'}}; fs.writeFileSync('sample/catalog/operator.json',JSON.stringify(p,null,2),{flag:'wx'})"
node orgkit-runtime-1.36.0/bin/orgkit.js catalog --policy sample/catalog/operator.json
```

## 4. Herausgeber des Teams

Lass `group/team@1.0.0` in `operator.json` weg, damit jede Partei den Entwurf erneut erstellen kann. Vergleiche beide Fingerabdrücke und Prüfsummen in `publication` und prüfe dann `design.manifest` mit den festgelegten Abhängigkeiten.

```sh
node handoff.mjs team sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --out team.json
```

Verwende nach der Freigabe den Wert `design.review` als `TEAM_REVIEW` zur Signatur der vorbereiteten Datei. Das Team erwartet über `head` eine Git-Revision und bietet `queue` und `channel` an.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js keygen group
node orgkit-runtime-1.36.0/bin/orgkit.js fingerprint group.pub
node orgkit-runtime-1.36.0/bin/orgkit.js publish team.json group-registry --key group.key --review TEAM_REVIEW
```

Prüfe, ob die veröffentlichte `sha256` mit `TEAM_REVIEW` übereinstimmt. Erzeuge eine separate Übergaberichtlinie mit dem bestätigten Fingerabdruck `GROUP` und der geprüften Dateisumme.

```sh
node -e "const fs=require('node:fs'), p=require('./sample/catalog/operator.json'); p.sources.group={location:'../../group-registry',publicKey:'../../group.pub',fingerprint:'GROUP',snapshot:{'group/team@1.0.0':'TEAM_REVIEW'}}; fs.writeFileSync('sample/catalog/trust.json',JSON.stringify(p,null,2),{flag:'wx'})"
```

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js pack-blueprint group/team@1.0.0 team.orgkit.json --part --policy sample/catalog/trust.json
```

Erwarte sechs Definitionen und keine Adapter. Prüfe den Export und wiederhole den Packbefehl mit `--review PACK_REVIEW`. Verwende hierfür dessen Feld `review`. Gib `team.orgkit.json` und `group.pub` weiter. Bestätige `sha256` aus dem Export unabhängig als `TRANSFER_SHA`.

## 5. Empfänger

Erstelle beide Richtlinien lokal wie oben beschrieben. Die Übergabeprüfung verwendet die öffentlichen Schlüssel und die festgelegten Prüfsummen. Das Teamregister darf dabei offline bleiben. Zusätzlich brauchst du den separaten Adapterkatalog, den Git-Commit, die Testsuite und den Prüfnachweis. Bestätige vor der Freigabe den Unterzeichner des Teams, die sechs Definitionen und das Dateiinventar des Kanals.

```sh
node handoff.mjs receive sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --transfer team.orgkit.json --sha256 TRANSFER_SHA --trust sample/catalog/trust.json --part --stage stage
```

Nach der Freigabe sollte `stagedVerified: true` erscheinen. Die fünf Dateien liegen unter `stage/code`. Bewahre `installation.review` für die spätere Installationsentscheidung auf. Sichere den freigegebenen Wert `approval` der obersten Ebene getrennt als `RECEIVE_APPROVAL`. Für den genauen Vergleich verwendest du dieselbe Übergabe, dieselben Richtlinien, denselben Nachweis und denselben Zielpfad.

```sh
node handoff.mjs audit sample/node-channel channel.json --policy sample/catalog/operator.json --commit COMMIT --evidence proof.json --public-key reviewer.pub --fingerprint REVIEWER --adapter acme/driver@1.0.0 --team group/team@1.0.0 --transfer team.orgkit.json --sha256 TRANSFER_SHA --trust sample/catalog/trust.json --part --stage stage --received RECEIVE_APPROVAL
```

Erwarte `stagedVerified: true` und `receivedMatched: true`. Nur `audit` akzeptiert `--received`. Der lesende Abgleich unterstützt kein `--approve`. Kläre Abweichungen wie eine veränderte Datei, eine zurückgezogene Version oder einen abgelaufenen Nachweis. Ignoriere Teilergebnisse fehlgeschlagener Befehle und verwende neue Ziele.

**Optionale Betreiberentscheidung.** Ersetze `INSTALL_REVIEW` erst nach erfolgreichem Abgleich und separater Installationsprüfung durch `installation.review` aus dem freigegebenen Empfang. Dieser Befehl **schreibt eine neue Anbieterrichtlinie**. Prüfe die zurückgegebenen Rechte vor der Verwendung. Über Kontentrennung, Aktionen, Dienstzugang und Bereitstellung entscheidest du gesondert.

```sh
node orgkit-runtime-1.36.0/bin/orgkit.js install acme/channel@1.0.0 acme/driver@1.0.0 stage --policy sample/catalog/operator.json --review INSTALL_REVIEW
```

Für ein vollständiges signiertes Projekt, eine Abteilung oder eine Organisation mit genau diesem Team lässt du `--part` bei `receive` und `audit` weg. Bestätige die Prüfsumme der gesamten Übergabe und ergänze die Übergaberichtlinie um die Unterzeichner und Prüfsummen der übergeordneten Ebenen. Ausführbare Adapter bleiben außerhalb der Übergabe. Der Kanalnachweis betrifft eine Implementierung. Prüfe alle weiteren Komponenten, Verbindungen und Abläufe separat.

Für einen Vergleich der vorhandenen Dateien mit einer späteren übergeordneten Übergabe lasse `--received RECEIVE_APPROVAL` bewusst weg. Dann gelten die angegebene Übergabe und die aktuellen Betreiberentscheidungen. Auch bei übereinstimmenden Dateien erscheint `receivedMatched: false`. Beide Varianten melden unter `receiveApproval` den rekonstruierten Freigabewert für die aktuellen Eingaben. Dieser Wert allein belegt keine frühere Freigabe.

## Aktuelle Berechtigung eines Prüfers

Eine Signatur kann weiterhin gültig sein, nachdem ein Prüfer ausgeschieden ist. Für eine Prüfung bei jeder Übergabe setzt der Betreiber zwei Werte in einer geschützten Startumgebung. `ORGKIT_REVIEWER_POLICY` enthält den absoluten lokalen Pfad und `ORGKIT_REVIEWER_POLICY_SHA256` die getrennt bestätigte SHA-256-Prüfsumme der exakten Datei. Übernimm die Werte niemals vom Absender, aus dem Bericht oder aus dem Adapter. Ohne beide Einstellungen bleibt die bisherige Prüfung über den Fingerabdruck erhalten.

Lege die folgende Vorlage als eigene UTF-8-Datei in einem privaten Betreiberverzeichnis ab. Ersetze beide Platzhalter vor der Freigabe.

```json
{
  "version": 1,
  "allowed": ["REVIEWER"],
  "revoked": [],
  "expires": "YYYY-MM-DDTHH:mm:ss.sssZ"
}
```

Jede Liste darf bis zu 256 verschiedene SHA-256-Fingerabdrücke öffentlicher Ed25519-Schlüssel in kleinen Hexadezimalzeichen enthalten. Kein Eintrag darf in beiden Listen vorkommen. Zusätzliche Felder sind unzulässig. Verwende UTC mit Millisekunden und vierstelliger Jahreszahl. Die normale Datei darf höchstens 64 KiB groß sein. Symbolische Links und Dateien mit mehreren harten Verknüpfungen werden abgelehnt. Eine leere `allowed`-Liste sperrt alle Übergaben. Kontrolliere die Systemuhr und prüfe Einträge, Gültigkeitsende und Dateisumme getrennt, bevor du die Startumgebung änderst.

```sh
export ORGKIT_REVIEWER_POLICY=/private/approved/reviewers.json
export ORGKIT_REVIEWER_POLICY_SHA256=APPROVED_FILE_DIGEST
```

```powershell
$env:ORGKIT_REVIEWER_POLICY = 'C:\OrgKit\approved\reviewers.json'
$env:ORGKIT_REVIEWER_POLICY_SHA256 = 'APPROVED_FILE_DIGEST'
```

1. Verwende `source`, `team`, `receive` oder `audit` wie bisher. Kontrolliere in der Ausgabe `reviewerPolicy.sha256` und `reviewerPolicy.expires`. Bestätige den erwarteten `--fingerprint` weiterhin unabhängig. Bei einer fehlenden Datei, einer einzelnen Einstellung, einer abweichenden Prüfsumme, einer abgelaufenen Liste oder einem nicht zugelassenen Schlüssel bricht die Prüfung ab. Verwirf unvollständige Ausgaben.
2. Verschiebe beim Widerruf den Fingerabdruck aus `allowed` nach `revoked` und bestätige die neue Dateisumme unabhängig. Prüfe den aufbewahrten Empfangsbeleg erneut mit `audit --received`. Auch ältere Nachweise mit diesem Schlüssel müssen nun scheitern. Bleibt ein Prüfer bei einer Aktualisierung zugelassen, kann sein ursprünglicher Beleg weiterhin bestätigt werden. Die Ausgabe trennt den aktuellen Vertrauensstand von der damaligen Entscheidung.
3. Bei einem neuen Prüfer brauchst du einen neuen Nachweis und eine eigene Prüfung. Mit `audit` ohne `--received` kannst du dieselben Dateien mit dem neuen Bericht abgleichen. Daraus entsteht keine Bestätigung der alten Freigabe. Für einen neuen freigegebenen Empfang wiederholst du die Übergabe in ein neues Ziel.

Die Regel gilt für `handoff.mjs`. Sie verändert weder die mathematische Signaturprüfung noch die Herausgebersperren der Laufzeit, Installationen oder laufende Dienste. Wer die Startumgebung beherrscht, kann beide Werte weglassen. Wer eine alte Datei zusammen mit ihrer Prüfsumme wiederherstellt, kann den Zugriff bis zum Ablauf erneut ermöglichen. Schütze beide Werte gegen das Zurücksetzen und sichere private Schlüssel getrennt. Prüfe nach einem Widerruf auch die laufenden Dienste. Die [Wechselprobe](VERLAUF.md) demonstriert das mit temporären Schlüsseln.
