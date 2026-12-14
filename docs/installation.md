# Die Adapter eines Blueprints gemeinsam installieren

[English](install-blueprint.md) · [Katalog übernehmen](uebernahme.md) · [Prüfliste erstellen](pruefliste.md) · [Verhaltensnachweise erstellen](verhaltensnachweis.md)

Mit `install-blueprint` prüfst du ab OrgKit 1.19.0 alle Adapter eines Blueprints in einem Durchgang. Die Vorschau legt den Code zur Prüfung in einem neuen Verzeichnis ab. Erst deine Freigabe erzeugt eine eigene Policy mit Ausführungsrechten. Beide Schritte lassen die ursprüngliche Policy unverändert und führen keinen Adapter aus.

## Schnelltest mit Nachweisen

Du brauchst Node.js 24 und Git. Öffne ein Terminal im [entpackten Laufzeitpaket](../START.md).

```powershell
node qualification/install-blueprint.mjs
```

Die [Offline-Übung](../qualification/install-blueprint.mjs) verwendet einen echten lokalen Git-Commit und SQLite. Git-Leser, Ticketliste und Teamprotokoll liefern drei Ausgänge. Die letzten beiden Komponenten teilen sich einen Provider. Der Testrechner prüft sechs Fälle und erzeugt in einem separaten Schreibtest trotz wiederholter Zustellung nur ein Ticket und eine Nachricht.

Erwarte `passed` gleich `true` und `recipientExecuted` gleich `false`. Der Empfänger prüft die Nachweise und gleicht anschließend die Installation ab. Alle Rollen laufen unter gemeinsamer Kontrolle. Die Übung verwirft ihre Testdaten beim Beenden.

### Mit Freigaben im lokalen Hub

Für einen zusätzlichen Betriebsversuch führe `node qualification/install-blueprint.mjs --operate` aus. Diese Variante nutzt einen Git-Leser, der beim ersten Commit ein Ereignis ausgibt. Die beiden Adapter haben hier denselben Programmcode und verschiedene Signaturschlüssel. Nach der Installation erhält nur eine separate Testkonfiguration Zugriff auf das lokale Repository und die benötigten Aktionen. Der Hub startet mit einer ausstehenden Teamnachricht neu. Erst die zweite Betreiberfreigabe erlaubt die Zustellung. Erwarte `recipientExecuted` und `waitingNoticeRecovered` gleich `true`. Die drei Ressourcen werden anschließend wieder abgebaut.

## Die Prüfmethode wählen

Starte mit einem frisch übernommenen Katalog ohne Provider-Freigaben. Wähle genau eine der beiden Optionen.

- **`--checks checks.json`** verlangt signierte Verhaltensnachweise für jeden bereitgestellten Port jeder konkreten Komponentenversion. Verwendest du dieselbe Version mehrfach, genügt pro Port ein Nachweis.
- **`--without-evidence`** verzichtet ausdrücklich auf diese Verhaltensnachweise. Signaturen, Paketversionen und Adapterdateien werden weiterhin geprüft. Nutze diesen Weg nur nach bewusster Entscheidung. Bei fehlgeschlagenen Prüfungen gibt es keinen automatischen Wechsel.

Nach der Installation kannst du [Ziele, Zugangsdaten und Aktionsrechte prüfen](aktivierung.md), bevor du dem Hub eine Betriebs-Policy zuweist.

## Lokale Installation ohne Verhaltensnachweise

Schließe zunächst die [manuelle Übernahme](uebernahme.md) von `operations/tools@1.0.0` mit der Laufzeit 1.26.0 ab. Beende gegebenenfalls Studio mit Strg+C. Bleibe in derselben PowerShell-Sitzung im Arbeitsordner. `$cli` verweist dort auf `bin/orgkit.js`. Die Verzeichnisse `installation`, `local-gitea`, `local-nextcloud` und `test-state` sollen neu sein.

### 1. Dateien zur Prüfung ablegen

