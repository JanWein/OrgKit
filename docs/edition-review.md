# Review signed editions · Signierte Versionen prüfen

## Try it locally · Lokal ausprobieren

**EN** Use Node.js 24 in the [verified 1.37.0 runtime](../START.md). Replace `NEW_DIRECTORY` with `../review-lab`, a new folder beside the runtime. No Git, service account or extra installation is needed.

**DE** Starte mit Node.js 24 im [geprüften Laufzeitpaket 1.37.0](../START.md). Ersetze `NEW_DIRECTORY` durch `../review-lab`, einen neuen Ordner neben dem Paket. Du brauchst weder Git noch ein Dienstkonto oder weitere Installationen.

```sh
node examples/project-directory/review.mjs NEW_DIRECTORY
```

**EN** Open the printed `127.0.0.1` URL. Choose **Team**, **Project**, **Division** or **Organization** to load two signed examples and their local hashes. Click **Review editions**. Under **Project**, look for `tickets` and `notices`. These new names point to the existing Gitea Issues queue and Matrix channel. The two workflows stay the same. Press Ctrl+C to stop.

**DE** Öffne die angezeigte `127.0.0.1`-Adresse. Wähle **Team**, **Project**, **Division** oder **Organization**, um zwei signierte Beispiele samt lokalen Prüfsummen zu laden. Klicke auf **Review editions**. Unter **Project** findest du `tickets` und `notices` als zusätzliche Namen für die bestehende Gitea-Ticketliste und den Matrix-Kanal. Die beiden Abläufe bleiben gleich. Beende Studio mit Strg+C.

**EN** The demo writes only public sample data to the chosen folder. Review runs no adapter, installs nothing and grants no provider access. The same operator created the sample keys and hashes.

**DE** Im gewählten Ordner landen nur öffentliche Beispieldaten. Die Prüfung startet keine Adapter, installiert nichts und vergibt keine Zugriffsrechte. Schlüssel und Prüfsummen der Demo stammen aus derselben Quelle.

## Review your files · Eigene Übergaben prüfen

**EN** Keep files in a private, unsynced folder beside the runtime. Run the commands from the runtime. Confirm each file's SHA-256 through a separate trusted channel. Use your own [transfer policy](transfer.md) with independently approved publisher keys, fingerprints, snapshots and revocations. Each policy must have `"providers": {}`. Keep policies and keys local.

**DE** Bewahre die Dateien privat außerhalb synchronisierter Ordner auf. Starte die Befehle im Laufzeitpaket. Bestätige den SHA-256-Wert jeder Datei über einen unabhängigen vertrauenswürdigen Kanal. Nutze eine eigene [Vertrauensrichtlinie](transfer.md) mit unabhängig geprüften Herausgeberschlüsseln, Fingerabdrücken, Paketständen und Sperren. Jede Richtlinie braucht `"providers": {}`. Richtlinien und Schlüssel bleiben lokal.

```sh
node bin/orgkit.js studio --transfer-policy ../trust.json
```

**EN** This opens an isolated review session. Add `--before-policy ../old.json` if the earlier edition needs a different policy, or `--port 4382` for another port. Select **Candidate edition** and fill in **Expected SHA-256**. Optionally add **Previous edition** and its hash. Compare two full blueprints or two parts, up to 32 MiB each. **Review editions** sends the files to local Studio.

**DE** Diese Sitzung dient nur der Prüfung. Ergänze bei Bedarf `--before-policy ../old.json` für eine andere frühere Richtlinie oder `--port 4382` für einen anderen Port. Wähle **Candidate edition** und gib **Expected SHA-256** ein. Optional ergänzt du **Previous edition** samt Prüfsumme. Vergleiche zwei vollständige Blueprints oder zwei Bausteine mit jeweils bis zu 32 MiB. **Review editions** übergibt die Dateien an das lokale Studio.

**EN** Check signers, ports, providers, workflows and approvals. **Download report** omits input values, filter bodies and code. Names, topology, routes and fingerprints remain visible. **Export parent draft** rechecks the files and saves `parent-draft.json`. Protect it like the original transfer. Input defaults can contain sensitive data.

**DE** Prüfe Signaturen, Anschlüsse, Anbieter, Abläufe und Freigaben. **Download report** lässt Eingabewerte, Filterinhalte und Code weg. Namen, Aufbau, Verbindungen und Fingerabdrücke bleiben sichtbar. **Export parent draft** prüft die Dateien erneut und speichert `parent-draft.json`. Schütze den Entwurf wie die Übergabe. Vorgabewerte können vertraulich sein.

## Command line · Kommandozeile

**EN** For the quick start only, replace `NEW_SHA` and `OLD_SHA` with the matching 64 lowercase hex characters from `../review-lab/SHA256SUMS.txt`. Each run has its own files. To check a single edition, omit `--from` and `--before-sha256`. Only a comparison accepts `--before-policy`.

**DE** Nur für die Demo ersetzt du `NEW_SHA` und `OLD_SHA` durch die passenden SHA-256-Werte (je 64 Zeichen, a–f klein) aus `../review-lab/SHA256SUMS.txt` desselben Durchlaufs. Für eine einzelne Version entfallen `--from` und `--before-sha256`. Nur beim Vergleich ist `--before-policy` möglich.

