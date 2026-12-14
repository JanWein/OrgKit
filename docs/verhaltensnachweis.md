# Einen Git-Adapter prüfen und das Ergebnis signieren

[English](behavior.md#releases-v1) · [Austauschübung](exchange.md) · [Python-Prüfer](../examples/interop/README.md#verify-a-reviewers-endorsement)

Mit OrgKit 1.17.0 bindet das Profil `releases-v1` einen Verhaltenstest an konkrete signierte Versionen von Vertrag, Komponente und Adapter. Im Beispiel muss `gitops/source@1.0.0` für die Projekte `platform` und `analytics` denselben Git-Commit liefern. Der [Vertrag](../examples/exchange/vocab/revision.json) verlangt in beiden Fällen, dass der Port `revision` beim ersten Anwenden keine Ereignisse meldet.

- **Herausgeber** signieren den Vertrag und die jeweiligen Implementierungen. In diesem Git-Beispiel enthält der Vertrag die Testfälle.
- **Betreiber** prüfen den Code, erteilen lokale Ausführungsrechte und beobachten den Test.
- **Prüfer** vergleichen den Bericht mit ihrem eigenen Katalog und signieren nach fachlicher Prüfung. Ihr privater Schlüssel bleibt außerhalb der Reichweite aller Adapter und muss sich von jedem beteiligten Herausgeberschlüssel unterscheiden.
- **Empfänger** wählen zwischen Katalogprüfung und Abgleich mit ihrer Installation. Keine dieser Prüfungen erteilt Rechte oder startet Adapter.

Fehlen im Vertrag Testfälle, kann ein anderer Herausgeber [separat signierte Tests](signierte-tests.md) unter `metadata["orgkit.suites"]` eines Test-Blueprints bereitstellen. Wähle die genaue Version mit [`intake --suites`](uebernahme.md#signierte-tests-auswählen). Testrechner und Prüfer brauchen dieselbe Zuordnung in `behaviorSuites`, die [erzeugte `harness.json`](testentwuerfe.md) und den freigegebenen Export. So erfasst der Bericht auch das signierte Testpaket. Eingebettete Fälle lassen sich auf diesem Weg nicht ersetzen.

## 1. Übung vorbereiten

Die folgenden Befehle simulieren alle Rollen in einer isolierten Testumgebung mit PowerShell 7.4 oder neuer. Starte im OrgKit-Quellverzeichnis mit Node.js 24, npm, Git, Python 3.12 mit SQLite und OpenSSL 3. Nutze für die optionale Python-Prüfung eine aktivierte virtuelle Umgebung mit den [Abhängigkeiten](../examples/interop/requirements.txt).

```powershell
npm ci
node qualification/exchange.mjs
```

Setze `$lab` auf das am Ende ausgegebene Verzeichnis. Halte es privat, denn es enthält auch Testschlüssel. Die [Übung](../qualification/exchange.mjs) hat die Registries bereits beendet und den Git-Stand geändert. Kopiere daher die öffentlichen Katalogdaten in ein neues Verzeichnis und ermittle den erwarteten Commit direkt mit Git.

```powershell
$lab = 'PFAD_AUS_DER_AUSGABE'
$cli = (Resolve-Path bin/orgkit.js).Path
$pythonCheck = (Resolve-Path examples/interop/evidence.py).Path
$checkout = (Resolve-Path "$lab/partner/source").Path
$work = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))
Set-Location $work
foreach ($name in 'vocab','gitops') {
  Copy-Item "$lab/$name/store/$name" $name -Recurse
  Copy-Item "$lab/$name/identity.pub" "$name.pub"
  node $cli fingerprint "$name.pub"
}
Copy-Item "$lab/partner/gitops-source-harness.json" harness.json
Copy-Item "$lab/partner/gitops-source-releases.json" releases.json
'{"sources":{"vocab":{"location":"vocab","publicKey":"vocab.pub"},"gitops":{"location":"gitops","publicKey":"gitops.pub"}},"providers":{}}' | Set-Content catalog.json
$head = git -C $checkout rev-parse --verify "HEAD^{commit}"
@{commit=$head} | ConvertTo-Json | Set-Content fixture.json
$checkout | Set-Content checkout.path
```

Vergleiche die beiden Fingerabdrücke für diese Übung mit `actors` in `$lab/report.json`. Im echten Austausch bestätigt jede Seite die Herausgeberschlüssel unabhängig. Prüfe, dass `harness.json` ausschließlich den Git-Leser mit dem Port `revision` enthält. Ein Test-Blueprint darf keine Workflows, Verschiebungen oder Transfers enthalten. `releases.json` ordnet jedem verwendeten Provider genau ein Adapter-Release zu, hier `{"gitops/source":"gitops/source-code@1.0.0"}`.

## 2. Installation freigeben und testen

Für `exercise` brauchst du eine geprüfte lokale Installation mit signiertem Dateiinventar und Freigabe der konkreten Komponentenversion. Unterstützt sind Node.js, Python und Wasm. Ein entfernter Worker oder eine reine Entwicklungsfreigabe reicht dafür nicht.

```powershell
node $cli install gitops/source@1.0.0 gitops/source-code@1.0.0 stage --policy catalog.json
```

Prüfe Herausgeber, Versionen, Dateihashes und den gesamten Code unter `stage/code` gegen die [erwartete Implementierung](../examples/exchange/gitops/source.mjs). Erst dann ersetze `INSTALL_SHA256` durch den ausgegebenen Wert `review`. Die neue Policy erlaubt diese Komponente und den konkreten Adapter. Ergänze für den Git-Leser nur die lokale Datei mit dem Checkout-Pfad.

```powershell
$install = node $cli install gitops/source@1.0.0 gitops/source-code@1.0.0 stage --policy catalog.json --review INSTALL_SHA256 | ConvertFrom-Json
$operator = Get-Content -Raw $install.output | ConvertFrom-Json
$operator.providers.'gitops/source' | Add-Member -NotePropertyName secretFiles -NotePropertyValue @{CHECKOUT='checkout.path'}
$operator | ConvertTo-Json -Depth 50 | Set-Content operator.json
node $cli exercise harness.json revision --input fixture.json --releases releases.json --policy operator.json --state run-1 > statement.json
```

Brich bei Fehlern ab. Verwende für jeden Lauf ein neues Zustandsverzeichnis und neue Ausgabedateien. `exercise` führt echten Code einschließlich Einrichtung, Wiederholung und Abbau aus. Ein frischer Ordner beschränkt keine Betriebssystemrechte. Zusätzliche Leseaktionen müssen im Vertrag den Effekt `read` haben und im lokalen Grant unter `actions` und `readOnly` stehen.

## 3. Bericht prüfen und gesondert signieren

Übergib der Prüfstelle `statement.json`, `harness.json`, `releases.json` und die freigegebenen synthetischen Testdaten `fixture.json`. Die Prüfstelle benötigt ihren eigenen vertrauenswürdigen Katalog mit öffentlichen Schlüsseln. `catalog.json` kommt ohne Provider-Grants aus. Bei einem Rechnerwechsel setze `$cli` erneut auf den absoluten Pfad zu `bin/orgkit.js`.

```powershell
node $cli review-statement statement.json harness.json revision --input fixture.json --releases releases.json --policy catalog.json
```

Erwarte `scope` gleich `catalog`, drei Releases, einen Adapter und zwei Fälle. Kontrolliere in `statement.json` die Herausgeber, den Runner `node`, beide Fälle und den Abschlusszeitpunkt. Gleiche die Beobachtungen und die Lock-Hashes der Testumgebung gesondert ab. Die Katalogprüfung übernimmt diese Hashes aus dem Bericht. Sie kann den Testlauf allein nicht belegen.

Erzeuge für die Übung einmalig ein Prüfschlüsselpaar. Nutze im echten Betrieb einen getrennten Signierrechner. Wenn du das Ergebnis akzeptierst, ersetze `REVIEW_SHA256` durch `review` aus **dieser Berichtsprüfung**. Der Wert bindet das kompakte UTF-8-JSON mit erhaltener Feldreihenfolge. Ein Dateihash über formatiertes JSON kann abweichen.

```powershell
node $cli keygen reviewer
node $cli fingerprint reviewer.pub
$review = 'REVIEW_SHA256'
node $cli endorse statement.json --key reviewer.key --review $review > proof.json
```

## 4. Signatur und Umfang prüfen

Gib `proof.json` und `reviewer.pub` weiter. Bestätige den erwarteten Fingerabdruck `REVIEWER_SHA256` und den geprüften Berichtshash unabhängig vom erhaltenen Paket. Beide Werte haben je 64 Hexadezimalstellen in Kleinschreibung. Für Node.js brauchst du dieselben Testdateien und einen eigenen vertrauenswürdigen Katalog. Führe den zweiten Befehl erst nach der lokalen Installationsfreigabe aus.

```powershell
$fingerprint = 'REVIEWER_SHA256'
node $cli evidence proof.json harness.json revision --input fixture.json --releases releases.json --policy catalog.json --public-key reviewer.pub --reviewer $fingerprint --catalog-only
node $cli evidence proof.json harness.json revision --input fixture.json --releases releases.json --policy operator.json --public-key reviewer.pub --reviewer $fingerprint
```

| Prüfung                      | Was ein Erfolg bestätigt                                                                                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js mit `--catalog-only` | `scope` gleich `catalog`. Signatur, Prüfschlüssel, signierte Releases, Adapterinventar, Vertrag, Testfälle, Blueprint und Eingaben stimmen überein.                       |
| Node.js mit `operator.json`  | `scope` gleich `installation` und `executionPinsChecked` gleich `true`. Auch Herkunft, lokale Adapterdateien, Grants und die neu berechneten Lock-Hashes stimmen überein. |

Prüfe jeweils `verified` gleich `true` und vergleiche `review` mit dem bestätigten Berichtshash. Die Austauschübung zeigt den Fehlerfall unter `behaviorEvidence` in `$lab/report.json`. Nach dem Wechsel auf den Git-Adapter 1.1.0 scheitert der Installationsabgleich für den alten Nachweis. Der unveränderte Python-Adapter `chronicle/head` besteht weiterhin.

**Optionaler Python-Abgleich.** Gib dem unabhängigen [Python-Prüfer](../examples/interop/evidence.py) zusätzlich den geprüften Bericht und seinen bestätigten Hash.

```powershell
python -B -E -s $pythonCheck proof.json statement.json $review reviewer.pub $fingerprint
```

`scope` gleich `releases-v1` bestätigt Signatur, Fingerabdruck, Profilstruktur, Zeitfenster und Übereinstimmung mit den geprüften Berichtsbytes. Python lädt keinen Katalog und prüft weder Herausgebersignaturen noch die Installation. Für diesen zusätzlichen Schritt schon während der Austauschübung setze [`ORGKIT_EVIDENCE_PYTHON`](exchange.md#optional-python-check) vor dem Start.

Der Abschluss darf höchstens 30 Tage zurückliegen und höchstens 60 Sekunden in der Zukunft liegen. Die Signatur ordnet den Bericht einem Schlüssel zu. Sie garantiert weder die Unabhängigkeit der Beteiligten noch vollständige Testabdeckung oder den aktuellen Git-Stand. Für einen neuen Stand oder geänderte Releases wiederhole Test und Prüfung.