```powershell
$installArgs = @(
  'install-blueprint', 'catalog/draft.json', 'installation',
  '--policy', 'catalog/policy.json', '--releases', 'catalog/bindings.json',
  '--without-evidence'
)
$preview = node $cli @installArgs | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Vorschau fehlgeschlagen' }
$preview | ConvertTo-Json -Depth 10
```

Prüfe das Zielverzeichnis und vergleiche `blueprint` mit dem Hash des übernommenen Entwurfs. Gleiche die Signierer und Hashes der sechs `releases` mit der Übernahmevorschau ab. Unter `providers` sollten `readers/gitea` und `readers/nextcloud` jeweils eine `entry.mjs` und eine `operation.json` aufführen. Erwarte leere Listen für `checks` und `flows` sowie `executed` gleich `false`. Es gibt noch keinen Pfad `output`.

### 2. Code mit dem Laufzeitpaket vergleichen

Erzeuge beide Leseadapter mit dem [OpenAPI-Generator](openapi.md) aus den mitgelieferten Beispielen erneut. Der folgende Vergleich nutzt nur lokale Dateien.

```powershell
$spec = Join-Path (Split-Path (Split-Path $cli)) 'examples/openapi'
foreach ($name in 'gitea','nextcloud') {
  node $cli openapi "$spec/$name.json" "$spec/$name-mapping.json" "local-$name" --policy catalog/policy.json
  if ($LASTEXITCODE -ne 0) { throw "Lokaler Vergleich für $name fehlgeschlagen" }
  $item = $preview.providers | Where-Object provider -eq "readers/$name"
  if ($item.adapter -ne "readers/$name-code@1.0.0") { throw "Unerwarteter Adapter für $name" }
  foreach ($file in 'entry.mjs','operation.json') {
    $expected = Get-FileHash -LiteralPath "local-$name/build/$file" -Algorithm SHA256 -ErrorAction Stop
    $actual = Get-FileHash -LiteralPath (Join-Path $item.directory $file) -Algorithm SHA256 -ErrorAction Stop
    if ($expected.Hash -ne $actual.Hash) { throw "Abweichung bei $name/$file" }
  }
}
```

Prüfe auch den Inhalt. Beide Adapter verwenden dieselbe `entry.mjs`. Die jeweilige `operation.json` legt fest, dass der Gitea-Adapter `version` aus `/api/v1/version` liest und der Nextcloud-Adapter `versionstring` aus `/status.php`. Beide liefern das Feld `version` für `inventory/version@1.0.0`. Brich bei Abweichungen ab.

### 3. Installation freigeben und planen

Ersetze `INSTALLATIONS_SHA256` durch den geprüften Wert `review` aus der **Installationsvorschau**. Verwende dieselben Argumente einschließlich Zielordner und Prüfmethode. Bei Änderungen beginne mit einer neuen Vorschau in einem frischen Verzeichnis.

```powershell
$approval = 'INSTALLATIONS_SHA256'
$installed = node $cli @installArgs --review $approval | ConvertFrom-Json
if ($LASTEXITCODE -ne 0 -or $installed.review -ne $approval) { throw 'Installation abgebrochen' }
$installed.output
if ((Get-FileHash -LiteralPath $installed.output -Algorithm SHA256).Hash -ne $preview.installedDigest) {
  throw 'Policy weicht von der Vorschau ab'
}
(Get-Content -LiteralPath $installed.output -Raw | ConvertFrom-Json).providers | ConvertTo-Json -Depth 8
$plan = node $cli plan catalog/draft.json --policy $installed.output --state test-state | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) { throw 'Planung fehlgeschlagen' }
$plan.steps | Format-Table id,package,version
```

`output` nennt die neue Policy neben der ursprünglichen `catalog/policy.json`. Ihre Quellen sind auf die ausgewählten Releases beschränkt. Bewahre die bereitgestellten Dateien am geprüften Ort auf. Jeder Provider erhält eine Freigabe für die zugehörigen Komponenten und ihre genauen Releases. `flows` umfasst die tatsächlich verbundenen Eingangsverträge aller Komponenten dieses Providers. Prüfe bei gemeinsam genutzten Providern diese gesamte Liste.

