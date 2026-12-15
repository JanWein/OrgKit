# Portfolio Audit 1.3.0

[English](README.md) · [Eigenständiges ZIP herunterladen](https://github.com/JanWein/OrgKit/releases/download/portfolio-audit-v1.3.0/orgkit-portfolio-audit-1.3.0.zip) · [Veröffentlichung und Prüfsummen](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) · [Prüfschlüssel sperren](SCHLUESSEL.md) · [Lesekonten bestätigen](LESEKONTEN.md)

**Du möchtest weitere Teams anbinden?** Mit [zwei signierten Prüfpunkten](STUFEN.md) kannst du offene und ausdrücklich abgelehnte Aufträge über den Versionswechsel hinweg prüfen. Die folgende Einzelprüfung erfordert abgeschlossene Paare.

Gehören das Gitea-Ticket und die Matrix-Nachricht zum selben Commit und zur freigegebenen Installation? Sichere vor der Freigabe den Vorschlag. Prüfe später die gestoppte Installation. Eine zweite Person kann das Ticket und die Nachricht anschließend mit eigenen Konten abrufen. Das funktioniert auch nach dem Entfernen der OrgKit-Ressourcen, solange die Dienste beide Einträge aufbewahren.

Verwende Node.js 24 und das [Portfolio für Gitea und Matrix aus OrgKit 1.15.0](https://github.com/JanWein/OrgKit/blob/v1.15.0/docs/projektziele.md). Das Werkzeug unterstützt die vom Installationsprogramm erzeugte Standardkonfiguration, eine einzige Bereitstellung und 1–12 Teams. Pro Team muss es mindestens ein vollständig zugestelltes Paar aus Ticket und Nachricht geben. Offene oder abgelehnte Aufträge schließen eine erfolgreiche Prüfung aus. **Behalte eine Ablehnung bei, auch wenn sich die Prüfung dadurch nicht abschließen lässt.**

Vergleiche vor dem Entpacken den SHA-256-Wert des ZIPs mit dem veröffentlichten Wert. Unter PowerShell geht das mit `Get-FileHash orgkit-portfolio-audit-1.3.0.zip`, unter Linux mit `sha256sum orgkit-portfolio-audit-1.3.0.zip`. Die Installation über npm entfällt.

Lege neben `orgkit-portfolio-audit-1.3.0` und der Installation `live` einen privaten Arbeitsordner außerhalb der Versionsverwaltung und synchronisierter Verzeichnisse an. Führe die folgenden Befehle in diesem Arbeitsordner aus. Verwende UTF-8-JSON mit eindeutigen Schlüsseln und wähle für jede Ausgabe einen freien Dateinamen. Lass die erzeugten Dateien bytegenau unverändert, einschließlich Feldreihenfolge und Zeilenenden. Behandle alle Dateien vertraulich.

## 1. Vor der Freigabe die erwarteten Ziele festhalten

Bereite `targets.json` vor, bevor der Planner den Vorschlag einreicht. Ersetze die Beispielwerte durch die Angaben, die du mit den Betreibern der Dienste unabhängig geprüft hast. Führe jedes Team genau einmal auf. Übernimm die URLs der Installation exakt, einschließlich abschließendem Schrägstrich und kodierter Matrix-Raum-ID.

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

Prüfe in Gitea die numerische Repository-ID `id` und den vollständigen Namen `full_name` mit `GET /api/v1/repos/acme/billing`. Ein neu angelegtes Repository mit demselben Namen kann eine andere ID haben. Trage unter `author` den Anmeldenamen des Ticketkontos und unter `creator` den des CI-Kontos ein. In Matrix brauchst du die vollständige Benutzer-ID des Absenders.

1. Wähle als Planner **Propose → Submit proposal**. Der Vorschlag läuft nach fünf Minuten ab.
2. Öffne als Operator **Operations → Proposals**, wähle diesen Vorschlag aus und klappe **Configuration and release pins** auf. Kopiere das vollständige JSON-Objekt lokal in `proposal.json`. Halte die Kennung `review` geheim. Alternativ kannst du die [lokale API](#optional-den-vorschlag-über-die-lokale-api-sichern) verwenden.
3. Vergleiche den Einreicher, die gewählten Paketversionen, die Prüfsummen für Adapter und Verbindungen, beide Freigaberegeln und alle vier Ziele je Team mit der Installation und dem geprüften Entwurf. Führe den folgenden Befehl **vor** der Auswahl von **Approve deployment** aus.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs prepare proposal.json targets.json review.json
```

Prüfe die Anzahl der Teams und bewahre den ausgegebenen Wert `sha256` getrennt von `review.json` auf, etwa im betrieblichen Änderungsprotokoll. Gib nur den geprüften Vorschlag frei. Falls er abläuft oder sich ändert, prüfe den neuen Vorschlag und wiederhole den Schritt mit neuen Dateien.

## 2. Belege vor dem Entfernen der Ressourcen sichern

Nutze für jeden freizugebenden Commit die [getrennten Freigaben für Ticket und Nachricht](https://github.com/JanWein/OrgKit/blob/v1.15.0/docs/projektziele.md#ticket-und-nachricht-einzeln-freigeben). Prüfe erst das Ticket, gleiche die Installation ab und prüfe dann die Nachricht. Stoppe nach Abschluss aller Aufträge Hub, Worker und Registry. Bei gemeinsamem lokalem Start genügt **Strg+C**. Lass die Installation am ursprünglichen Ort und alle Ressourcen bestehen.

Ersetze `REVIEW_SHA256` durch den in Schritt 1 gesicherten Wert aus 64 kleingeschriebenen Hexadezimalzeichen.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs capture ../live review.json REVIEW_SHA256 receipt.json
```

Das Werkzeug prüft lokal die bereitgestellte Revision, den signierten Katalog, die Richtlinien, die installierten Adapterdateien und die CI-Regeln. Es gleicht das Prüfprotokoll, Ereignisse, Freigaben, erneute Zustellversuche und erfolgreiche CI-Prüfungen mit den gespeicherten Belegen des Workers ab. Es braucht dafür weder einen laufenden Hub noch Dienst-Token. Vergleiche die Teamzahl `teams` und die Anzahl vollständiger Paare `pairs` mit deinen Aufzeichnungen. Sichere den ausgegebenen Wert `sha256` für den Beleg getrennt von der Prüfsumme aus Schritt 1.

Prüfe `receipt.json` vor der Weitergabe an eine berechtigte Prüfperson. Der Beleg enthält den Inhalt von `review.json` samt Zielen und Konten, außerdem Projektcodes, Commit-IDs, Ticketnummern, Zustellkennungen, Matrix-Ereignis-IDs und eine Prüfsumme der Protokollkette. Übermittle die Prüfsumme des Belegs über einen getrennten vertrauenswürdigen Kanal. Ermögliche der Prüfperson Zugriff auf die ursprüngliche Prüfsumme im Änderungsprotokoll aus Schritt 1. Installation, ursprünglicher Vorschlag und Token-Dateien bleiben bei dir.

## 3. Mit getrennten Lesekonten bei den Diensten nachprüfen

### Identität der Lesekonten bestätigen

Lege die [privaten Lesekonten](LESEKONTEN.md) mit dem [Offlineformular](accounts.html) oder einem lokalen Editor fest. Die Prüfperson erhält eine getrennt bestätigte Kopie der Ziele vor der Bereitstellung. Sie prüft die exakten Bytes von `readers.json` und verwendet den freigegebenen SHA-256-Wert als `ACCESS_SHA256`. Bewahre Token in geschützten Dateien auf. Verwende `RECEIPT_SHA256` aus Schritt 2 und `REVIEW_SHA256` aus Schritt 1 aus dem unabhängigen Änderungsprotokoll.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs check-readers targets.json readers.json ACCESS_SHA256
```

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify-as receipt.json RECEIPT_SHA256 readers.json ACCESS_SHA256 REVIEW_SHA256
```

Vergleiche `teams` und `pairs` mit der Erfassung und `readers` mit der erwarteten Kontenzahl pro Dienst. Die Kontoprüfung allein bestätigt keine Zustellung. Die Belegprüfung kontrolliert die Konten vor und nach den unten beschriebenen Abrufen. Eine Übereinstimmung belegt keine Beschränkung auf Leserechte.

### Kompatibilität mit Zugangsdateien ohne Versionsfeld

Für einen bestehenden [Ablauf aus 1.2.0](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.2.0) behält `verify` Aufruf und Ausgabe bei. Der Befehl überspringt die Kontoprüfung und lehnt die neue versionierte Datei ab. Verwende das folgende Verfahren nur, wenn diese Prüftiefe ausreicht.

Verwende für die Nachprüfung eine eigene Kopie des Werkzeugs und bestätige die genauen URLs unabhängig. Erstelle lokal eine private Datei `access.json`. Gib für jedes Konto eine eigene reguläre Datei relativ zu dieser JSON-Datei an. Jede enthält genau ein ASCII-Token in einer einzigen Zeile mit höchstens 8 KiB. Halte die Zugangsdaten aus Befehlen und JSON-Dateien heraus.

```json
{
  "teams": [
    {
      "id": "billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "secrets/billing-git.secret"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "secrets/billing-chat.secret"
      }
    }
  ]
}
```

Verwende ein [Gitea-Token](https://docs.gitea.com/development/api-usage/) mit Lesezugriff auf Repository und Tickets sowie ein Matrix-Konto, das [das ursprüngliche Raumereignis abrufen darf](https://spec.matrix.org/latest/client-server-api/#get_matrixclientv3roomsroomideventeventid). Prüfe, ob das Konto den betreffenden Raumverlauf einsehen kann.

Beschaffe **beide ursprünglichen Prüfsummen** unabhängig von der empfangenen Datei. Übernimm keinen der Vergleichswerte aus dem Beleg.

- Ersetze `RECEIPT_SHA256` durch die in Schritt 2 beim Erstellen des Belegs gesicherte Prüfsumme.
- Ersetze `REVIEW_SHA256` durch die in Schritt 1 **vor der Bereitstellung** gesicherte Prüfsumme.

```sh
node ../orgkit-portfolio-audit-1.3.0/audit.mjs verify receipt.json RECEIPT_SHA256 access.json REVIEW_SHA256
```

Das Werkzeug gleicht den Beleg und die eingebetteten Daten aus `review.json` **vor der ersten Netzwerkanfrage** mit beiden erwarteten Prüfsummen ab. Vergleiche bei Erfolg `teams` und `pairs` mit den erwarteten Anzahlen. Die lokale Installation bleibt beim Betreiber.

Das Werkzeug sendet je Paar drei GET-Anfragen. Es prüft ID und Namen des Repositorys und anschließend Autor, Nummer, Titel, Commit und Zustellkennung des Tickets. Mit der gespeicherten Matrix-Ereignis-ID prüft es Raum, Absender, Typ und genauen Nachrichteninhalt. Falls der Server eine Transaktions-ID liefert, muss sie mit der Zustellkennung der Nachricht übereinstimmen.

Pro GET-Anfrage gelten ein Zeitlimit von fünf Sekunden und eine maximale Antwortgröße von 1 MiB. Bei Weiterleitungen, nicht abrufbaren Einträgen, geschwärzten Nachrichten und als `m.replace` gemeldeten Änderungen bricht die Prüfung ab. Das Werkzeug akzeptiert Matrix-Ereignis-IDs mit einem führenden `$` und 1–399 weiteren Zeichen aus `A–Z a–z 0–9 . _ ~ + : -`.

## Ergebnisse einordnen

- **Grenzen.** Das Werkzeug unterstützt bis zu 1 MiB je JSON-Datei, 1.000 Paare über alle Teams, 20.000 Ereignisse und 100.000 Prüfprotokolleinträge. Es erwartet den ursprünglichen SQLite-Journalmodus (`delete`). Bewahre die Originaldaten auch dann auf, wenn du diese Grenzen überschreitest.
- **Abweichung.** Bewahre die Dateien auf. Kontrolliere die Prüfsumme des jeweiligen Schritts, die Zuordnung zum Projekt, lokale Änderungen, Leserechte und Aufbewahrung der Einträge. Löse keine erneute Zustellung allein für ein positives Prüfergebnis aus.
- **Übereinstimmung.** Das Ergebnis gilt für die vorliegenden Belege und die Antworten zum Zeitpunkt der Prüfung. Das Werkzeug sucht keine weiteren Kopien, rekonstruiert keine vollständige Änderungshistorie, startet keine CI-Prüfung und erfasst keine Lesebestätigung.
- **Vertrauen.** Arbeite mit einer vertrauenswürdigen lokalen Installation. Wer die gespeicherten Daten und die erwarteten Prüfsummen verändern kann, könnte Belege erfinden. Der SHA-256-Abgleich beweist weder eine Freigabe durch unabhängige Personen noch den durchgängigen Einsatz des geprüften Codes oder die unabhängige Nutzung von OrgKit.

## Optional den Vorschlag über die lokale API sichern

Statt das JSON aus Studio zu kopieren, kannst du den folgenden Code als `export.py` speichern und in einem privaten Terminal mit Python 3.12 über `python export.py` starten. Prüfe zuerst den lokalen Hub-Port. Passe `4344` bei Bedarf an. Das Python-Skript fragt das Operator-Token für den Hub verdeckt ab. Halte alle Token aus der Befehlszeile heraus. Dieser Export benötigt keine Gitea- oder Matrix-Zugangsdaten. Die API muss eine Liste mit genau einem Vorschlag liefern.

```python
import getpass, http.client, json, warnings

warnings.simplefilter("error", getpass.GetPassWarning)
hub = http.client.HTTPConnection("127.0.0.1", 4344, timeout=5)
try:
    token = getpass.getpass("Operator-Token: ")
    hub.request("GET", "/v1/projects/portfolio/proposals",
                headers={"Authorization": "Bearer " + token})
    response = hub.getresponse()
    data = response.read(1048577)
    if response.status != 200 or len(data) > 1048576:
        raise ValueError()
    proposals = json.loads(data)
    if not isinstance(proposals, list) or len(proposals) != 1:
        raise ValueError()
    with open("proposal.json", "xb") as file:
        file.write(data)
except Exception:
    raise SystemExit("Hub, Token, genau einen offenen Vorschlag und Ausgabepfad prüfen.") from None
finally:
    hub.close()
```
