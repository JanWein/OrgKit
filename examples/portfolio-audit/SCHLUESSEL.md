# Portfolio Audit 1.3.0 · Signaturschlüssel für Prüfstände verwalten

[English](KEYS.md) · [Ablauf in zwei Stufen](STUFEN.md) · [Lesekonten bestätigen](LESEKONTEN.md)

Verwende für alle Stufenbefehle Node.js 24 und das Prüfwerkzeug 1.3.0. Mit einer lokalen Richtlinie kann der Betrieb einen Prüfschlüssel sperren, auch wenn seine Ed25519-Signatur weiterhin gültig ist. Verwalte Richtlinie, freigegebene Prüfsumme und den Aufruf des Werkzeugs unabhängig von der signierenden Person, dem Portfolio-Herausgeber und der Registry.

## 1. Lokale Richtlinie freigeben

Speichere `witnesses.json` in einem geschützten lokalen Ordner `policy` neben dem privaten Arbeitsordner. Diese gültige Ausgangsdatei **sperrt alle Prüfschlüssel**.

```json
{ "version": 1, "allowed": [], "revoked": [] }
```

- Trage unabhängig bestätigte Fingerabdrücke als Zeichenketten in `allowed` ein. Verwende SHA-256 über den öffentlichen Schlüssel im DER-Format für SubjectPublicKeyInfo wie in [Schritt 2](STUFEN.md#2-signatur-und-lesekonten-vorbereiten). Der Schlüssel muss sich vom Herausgeberschlüssel unterscheiden. Verwenden beide Stufen denselben Schlüssel, trage ihn nur einmal ein.
- Verwende genau diese drei Felder, eindeutige JSON-Schlüssel und eine reguläre UTF-8-Datei mit höchstens 1 MiB. Vermeide symbolische Links, Netzwerkpfade und URLs. Jede Liste darf 0–256 Fingerabdrücke aus jeweils 64 kleingeschriebenen Hexadezimalzeichen enthalten. Doppelte Einträge innerhalb einer Liste oder über beide Listen hinweg machen die Richtlinie ungültig.
- Die für die Richtlinie zuständige Person prüft die Datei und hinterlegt die Prüfsumme der **exakten Bytes** samt Zeilenenden in einem geschützten Freigabeprotokoll. Auf der vertrauenswürdigen Kopie lautet der PowerShell-Befehl

```powershell
(Get-FileHash -LiteralPath ../policy/witnesses.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

Beschaffe die freigegebene Prüfsumme getrennt. Leite den Sollwert niemals aus einer mit den Belegen gelieferten Datei ab.

## 2. Beide Einstellungen bei jedem Aufruf verlangen

Hinterlege `ORGKIT_WITNESS_POLICY` und `ORGKIT_WITNESS_POLICY_SHA256` im geschützten Startskript. Jeder Stufenbefehl liest die Datei erneut. Bei nur einer gesetzten Variable, ungültiger Richtlinie, abweichender Prüfsumme oder fehlender Schlüsselfreigabe bricht er vor der Verarbeitung der Belege und vor Dienstanfragen ab. **Fehlen beide Variablen, gelten die bisherigen Signatur- und Prüfsummenkontrollen ohne Richtlinie.** `verify`, `verify-as` und `check-readers` ignorieren beide Einstellungen. Eine Kontoprüfung erteilt keine Freigabe für Prüfschlüssel.

| Befehl | Revision 1 | Revision 2 |
| --- | --- | --- |
| `plan-stage` und `capture-stage` | Nur Richtlinie prüfen, noch keine Signatur | Ersten Prüfschlüssel prüfen |
| `verify-stage` und `verify-stage-as` | Ersten Prüfschlüssel prüfen | Beide Prüfschlüssel prüfen |

Bei leerer Liste `allowed` sind die erste Planung und Erfassung weiter möglich. Auch bei leerer Liste `revoked` muss jeder verwendete Prüfschlüssel in `allowed` stehen.

Öffne für diese Nachprüfung eine eigene PowerShell-7-Sitzung im privaten Ordner der Prüfperson neben `orgkit-portfolio-audit-1.3.0`. Bereite [readers.json](LESEKONTEN.md) separat vor. Gib die freigegebenen Prüfsummen der Richtlinie und der Zugangsdatei sowie die unabhängig protokollierten [Prüfsummen und Fingerabdrücke](STUFEN.md#2-signatur-und-lesekonten-vorbereiten) ein. Schließe die Sitzung danach, da die Einstellungen darin aktiv bleiben.

```powershell
& {
  $env:ORGKIT_WITNESS_POLICY = Join-Path $PWD '../policy/witnesses.json'
  $env:ORGKIT_WITNESS_POLICY_SHA256 = Read-Host 'Freigegebene SHA-256 der Richtlinie'
  $AccessHash = Read-Host 'ACCESS_SHA256'
  $C2 = Read-Host 'C2_SHA256'
  $K2 = Read-Host 'K2_SHA256'
  $R2 = Read-Host 'R2_SHA256'
  $C1 = Read-Host 'C1_SHA256'
  $K1 = Read-Host 'K1_SHA256'
  node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-2.json "$C2" checkpoint-2.pub "$K2" checkpoint-2.sig readers.json "$AccessHash" "$R2" checkpoint-1.json "$C1" checkpoint-1.pub "$K1" checkpoint-1.sig
  if ($LASTEXITCODE -ne 0) { throw 'Prüfung abgebrochen.' }
}
```

## 3. Schlüssel sperren und betroffene Belege sichern

Verschiebe den Fingerabdruck aus `allowed` nach `revoked`. Gib die neue Datei frei und aktualisiere gleichzeitig die geschützte Prüfsumme. Eine Sperre des ersten Schlüssels verhindert die Nachprüfung beider Prüfstände sowie die Planung und Erfassung der zweiten Stufe. Die zweite Freigabeprüfung bindet den ursprünglichen Fingerabdruck. Eine Ersatzsignatur allein kann diese Verbindung nicht wiederherstellen. Sichere die Originale, setze die Verwendung der betroffenen Belegkette aus und veranlasse eine unabhängige Prüfung, bevor du neue Belege erstellst. Die Sperre lässt bestehende Bereitstellungen und Zustellungen unverändert.

Das Werkzeug aktualisiert die Richtlinie nicht automatisch und prüft ihr Alter nicht. Es schützt nicht vor dem Zurücksetzen auf einen früheren Stand. Wer eine alte Richtlinie **und** die passende Prüfsumme wiederherstellt, kann einen gesperrten Schlüssel erneut zulassen. Schütze deshalb Freigabeprotokoll, Umgebung und Aufruf vor Änderungen und Umgehung. Das Prüfwerkzeug kann diese Kontrollen auf dem Rechner nicht erzwingen.