Erwarte die beiden Planschritte `imported/cloud` und `imported/gitservice`. Die Installation hinterlegt keine Aktionen, Zugangsdaten oder Zieladressen. Der Plan prüft die Zusammensetzung. Für den Betrieb brauchst du noch freigegebene Ziele und einen neuen Plan. Native Adapter laufen später mit den Rechten des lokalen Betriebssystemkontos.

## Eigene Nachweise einbinden

Bereite die [signierten Berichte](verhaltensnachweis.md) im Profil `releases-v1` separat vor. Kontrolliere die Pfade in der extern erstellten `checks.json`. Relative Pfade beziehen sich auf das Verzeichnis dieser Datei. Das Beispiel zeigt einen Eintrag für einen Git-Leser. Ersetze beide Platzhalter durch unabhängig bestätigte SHA-256-Werte mit je 64 Hexadezimalstellen in Kleinschreibung.

```json
{
  "apiVersion": "orgkit/install-checks-v1",
  "checks": [
    {
      "harness": "git/harness.json",
      "port": "revision",
      "fixtures": "git/fixture.json",
      "releases": "git/releases.json",
      "evidence": "git/proof.json",
      "publicKey": "reviewer.pub",
      "reviewer": "FINGERABDRUCK_DES_PRUEFSCHLUESSELS",
      "review": "SHA256_DES_GEPRUEFTEN_BERICHTS"
    }
  ]
}
```

- `port` bezeichnet den geprüften Export des Test-Blueprints `harness`. OrgKit folgt ihm bis zum konkreten Komponentenausgang. Eine bloße Erwähnung im Bericht genügt nicht. Fehlende, doppelte oder fremde Nachweise verhindern die Installation.
- Verwende bei [separat signierten Tests](signierte-tests.md) die [erzeugte `harness.json`](testentwuerfe.md) und den freigegebenen Export. Vergleiche `checks[].suiteSource` in der Installationsvorschau mit `behaviorSuites` aus der [geprüften Katalog-Policy](uebernahme.md#signierte-tests-auswählen). Das Feld `checks[].port` in der Vorschau benennt den Komponentenausgang. Der Export in `suiteSource.port` kann anders heißen.
- `fixtures` ist optional. Ohne `releases` gilt die Adapterzuordnung aus `--releases`. Für gemeinsam verwendete Provider muss der Test dasselbe Adapter-Release wie die Installation verwenden.
- `reviewer` identifiziert den öffentlichen Prüfschlüssel. Er muss sich von allen beteiligten Herausgeberschlüsseln unterscheiden. `review` ist der Berichtshash aus `review-statement`. Die Freigabe der Installation erhält einen eigenen Hash. Die Nachweise dürfen höchstens 30 Tage alt sein.

Verwende bei Vorschau und Freigabe für deinen eigenen Katalog dieselbe vollständige Prüfdatei. Dieses Beispiel setzt einen Git-Entwurf mit genau einem Komponentenausgang voraus.

```powershell
node $cli install-blueprint catalog/draft.json geprueft --policy catalog/policy.json --releases catalog/bindings.json --checks checks.json
```

Prüfe pro Eintrag Komponente, Port, Vertrag, Adapter, Prüfer und Berichtshash sowie die bereitgestellten Dateien. Wiederhole erst dann den Befehl mit `--review INSTALLATIONS_SHA256` und ersetze den Platzhalter durch `review` aus dieser Vorschau. OrgKit gleicht die Nachweise mit dem signierten Katalog ab. Die Prüfung wiederholt keine Tests. Für den zusätzlichen Abgleich der lokalen Ausführungsdaten nutze [`evidence` mit der Installations-Policy](verhaltensnachweis.md#4-signatur-und-umfang-prüfen).

Die erzeugte Policy übernimmt einen Eintrag aus `behaviorSuites` nur dann, wenn die Installation sowohl die Capability als auch den signierten Test-Blueprint enthält. Das ist bei der Installation des Testentwurfs üblich. Beim eigentlichen Projekt bleiben reine Testpakete in der Regel außen vor. Bewahre den ursprünglichen Katalog für spätere Prüfungen auf.
