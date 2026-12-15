# Portfolio Audit 1.3.0 · Lesekonten bestätigen

[English](READERS.md) · [Eine Bereitstellung](ANLEITUNG.md) · [Zwei Stufen](STUFEN.md) · [Prüfschlüssel](SCHLUESSEL.md) · [Offlineformular](accounts.html)

Ein neues Token kann zu einem falschen Konto gehören, selbst wenn es das Ticket lesen kann. Mit `verify-as` und `verify-stage-as` legst du die erwarteten Lesekonten vor der Nachprüfung fest. Die ursprünglichen Belege und signierten Prüfstände bleiben unverändert.

Nutze Node.js 24 und die geprüfte [eigenständige Ausgabe](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0). Führe die Befehle in einem geschützten lokalen Ordner neben `orgkit-portfolio-audit-1.3.0` außerhalb der Versionsverwaltung und synchronisierter Verzeichnisse aus. Prüfe nur Dienste, für die du berechtigt bist. Die Adressen und Konten unten sind Beispiele.

## 1. Unabhängige Vergleichswerte festlegen

Verwende die freigegebene `targets.json` aus der [Prüfung vor der Bereitstellung](ANLEITUNG.md#1-vor-der-freigabe-die-erwarteten-ziele-festhalten). Bestätige die genauen URLs von Repository und Raum, die Schreibkonten und die CI-Angaben mit den Dienstbetreibern. Leite weder Sollwerte noch Lesekonten aus einem empfangenen Beleg oder Prüfstand ab.

```json
{
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "repositoryId": 73,
        "author": "issue-bot"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "sender": "@notice-bot:example.org"
      },
      "commitStatus": { "context": "orgkit/verify", "creator": "ci-bot" }
    }
  ]
}
```

Öffne die vertrauenswürdige lokale [accounts.html](accounts.html) offline, lade die freigegebenen Ziele und trage die von den Dienstbetreibern bestätigten Lesekonten ein. Das Formular nimmt keine Token entgegen und sendet keine Dienstanfragen. Speichere die erzeugte `readers.json` geschützt oder erstelle sie von Hand in UTF-8 ohne BOM. Zum einzelnen Team oben passt etwa diese Datei.

```json
{
  "apiVersion": "orgkit/portfolio-readers-v1",
  "teams": [
    {
      "id": "billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "billing-audit.secret",
        "login": "billingobserver",
        "userId": 42
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "billing-observer.secret",
        "userId": "@billingobserver:example.org"
      }
    }
  ]
}
```

- Erfasse jedes Team einmal, bei mehreren Stufen auch künftige Teams. Die URLs müssen samt Dienstpräfix, Prozentkodierung und abschließendem Schrägstrich genau übereinstimmen.
- Gitea erwartet den genauen Anmeldenamen und die positive numerische **Benutzer-ID** aus dem Kontodatensatz. Die `repositoryId` in der Zieldatei bezeichnet das Repository. Nutze pro Team unter derselben Herkunftsadresse ein eigenes Lesekonto, getrennt von allen Ticket- und CI-Konten. Beginne den höchstens 100 Zeichen langen Anmeldenamen mit einem Buchstaben oder einer Ziffer. Neben ASCII-Buchstaben und Ziffern sind Punkte, Unterstriche und Bindestriche zulässig.
- Das Gitea-Lesekonto braucht neben Lesezugriff auf Repository und Tickets auch Zugriff auf `GET /api/v1/user`. Der Test verwendet die [Gitea-Tokenrechte](https://docs.gitea.com/development/api-usage/) `read:user`, `read:repository` und `read:issue` auf einem separaten Konto mit Leserechten im Repository.
- Matrix erwartet die genaue Benutzer-ID eines Kontos ohne Gaststatus mit kleingeschriebenem lokalem Teil und Servernamen. Der Servername darf einen Port enthalten. Halte die Lesekonten untereinander und von allen Absendern getrennt. Richte Lesezugriff auf Repository, Tickets und Raumverlauf ein. Prüfe die tatsächlichen Befugnisse separat.
- Lass die Zugangsdatenverwaltung für jeden Dienst und jedes Team ein eigenes Token in einer geschützten regulären Datei neben `readers.json` ablegen. Pro Datei ist ein druckbares ASCII-Token ohne Leerzeichen auf einer Zeile mit höchstens 8 KiB vorgesehen. Vermeide Verknüpfungen und Unterordner. Die Dateinamen müssen auch bei ignorierter Groß- und Kleinschreibung eindeutig sein. Verwende höchstens 100 Zeichen pro Dateiname. Beginne mit einem Buchstaben oder einer Ziffer. Neben ASCII-Buchstaben und Ziffern sind nur Punkte, Unterstriche und Bindestriche erlaubt. Vermeide abschließende Punkte und reservierte Windows-Namen. Token gehören weder in Befehle noch in das Formular, JSON oder Belege.

## 2. Die exakte lokale Datei freigeben

Prüfe die lokale Datei und sichere ihren SHA-256-Wert unabhängig in einem geschützten Freigabeprotokoll. Jedes Byte zählt, auch ein abschließender Zeilenumbruch. Vergleiche bei Verwendung des Offlineformulars dessen Wert. Verwende in PowerShell den folgenden Befehl.

```powershell
(Get-FileHash -LiteralPath ./readers.json -Algorithm SHA256).Hash.ToLowerInvariant()
```

Alternativ kannst du mit OpenSSL das erste Feld der Ausgabe verwenden.

```sh
openssl dgst -sha256 -r readers.json
```

Setze für `ACCESS_SHA256` den freigegebenen Wert ein. Alle Prüfsummen erfordern 64 kleingeschriebene Hexadezimalzeichen. Beschaffe sie getrennt von den erhaltenen Belegen. Die Prüfsumme einer ungeprüften Ersatzdatei belegt keine Freigabe.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers targets.json readers.json ACCESS_SHA256
```

Erwarte hier `{"readers":{"gitea":1,"matrix":1}}`. Der Befehl fragt für **jedes** Team ausschließlich die Kontoendpunkte ab. Gitea liefert `id` und `login` über `GET /api/v1/user`. Matrix liefert `user_id` über `GET /_matrix/client/v3/account/whoami`. Ein Gastkonto scheitert. Beide Pfade behalten das Dienstpräfix. Die Prüfung ruft weder Repository noch Ticket oder Raumereignis ab.

## 3. Belege mit den bestätigten Konten prüfen

**Eine Bereitstellung.** Verwende die Prüfsumme des erfassten Belegs und die ursprüngliche Prüfsumme der Freigabeprüfung vor der Bereitstellung.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-as receipt.json RECEIPT_SHA256 readers.json ACCESS_SHA256 REVIEW_SHA256
```

**Zwei Stufen.** Verwende die [vollständigen Ziele beider Stufen](STUFEN.md) einschließlich Billing und Stock anstelle des Einzelbeispiels. Erstelle eine passende `readers.json`, gib sie frei und setze für `check-readers` die Datei `approved-targets.json` anstelle von `targets.json` ein. Nutze für Stufe 1 die unabhängige Prüfsumme des Prüfstands `C1_SHA256`, den Fingerabdruck des Prüfschlüssels `K1_SHA256` und die Prüfsumme der Freigabeprüfung `R1_SHA256`. Der Fingerabdruck bezieht sich auf die DER-kodierte SubjectPublicKeyInfo des öffentlichen Schlüssels.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig readers.json ACCESS_SHA256 R1_SHA256
```

Für Revision 2 stehen zuerst deren eigene protokollierte Werte. Ergänze danach die fünf ursprünglichen Argumente des ersten Prüfstands.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-stage-as checkpoint-2.json C2_SHA256 checkpoint-2.pub K2_SHA256 checkpoint-2.sig readers.json ACCESS_SHA256 R2_SHA256 checkpoint-1.json C1_SHA256 checkpoint-1.pub K1_SHA256 checkpoint-1.sig
```

Die Person, die offline signiert, sollte unabhängig vom Herausgeber und der Person mit Lesezugriff sein. Die Kontoprüfung ersetzt keine Signatur. Eine eingerichtete [Schlüsselrichtlinie](SCHLUESSEL.md) gilt für beide Stufenprüfungen.

## 4. Ergebnis verstehen und Token erneuern

Vor dem ersten Abruf eines Belegs und am Ende prüft das Werkzeug alle benötigten Konten. Ein abgeschlossenes Ticket erfordert Gitea. Die positive numerische ID des Ticketautors darf keinem Lesekonto dieser Instanz entsprechen. Nur eine abgeschlossene Nachricht erfordert Matrix. Ein wartender oder abgelehnter Ticketauftrag löst keine Anfrage aus. `readers` zählt die geprüften Konten je Dienst unabhängig von den Zustellungen.

Ein Lauf arbeitet mit einem festen Satz von Zugangsdaten. Erneuere Token **zwischen** den Läufen und wiederhole `check-readers`. Die Freigabe der `readers.json` gilt weiter, wenn Konten, Dateinamen und sämtliche Bytes dieser Datei gleich bleiben. Ein Kontowechsel verlangt eine unabhängige Prüfung und einen neu freigegebenen SHA-256-Wert. Brich bei Fehlern ab, sichere die Belege und prüfe Zugangsdaten, Rechte und Aufbewahrungsfristen. Wiederhole keine Zustellung, um das Ergebnis zu verbessern.

Übereinstimmende Konten belegen weder ausschließlich lesende Rechte noch unabhängige Verwaltung oder durchgängige Kontrolle über das Konto. Die bisherigen Befehle `verify` und `verify-stage` verwenden das Zugangsformat ohne Versionsfeld und prüfen die Kontoidentität nicht. Sie lehnen `orgkit/portfolio-readers-v1` ab. Sichere die freigegebene Datei, die Prüfsumme und den gewählten Aufruf gegen Änderungen ab.
