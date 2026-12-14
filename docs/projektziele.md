# Mehrere Gitea-Projekte mit eigenen Matrix-Räumen betreiben

[English](project-destinations.md) · OrgKit 1.33.0

Im Studio-Arbeitsbereich `portfolio` verwaltest du **1–12 Teams**. Jedes Team hat ein Gitea-Repository mit eigener Ticketverwaltung, eine verbindliche CI-Prüfung und einen Matrix-Raum. Bei erfolgreicher Prüfung bittet OrgKit um die Freigabe für ein echtes Ticket. Sobald Gitea das Ticket bestätigt hat, entscheidest du gesondert über die Nachricht im Raum. Beginne mit privaten Testprojekten.

Die [Einrichtung für ein einzelnes Projekt](projects.md#connect-an-existing-repository-and-room) unterstützt weiterhin lokale Vorgaben und optionale Dienste. Hier sind alle Dienste erforderlich. Das eigenständige [Portfolio 1.0.0](../examples/portfolio/ANLEITUNG.md) arbeitet mit lokalen Git-Arbeitskopien, JSON-Berichten, Tickets und Protokollen. Es verwendet eigene Vorlagen und ein inkompatibles Übertragungsformat.

Für die Aufnahme weiterer Teams in zwei Stufen kannst du [beide Versionen getrennt veröffentlichen und übernehmen](portfolio-uebergabe.md). Der Herausgeber braucht nur Team-IDs und Projektcodes. Der empfangende Betrieb richtet Repositorys, CI-Regeln und Räume selbst ein.

[Eine signierte Organisation einrichten](../examples/project-directory/START-DE.md) verwendet dasselbe private Verbindungsformat für getrennt veröffentlichte Vorlagen. Beachte den eigenen Einrichtungsbefehl und die zusätzlichen Ebenen im Ressourcenpfad.

## Dateien für den Betrieb vorbereiten

**Runtime-ZIP.** Installiere Node.js 24 und folge der [Anleitung zum Herunterladen und Prüfen](../START.md#verify-and-open). Führe die Portfolio-Befehle im entpackten Verzeichnis `orgkit-runtime-1.33.0` aus. Studio und alle benötigten Pakete sind enthalten. Überspringe die npm-Befehle.

**Optional aus dem Quellcode bauen.** Baue Studio einmal mit Node.js 24 und npm im Stammverzeichnis des OrgKit-Quellcodes 1.33.0.

```sh
npm ci --ignore-scripts
npm run build
```

In beiden Verzeichnissen zeigt `node examples/projects/portfolio.mjs --help` die verfügbaren Befehle. Bewahre private Dateien und Installationen außerhalb der Runtime, der Versionsverwaltung und synchronisierter Ordner auf. Passe die Beispielpfade entsprechend an. Speichere das Beispiel als `../private/connections.json` in UTF-8 mit höchstens 1 MiB. Ersetze die Ziele und die CI-Angaben durch deine Werte. Verwende genau die gezeigten Felder. Jeder Schlüssel darf pro JSON-Objekt nur einmal vorkommen.

```json
{
  "teams": [
    {
      "id": "billing",
      "project": "Billing",
      "gitea": {
        "url": "https://git.example.org/api/v1/repos/acme/billing/",
        "credentialFile": "secrets/billing-issues.secret"
      },
      "commitStatus": {
        "context": "orgkit/verify",
        "creator": "ci-bot",
        "credentialFile": "secrets/billing-reader.secret"
      },
      "matrix": {
        "url": "https://chat.example.org/_matrix/client/v3/rooms/%21b7X9%3Aexample.org/",
        "credentialFile": "secrets/billing-room.secret"
      }
    }
  ]
}
```

- Füge pro Team ein Objekt ein. Jede `id` muss eindeutig sein und zu `^[a-z][a-z0-9-]{0,47}$` passen. Die Namen `constructor` und `prototype` sind reserviert. Jeder Projektcode `project` muss eindeutig sein und zu `^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$` passen. Beide Angaben werden mit dem Blueprint weitergegeben.
- Verwende für jedes Team ein eigenes Repository und einen eigenen Raum. Behalte die Schrägstriche am Ende bei. Nutze kanonische HTTPS-URLs mit höchstens 512 Zeichen ohne Zugangsdaten, Abfrageparameter, Fragment oder expliziten Standardport. HTTP ist nur für lokale Tests auf `127.0.0.1` zulässig. Übernimm Eigentümer und Namen des Repositorys exakt. Kodiere die Matrix-Raum-ID (hier `!b7X9:example.org`) als einzelnes Pfadsegment.
- Lege vor der Einrichtung **drei getrennte, geschützte Dateien pro Team** mit jeweils einem reinen Token in UTF-8 an. Relative Pfade beginnen im Verzeichnis der JSON-Datei. Die Einrichtung prüft die Identität der Dateien. Prüfe Token, Konten und Berechtigungen zusätzlich selbst.

| Feld           | Konto und Aufgabe                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `gitea`        | Aktiviere die Ticketverwaltung und erstelle mindestens einen Commit. Das Ticketkonto prüft mit `read:repository` den Commit und den CI-Status erneut und erstellt mit `write:issue` das Ticket.                                                                     |
| `commitStatus` | Ein separates Token mit `read:repository` liest den letzten Commit des Standardzweigs und dessen Status. Deine CI veröffentlicht das Ergebnis. Übernimm den Kontext und den Gitea-Anmeldenamen des veröffentlichenden Kontos mit exakter Groß- und Kleinschreibung. |
| `matrix`       | Verwende ein Konto, das dem unverschlüsselten Raum bereits beigetreten ist, den Raumzustand lesen und Nachrichten senden darf. Der Adapter lehnt verschlüsselte Räume ab.                                                                                           |

Weitere Details findest du unter [Voraussetzungen der Dienste](projects.md#connect-an-existing-repository-and-room) und [CI-Regeln und Statuswerte](commit-status.md). OrgKit prüft den aktuellen Stand beim Bereitstellen und bei jedem Abgleich. Es führt selbst keine Builds aus. Zwischenstände können unbemerkt bleiben.

## Portfolio erstellen oder übernehmen

Wähle pro Installation einen der beiden Wege. Beide Befehle benötigen ein neues Verzeichnis, erstellen lokale Richtlinien und geben `projects`, `port`, `sha256`, `publisher` und `deployed: false` aus. Die Einrichtung kontaktiert weder Gitea noch Matrix. Die Freigabe zur Bereitstellung erfolgt in Studio.

**Eigenen Entwurf erstellen.** Schütze den neuen Signaturschlüssel in `catalog/forge.key`. Standardmäßig verwendet der Hub Port 4344, der Worker 4345 und die Registry 4346. Mit `--port` wählst du den ersten von drei aufeinanderfolgenden freien Ports.

```sh
node examples/projects/portfolio.mjs init ../private/live ../private/connections.json
```

Gib ausschließlich `blueprint.json`, `forge.pub` und `SHA256.txt` aus `../private/live/Outbox` an berechtigte Empfänger weiter. Prüfe vorher die sichtbaren Team-IDs und Projektcodes. Zu den elf signierten Paketen gehört `forge/live-portfolio@1.0.0`. URLs, Zugangsdaten, CI-Regeln, ausführbare Adapter, Berechtigungen, private Schlüssel und Betriebsdaten bleiben lokal.

**Empfangenen Entwurf übernehmen.** Speichere die drei Dateien unter `../receiver/Outbox`. Hole beide Vergleichswerte vom Herausgeber über einen vertrauenswürdigen, von der Dateiübertragung unabhängigen Kanal ein. Ersetze `HASH` durch den ausgegebenen Wert `sha256` für `blueprint.json` und `FINGERPRINT` durch den Fingerabdruck `publisher` von `forge.pub`. Beide Werte bestehen aus je 64 Hexadezimalzeichen mit Kleinbuchstaben. Die mitgelieferte Prüfsumme allein belegt die Herkunft nicht.

Erstelle deine eigene `../receiver/connections.json` nach demselben Muster. Übernimm alle exportierten IDs und Projektcodes exakt. Trage deine eigenen Ziele, CI-Regeln und Zugangsdaten ein.

```sh
node examples/projects/portfolio.mjs adopt ../receiver/live ../receiver/connections.json --from ../receiver/Outbox --sha256 HASH --publisher FINGERPRINT --port 4350
```

Die Übernahme prüft beide Werte, die Signaturen und alle elf Pakete anhand der lokalen Vorlagen. Brich bei Abweichungen ab. Die empfangende Installation nutzt lokalen Adaptercode und bindet den signierten Entwurf in `recipient/company` am Knoten `projects` ein. Ihre eigene `Outbox` enthält die ursprüngliche Übertragung.

## Installation prüfen und bereitstellen

Für eine spätere Prüfung mit [Portfolio Audit](../examples/portfolio-audit/ANLEITUNG.md) brauchst du die erwarteten Konten und Repository-IDs. Sichere den Vorschlag vor der Freigabe. Erfasse die lokalen Belege nach dem Stoppen der Dienste und vor dem Entfernen der Ressourcen.

Prüfe in `policy.json` die erwarteten Pakete und die Prüfsummen der Verbindungen, in `worker/policy.json` jede URL, jeden Token-Pfad und jeden Adapter sowie in `hub.json` die Rollen und Freigaberegeln. Vergleiche die beiden Dateien mit den CI-Regeln.

- Kontrolliere in `worker/check/rule.json` für jeden Lesepfad wie `projects/billing/check` den Kontext (`context`) und das veröffentlichende Konto (`creator`).
- Suche in `worker/issues/rule.json` unter `rules` den vollständigen Pfad der Ticketverwaltung, etwa `projects/billing/desk/tracker`. Prüfe, ob `context` und `creator` übereinstimmen und ob Projektcode (`project`) und Repository-URL (`destination`) stimmen. Eine eigene Prüfsumme erfasst alle Dateien in `worker/issues/`, einschließlich der Regeln und `checked-issues.mjs`.

Starte die geprüfte Installation. Als Herausgeber verwendest du diesen Befehl.

```sh
node bin/orgkit.js team ../private/live
```

Als Empfänger startest du deine eigene Installation.

```sh
node bin/orgkit.js team ../receiver/live
```

1. Öffne die ausgegebene Hub-Adresse, üblicherweise `http://127.0.0.1:4344` oder beim Empfänger im Beispiel `http://127.0.0.1:4350`. Halte die erzeugten Token geheim. Verwende in getrennten Sitzungen jeweils den Wert von `ORGKIT_PLANNER` und `ORGKIT_OPERATOR` unter **Access token → Continue → portfolio**.
2. Wähle als Planner **Propose → Submit proposal**. Öffne als Operator **Operations → Proposals**. Erwarte vier Ressourcen pro Team. Prüfe unter `projects/billing/`, dass `repo`, `check` und `desk/tracker` auf das Billing-Repository zeigen und `desk/team` auf dessen Raum. Kontrolliere alle Teams, bevor du **Approve deployment** wählst.
3. Wähle unter **Actions** nacheinander `projects/billing · head.current` und `projects/billing · result.current`. Nutze **Invoke action** mit `{}`. Vergleiche Projekt, vollständigen Commit-Hash, Kontext, Konto und gespeicherten Status mit Gitea. Wähle nach einer CI-Aktualisierung **Revisions → Reconcile now**. Nur der erste bestätigte `success` für Commit und Regel fordert ein Ticket an. Änderungen am Zweig oder am CI-Status ziehen wartende Anfragen nicht zurück. Lehne überholte Anfragen ab.

## Ticket und Nachricht einzeln freigeben

1. Prüfe unter **Deliveries** den Auftrag `projects/billing/review` mit Ziel `projects/billing/desk.queue.open`. Kontrolliere Repository-URL, Projekt und vollständigen Commit-Hash. Wähle **approve → Back to deliveries → Process due deliveries**. Ein Durchlauf kann bis zu 20 fällige Aufträge verschiedener Teams verarbeiten, auch außerhalb der aktuellen Ansicht. Prüfe das Ticket in Gitea und unter **Actions** mit `projects/billing · queue.recent` und `{}`.
2. Wähle **Revisions → Reconcile now**. Öffne unter **Deliveries** den Auftrag `projects/billing/notify` mit Ziel `projects/billing/desk.channel.post`. Kontrolliere die Raum-URL und den genauen Text mit Projekt, Ticketnummer und Commit. Gib die Nachricht gesondert frei und verarbeite die fälligen Aufträge erneut. Prüfe die Nachricht in Matrix und mit `projects/billing · channel.recent`. Das Ticket bleibt bei **reject** bestehen.

Abgleich und Verarbeitung erfolgen standardmäßig manuell. Der Operator darf Aufträge freigeben. Direkte Schreibzugriffe sind deaktiviert. Der Agent darf nur die vier gespeicherten Ergebnisse pro Team lesen.

### Wenn ein freigegebener Ticketauftrag fehlschlägt

Kurz vor dem ersten POST an Gitea liest `worker/issues/checked-issues.mjs` den aktuellen Stand des Standardzweigs und prüft erneut, ob für den freigegebenen Commit, den Kontext und das Konto `success` vorliegt. Dafür nutzt der Adapter ausschließlich das Ticketkonto. Pro Abfrage gilt ein Zeitlimit von zwei Sekunden. Der reguläre Lesezugriff behält sein eigenes Token. Im Portfolio sind Projektcode und Regel pro Team festgelegt. [Neue Einzelprojekte mit CI](git-nachlauf.md#gitea-mit-ci-vor-der-ticketerstellung) prüfen ebenfalls vor dem Anlegen des Tickets. Bei ihnen wählt der Planner den Projektcode.

Zwischen den Abfragen und dem POST können sich die Daten ändern. Kontrolliere daher Commit und CI-Status vor der Freigabe weiterhin direkt in Gitea.

- **Vor dem ersten Erstellversuch** stoppt der Auftrag ohne POST, wenn der Commit abweicht oder sich der CI-Erfolg nicht bestätigen lässt. Lehne überholte Aufträge unter **Deliveries** mit **reject** ab. Ist derselbe Commit wieder aktuell und die Prüfung erfolgreich, kontrolliere den Auftrag erneut und wähle **retry → Back to deliveries → Process due deliveries**.
- **Sobald der Worker einen Erstellversuch gespeichert hat**, kann ein erneuter Versuch für diesen Auftrag nur noch ein vorhandenes Ticket bestätigen. Der Worker wiederholt den POST auch bei verlorener Antwort nicht. Suche in Gitea nach dem passenden Commit und der Kennung `orgkit-delivery-` gefolgt von der **Delivery ID**. Studio zählt auch fehlgeschlagene Prüfungen als Versuche. Der Zähler sagt daher nicht aus, ob Gitea einen POST erhalten hat.

### Grenzen im Betrieb

Prüfe vor dem Wechsel eines Repositorys oder Raums unter **Delivery impact**, welche offenen Aufträge betroffen sind. Der Hub verweigert einen alten Abbauplan, wenn inzwischen ein Ticket oder eine Nachricht freigegeben wurde. Der [optionale Projektschutz](auftraege.md) verhindert außerdem den Abbau bei offenen Aufträgen.

Alle Dienste laufen beim gemeinsamen Start unter demselben Betriebssystemkonto. Separate Token bieten daher keine Isolation auf Systemebene. Schütze lokale Dateien und begrenze den Netzwerkzugriff des Workers. Beachte vor einem Zielwechsel die Hinweise zu [Verbindungen](connections.md), [Wiederherstellung von Aufträgen](deliveries.md) und [getrenntem Betrieb](hub.md). Beim Entfernen der Ressourcen bleiben externe Tickets und Nachrichten erhalten.

## Prüfungen nachvollziehen

`node --test tests/checked-issues.test.js` prüft überholte Commits, abweichende Regeln sowie verlorene Antworten und fehlgeschlagene POST-Anfragen.

`node --test tests/project-destinations.test.js` startet den [Versuch mit zwei Teams](../qualification/project-destinations.mjs) mit lokalen HTTP-Testdiensten. Bei Billing wechselt der CI-Status zwischen Freigabe und erster Verarbeitung von `success` auf `failure`. Erst wenn die CI wieder Erfolg meldet und der Operator den Auftrag erneut anstößt, entsteht ein Ticket. Ein Raumwechsel nach der Freigabe blockiert ebenfalls die Zustellung. Stock bleibt zunächst auf `pending` und erhält nach erfolgreicher Prüfung ein eigenes Ticket und eine Nachricht.

Mit Python 3.12 und Linux-Docker prüft `python qualification/projects.py` die Ergebnisse nach dem Entfernen der Ressourcen direkt in temporären Gitea- und Synapse-Instanzen. Die Übungen simulieren die Rollen unter gemeinsamer Administration.