```sh
node bin/orgkit.js review-transfer ../review-lab/project-1.3.0.orgkit.json --sha256 NEW_SHA --transfer-policy ../review-lab/policy.json --from ../review-lab/project-1.1.0.orgkit.json --before-sha256 OLD_SHA
```

**EN** The `orgkit/edition-review-v1` report contains `candidate`, optional `previous` and `changes`, and a `digest`. To save the draft, repeat the same command with `--review DIGEST --save ../parent-draft.json` using that digest. The result gives `output` and the draft's own `sha256`.

**DE** Der Bericht `orgkit/edition-review-v1` enthält `candidate`, beim Vergleich auch `previous` und `changes` sowie den Prüfwert `digest`. Zum Speichern wiederholst du denselben Befehl mit `--review DIGEST --save ../parent-draft.json` und diesem Prüfwert. Das Ergebnis nennt `output` und die eigene `sha256` des Entwurfs.

## Reuse the draft · Entwurf weiterverwenden

**EN** Place the Studio download or CLI draft at `../parent-draft.json`. Check `nodes.imported.use` against `candidate.root` and inspect the dependency pins. Unpack the original candidate into a new catalog. Inspect the first command's preview before using its **own** `review` for `UNPACK_REVIEW`.

**DE** Lege den Download oder CLI-Entwurf unter `../parent-draft.json` ab. Vergleiche `nodes.imported.use` mit `candidate.root` und prüfe die festgelegten Abhängigkeiten. Entpacke die Originaldatei des Kandidaten in einen neuen Katalog. Prüfe zuerst die Vorschau des ersten Befehls. Für `UNPACK_REVIEW` brauchst du deren **eigenen** Wert `review`.

```sh
node bin/orgkit.js unpack-blueprint ../review-lab/project-1.3.0.orgkit.json ../received --policy ../review-lab/policy.json --sha256 NEW_SHA
node bin/orgkit.js unpack-blueprint ../review-lab/project-1.3.0.orgkit.json ../received --policy ../review-lab/policy.json --sha256 NEW_SHA --review UNPACK_REVIEW
node bin/orgkit.js design ../parent-draft.json --policy ../received/policy.json
```

**EN** Expect four resources, two workflows and the `project` input. For **Team**, use the team files, hashes, draft and fresh destinations. Review detects the part automatically. Add `--part` to both unpack commands and to `design`. The draft expects `head` from its parent. [Connect a Git revision](part-transfer.md) matching `forge/revision@1.0.0` before deployment. Review checks the design only. Assess adapter code and operational safety separately.

**DE** Im Projekt siehst du vier Ressourcen, zwei Abläufe und die Eingabe `project`. Für **Team** verwendest du die Teamdateien, ihre Prüfsummen, den zugehörigen Entwurf und neue Ziele. Die Prüfung erkennt den Baustein selbst. Ergänze `--part` bei beiden Entpackbefehlen und bei `design`. Der übergeordnete Blueprint muss `head` liefern. [Verbinde vor dem Einsatz eine Git-Revision](team-uebergabe.md) passend zu `forge/revision@1.0.0`. Die Prüfung umfasst nur den Entwurf. Bewerte Adaptercode und Betriebssicherheit gesondert.

## Try a provider change · Anbieterwechsel vergleichen

**EN** For a second exercise, use the [verified Adapter Checks 1.3.0 kit](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0) with its unchanged bundled **1.36.0** runtime. Follow the [trial prerequisites](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.3.0/examples/adapter-checks/HISTORY.md) in an isolated test account with Node.js 24, Git and Python 3.12. Run in the kit directory. Inspect the preview before replacing `EXPORT_APPROVAL` with its `approval`. Approval runs native test code with automated decisions.

**DE** Nutze für die zweite Übung [Adapter Checks 1.3.0](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0) mit der unveränderten mitgelieferten Laufzeit **1.36.0**. Beachte die [Testvoraussetzungen](https://github.com/JanWein/OrgKit/blob/adapter-checks-v1.3.0/examples/adapter-checks/VERLAUF.md) für ein isoliertes Testkonto mit Node.js 24, Git und Python 3.12. Starte im Paketordner. Prüfe die Exportvorschau, bevor du `EXPORT_APPROVAL` durch deren `approval` ersetzt. Die Freigabe startet nativen Testcode mit automatischen Entscheidungen.

```sh
node history-demo.mjs --export editions
node history-demo.mjs --export editions --approve EXPORT_APPROVAL
```

**EN** Copy the complete `editions` folder beside the **1.37.0** runtime. From that runtime use the company hashes from this export's `SHA256SUMS.txt`. Look for `provider-changed` and `signer-changed` as the team channel moves from `acme/channel` to `partner/channel`.

**DE** Kopiere den vollständigen Ordner `editions` neben die Laufzeit **1.37.0**. Starte im Laufzeitpaket mit den Prüfsummen für `company` aus der `SHA256SUMS.txt` dieses Exports. Der Wechsel des Teamkanals von `acme/channel` zu `partner/channel` zeigt `provider-changed` und `signer-changed`.

```sh
node bin/orgkit.js review-transfer ../editions/company-1.1.0.orgkit.json --sha256 NEW_SHA --transfer-policy ../editions/trust.json --from ../editions/company-1.0.0.orgkit.json --before-sha256 OLD_SHA
```
