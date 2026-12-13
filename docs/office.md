# Company components

The Office pack adds nine components, six shared contracts and six blueprints. The [project pack](projects.md) adds Git, ticketing and team communication. The integrated `enterprise` demo can expand both packs from five independent signing keys.

![Company overview showing both departments, the layer selector and the components inside Sales operations](office.png)

## Start without an account

In a fresh source checkout, run `npm ci` and `npm run office:studio`. Open [127.0.0.1:4343](http://127.0.0.1:4343). The standalone editor uses synthetic records and local adapters only. Its data lives in `.orgkit/office-studio/`, separate from the default demo. Keep it on a trusted single-user machine.

1. Choose **Departments** in the layer selector. Select **Sales operations** on the canvas and expand **Inside this blueprint**. Inspect the audience filter, draft generator, export, analytics and history providers.
2. Select **Deploy** and inspect the ten resources before confirming. The initial result shows three customers, two leads and three accounts. Two accounts have privileges. One of those is suspended and needs review.
3. Select **Team roster** and remove the privileged flag for `support-02` in the synthetic list. Click outside the field, review and deploy again. The review count falls to zero. This edits the example data only. With a real directory, change permissions upstream.
4. Save the report to inspect the local resource directories. The two history nodes use separate SQLite databases. Reapplying unchanged counts adds no revision. The history records changes to aggregates. It cannot identify which people changed.

## Team workflows

Run `npm run office` and open [127.0.0.1:4340](http://127.0.0.1:4340). Ports 4340–4342 must be free. The local demo uses `.orgkit/office/`. The [project launcher](projects.md) also offers these three projects. Each project has its own deployment state. Choose a starter per dataset. Activating multiple projects against one external dataset can create separate downstream effects.

| Project or reusable blueprint | Composition | What to check |
| --- | --- | --- |
| [sales-team](../examples/office/blueprints/sales-team.json) | CRM → [Sales operations](../examples/office/catalog/sales.json) → task inbox and archive | Two leads in the CSV. One waiting task and one aggregate sales document. Drafts remain unsent. |
| [access-review](../examples/office/blueprints/access-review.json) | Account source → [Access control](../examples/office/catalog/access.json) → archive | Operator action `access.findings.list` returns suspended privileged IDs. The document contains counts only. No account is changed. |
| [company](../examples/office/blueprints/company.json) | Both departments, task inbox, shared archive and [company metrics](../examples/office/catalog/board.json) | Twelve resources. Three separate decisions for the first export, sales report and access report. |
| [Company overview](../examples/office/blueprints/management.json) | Both departments and read-only metrics | Standalone deployment with ten resources and no delivery rules. |

Propose as **planner**. In a separate tab approve the plan as **operator** under **Workspace operations → Proposals**. Inspect each job under **Deliveries**. A decision and **Process due deliveries** are required for writes. Reconcile under **Revisions** to pick up source changes. The example disables background dispatch. Under **Actions**, call `sales.history.recent` or `access.history.recent` with `{"limit":5}`. The reporting agent has only the relevant history and overview actions. It cannot inspect accounts, search contacts, list deployment inputs or approve work.

## Connect open-source services

Start with isolated test data. Create a JSON file outside the source tree. Omit connections you want to keep local. Use canonical HTTPS URLs. The DAV collections must end with `/`. Relative credential paths resolve from this JSON file. The generator leaves existing installations alone and rejects unknown connection fields.

```json
{
  "carddav": {
    "url": "https://cloud.example.org/remote.php/dav/addressbooks/users/sales/contacts/",
    "credentialFile": "secrets/contacts.secret"
  },
  "caldav": {
    "url": "https://cloud.example.org/remote.php/dav/calendars/sales/tasks/",
    "credentialFile": "secrets/tasks.secret"
  },
  "webdav": {
    "url": "https://cloud.example.org/remote.php/dav/files/sales/Reports/",
    "credentialFile": "secrets/reports.secret"
  },
  "scim": {
    "url": "https://identity.example.org/scim/v2/Users",
    "credentialFile": "secrets/directory.secret",
    "group": "group-id-under-review"
  }
}
```

Install the optional DAV adapter dependencies in an activated Python 3.12 virtual environment. Ensure the worker resolves `python` to this environment. Each DAV credential file contains a single `username:app-password` line. SCIM uses a bearer token in a separate restricted file. Never put tokens in URLs or manifests.

```sh
npm run build
python -m pip install -r examples/office/requirements.txt
node examples/office/setup.mjs ../office-stack ../connections.json 4360
```

Inspect `company.json`, `hub.json`, `policy.json` and `publisher/policy.json` in the new directory. Configured services replace the corresponding nodes of the generated project roots. Signed library blueprints retain their original local defaults. Run `node bin/orgkit.js team ../office-stack` to start on [127.0.0.1:4360](http://127.0.0.1:4360). The team launcher is for loopback testing. Separate worker, Hub, publisher keys, network access and audit storage before operating real services.

| Component | Contract and limits |
| --- | --- |
| [CardDAV](../examples/office/catalog/carddav.json) | A [CardDAV query](https://datatracker.ietf.org/doc/html/rfc6352#section-8.6) reads a dedicated address book. Each card needs a unique UID, FN and EMAIL. The first email is used. Categories Customer or Lead and Europe or Americas override the configured defaults. Ambiguous categories, missing fields, more than 100 cards or responses above 1 MiB fail the refresh. Search uses the local snapshot. |
| [SCIM](../examples/office/catalog/scim.json) or [team roster](../examples/office/catalog/roster.json) | The [SCIM Users collection](https://datatracker.ietf.org/doc/html/rfc7644#section-3.4.2) must return unique IDs, boolean active flags and explicit group lists. The adapter compares group IDs, refuses missing membership data and bounds each scan to ten pages and 100 users. It cannot detect memberships that an upstream service silently omits. |
| [Sales analysis](../examples/office/catalog/sales-metrics.json) and [access review](../examples/office/catalog/access-audit.json) | Separate input contracts. The common [report](../examples/office/catalog/brief.json) contains four named integer counts per department. A changed aggregate generates one review request. |
| [SQLite history](../examples/office/catalog/sqlite-history.json) | Persistent aggregate revisions and a scoped read action with a limit of 1–20. Pruning retains the database. Explicit destroy removes it. Back it up first. |
| [Local archive](../examples/office/catalog/local-archive.json) or [WebDAV](../examples/office/catalog/webdav.json) | Store one Markdown report per approved delivery. Local storage uses hard links. [WebDAV](https://docs.nextcloud.com/server/latest/developer_manual/client_apis/WebDAV/basic.html) uses conditional creation and verifies the bytes on readback. A changed file produces a conflict. Disconnecting preserves reports. |
| [CalDAV](one.md#connect-a-task-calendar) | Use the existing task queue interface to send an approved follow-up task. Teardown leaves external tasks intact. |

The tests use disposable Nextcloud and Radicale servers for the DAV workflows and a controlled, paginated HTTP fixture for SCIM. No production identity tenant is required. Run `node --test tests/office*.test.js` for local checks. In a fresh virtual environment install `qualification/requirements.txt`, then run `python qualification/office.py radicale` or `python qualification/office.py nextcloud`. The latter requires Linux Docker. See [recovery and trust limits](operations.md).
