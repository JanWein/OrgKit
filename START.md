# Run OrgKit from one download

**Checking Gitea tickets and Matrix notices?** The separate [Portfolio Audit 1.3.0 ZIP](https://github.com/JanWein/OrgKit/releases/tag/portfolio-audit-v1.3.0) includes `accounts.html` and the commands for verifying reader identities with Node.js 24. Use [the reader guide](examples/portfolio-audit/READERS.md) or [die Anleitung für Lesekonten](examples/portfolio-audit/LESEKONTEN.md). No runtime upgrade is required.

**Upgrading an existing Hub?** Read the [delivery migration guide](docs/deliveries.md#upgrade-to-15) before switching versions. Finish interrupted workflow applies and reconcile outstanding work with the receiver first.

Upgrading an existing deployment? Read the [1.7 recovery notes](docs/revocation.md#upgrading-to-17) before starting services. New local demos require no additional policy settings.

Install Node.js 24 and put it on your PATH. Git is also required for the project demo. The [runtime ZIP](https://github.com/JanWein/OrgKit/releases/download/v1.37.0/orgkit-runtime-1.37.0.zip) includes the CLI, SDK, examples, prebuilt Studio, production npm dependencies and the reviewed source. Keep a separate writable folder for your work. Do not copy deployment data or keys into the runtime.

## Verify and open

Check the archive against the tag and release workflow before using it. This optional verification command requires the GitHub CLI and network access. Add `--source-digest <commit>` when you have obtained the expected full commit independently.

```sh
gh attestation verify orgkit-runtime-1.37.0.zip --repo JanWein/OrgKit --source-ref refs/tags/v1.37.0 --signer-workflow JanWein/OrgKit/.github/workflows/verify.yml
```

Extract the ZIP into a new directory. From inside `orgkit-runtime-1.37.0` run the following in PowerShell or a POSIX shell. No npm install, build or remote service is needed.

```sh
node bin/orgkit.js --version
node examples/it-kit/studio.mjs --example
```

Use the local access details printed by the launcher. Open [Studio](http://127.0.0.1:4381), choose the **it** project and inspect the ticket and team message for the same Git commit. The example performs both approvals with test identities in the temporary environment. Choose **project** for a fresh [manual walkthrough](docs/projects.md). Keep this local, use synthetic data and stop with Ctrl+C. For another port range, add `--port 4391`. [Demo details](examples/it-kit/README.md).

## Start from a signed project template

[Review signed transfers in Studio](docs/edition-review.md) · [Übergaben prüfen und vergleichen](docs/edition-review.md). From a working folder next to the extracted runtime, run `node ../orgkit-runtime-1.37.0/bin/orgkit.js studio --transfer-policy trust.json` with your own trust policy and no provider grants. Compare two editions of a blueprint or reusable part. You can export a parent draft pinned to the reviewed version without installing it.

To try a handoff between a team and a project author, run `node qualification/part-transfer.mjs` with Git and Node.js 24. This uses synthetic data and starts the bundled native example adapter locally. [Reuse a part](docs/part-transfer.md) · [Eine Teamvorlage übernehmen](docs/team-uebergabe.md).

Open [Catalog in the configurator](examples/projects/configure.html#reuse) to create a draft for a team, project, department or organisation. With Node.js 24 you can also run `node qualification/project-directory.mjs` to check a signed transfer offline. Review [the project directory](examples/project-directory/README.md) or [configure one to twelve teams](examples/project-directory/configure.html) offline. [Deutsch](examples/project-directory/START-DE.md).

To publish a team and project, IT department or organisation, [prepare the commands offline](examples/project-directory/publish.html) and [sign with your own key](docs/publisher-layers.md). [Befehle auf Deutsch](examples/project-directory/publish.html#de) · [Getrennt veröffentlichen](docs/getrennte-herausgeber.md).

For a fresh Gitea, CI and Matrix setup, [accept later releases](docs/late-updates.md) using your own signing key or [prepare all three editions at setup](docs/organisation-updates.md). [Spätere Versionen übernehmen](docs/spaetere-updates.md).

If an update stops midway, [check the deployment history](docs/organisation-recovery.md) before retrying. [Ein unterbrochenes Update wiederherstellen](docs/wiederherstellung.md).

## Set up one project

In the extracted ZIP, open [examples/projects/configure.html](examples/projects/configure.html) in a browser. Choose English or German, select a checkout or Gitea, decide where team notices go and save your private connection file. The configurator needs no token or web service. Inspect the generated settings and [review the project policies](docs/projects.md#choose-one-project-and-keep-intermediate-revisions) before connecting anything. [Anleitung auf Deutsch](docs/git-nachlauf.md#eigenes-projekt-mit-ticketdienst-und-teamprotokoll).

If you enable Gitea CI, review the [dispatch check](docs/commit-status.md#before-the-first-issue-write). A queued review can outlive a passing build. Fresh setups verify the branch and status again before the first write. Existing stacks retain their approved adapters.

## Catch up on Git changes after an interruption

Run `node qualification/portable/recovery.mjs . --ordered` in the extracted runtime with Git, Node.js 24 and Python 3.12 with SQLite. The program simulates two interruptions and checks four tickets and four notices. Append `--studio` to take over the paused migration yourself. See the [walkthrough](docs/git-cursor.md) or [deutsche Anleitung](docs/git-nachlauf.md). Each run uses local test data and takes several minutes.

To exercise the reader alone, run `node qualification/portable/git-cursor.mjs . --commits 16` with Git and Node.js 24. This creates a temporary repository. Use `--commits 1024` for the [full test](docs/git-cursor.md#test-the-reader-separately). The [operator notes](docs/git-cursor.md#upgrade-an-existing-reader) explain existing installations.

## Test and run a signed project

Use Node.js 24 and Git. From the extracted runtime, choose one of the following commands. Each starts from scratch and removes its temporary data on exit.

- `node qualification/authoring.mjs` designs a project from signed parts without running adapters.
- `node qualification/authoring.mjs --verify` also runs six behavior cases on a test host, reviews the results and checks three signed reports at the recipient.
- `node qualification/authoring.mjs --operate` also installs the reviewed adapters at the recipient and checks one ticket and one team message across a restart.
- `node qualification/authoring.mjs --compare` also needs Python 3.12 with SQLite. [Compare two teams](docs/shared-tests.md) using Node.js and Python queues with the same contract. Check four outputs before approving tickets and team messages. [Deutsche Anleitung](docs/gemeinsame-tests.md).

This exercise uses native sample code, temporary keys, a local Git repository and local SQLite stores. One process controls the test roles and supplies the approvals. See [the walkthrough](docs/signed-suites.md) or [die deutsche Anleitung](docs/signierte-tests.md) for your own checks.

## Receive an IT portfolio without the publisher's private key

In the runtime directory, run the exercise with Node.js 24. No Git account, existing repository or service credentials are required.

```sh
node qualification/staged-audit.mjs --adopt
```

A temporary publisher signs a Billing portfolio and a second version adding Stock. The exercise removes the issuer before a new operator adopts the public files. It checks a refused request and a waiting notice through the upgrade. Expect two tickets, two messages and one rejection. Gitea and Matrix responses are simulated. The [handoff guide](docs/portfolio-handoff.md) and [deutsche Anleitung](docs/portfolio-uebergabe.md) explain how to separate the two roles on your own hosts.

## Make the three decisions yourself

Stop the first demo. In the runtime directory run the following command with Node.js 24 and Git.

```sh
node qualification/install-blueprint.mjs --studio
```

Allow a few minutes for local setup and tests. Open the printed address. Read the **Operator** token from the private file and select **desk → Workspace operations → Proposals → planner · 3 resources** within five minutes of startup. Review the four actions before approving deployment. The ticket and team message each need another decision. [Walkthrough](docs/activation.md) · [Deutsch](docs/aktivierung.md)

The demo runs bundled native adapters as your account. All data is temporary. Press Enter in the terminal to stop the Hub and discard the project.

## Connect separate Gitea repositories and Matrix rooms

Run `node examples/projects/portfolio.mjs --help` from the runtime directory. Follow the [connected portfolio guide](docs/project-destinations.md) or [Anleitung auf Deutsch](docs/projektziele.md) to create a private installation or reuse a signed design. Use test repositories and unencrypted test rooms first. Setup is offline. Deployment connects to your services and approved deliveries can create real issues and messages.

## Keep a project portfolio across sessions

The [Portfolio add-on](https://github.com/JanWein/OrgKit/releases/tag/portfolio-v1.0.0) includes a separate copy of the 1.12.0 runtime. Follow the [verification and setup instructions](examples/portfolio/README.md) or [deutsche Anleitung](examples/portfolio/ANLEITUNG.md) for this ZIP. Open `index.html` to choose project IDs and keep local paths in a separate private file. To try the packaged example, use the directory containing `portfolio.mjs`.

```sh
node portfolio.mjs demo Demo
node portfolio.mjs start Demo
```

Stop with Ctrl+C. Repeat the second command to use new credentials with the existing data. The example runs native adapters with your account's permissions. The [operator walkthrough](examples/portfolio/README.md#connect-your-own-checkouts) covers connecting local Git checkouts and approving the deployment in Studio.

## Receive a project from other publishers

Run `node examples/project-transfer/try.mjs` for an [interactive Git project](examples/project-transfer/README.md) on port 4410. Add `--check` to verify and tear down the sample automatically. For your own packages use the [offline transfer guide](docs/transfer.md) and obtain the sender's digest and publisher keys independently.

## Check which reports are missing

Use [signed test blueprints](docs/harnesses.md) to prepare the checks. [Testentwürfe auf Deutsch](docs/testentwuerfe.md). Run `node qualification/plan-checks.mjs` to verify reports for two readers against simulated Gitea and Nextcloud responses. Look for `matched` progressing from zero through one to two. The Git exercise below checks three outputs and keeps both write approvals separate. [Checklist guide](docs/plan-checks.md) · [Deutsch](docs/pruefliste.md)

Want to try separate publishers for Git, tickets and the team channel? Run `node qualification/install-blueprint.mjs --split`. Look for `preparedChecks` and `combinedChecks` progressing from one to three. [Select tests and verify reports](docs/combine-checks.md) · [Deutsch](docs/mehrere-tests.md)

## Install providers for a Git project

Run `node qualification/install-blueprint.mjs` with Git and Node.js 24. A controlled test host runs six behavior cases. The recipient checks the proofs and installed files without running them. Add `--operate` to exercise a second variant with a local Hub, two operator decisions and a restart between the ticket and team message. The exercise uses temporary data. [Operator guide](docs/install-blueprint.md) · [Deutsch](docs/installation.md)

## Reuse a project without running its code

To develop a component or reusable blueprint from signed packages, run `node qualification/authoring.mjs` with Git and Node.js 24 in the extracted runtime. This temporary exercise connects a ticket queue and a team channel to a Git revision in the parent project. It needs no service account. Follow [the contributor guide](docs/authoring.md) or [die deutsche Anleitung](docs/bausteine.md) for your own release.

For a published blueprint distributed across several registries, run `node qualification/intake.mjs` from the extracted runtime. The exercise reviews six releases from three signed listings, checks both adapter mappings and prepares a local design. Follow the [intake walkthrough](docs/intake.md) or [deutsche Anleitung](docs/uebernahme.md) to keep your own project in Studio.

Run `node qualification/portable/design.mjs . --studio` with just Node.js 24. Use the printed local URL and the token in the private file. Choose **comparison** as **Designer**. Under **company → Review updates**, select **Use 1.1.0 → Pin dependencies → Preview changes**. Check the four resources and two approval rules for Support. Record the blueprint SHA-256, choose **Stage updates**, then **company → Download blueprint**. [Check the operator's plan](docs/updates.md#hand-a-pinned-blueprint-to-an-operator) · [Deutsch](docs/aktualisierungen.md).

You can inspect **initial** and **update** separately. Choose **Prepare design → Review design** to inspect the resources, interfaces and approval rules. [Export a reusable manifest](docs/design.md) before stopping the temporary Hub with Ctrl+C. [Anleitung auf Deutsch](examples/project-transfer/ENTWURF.md).

Run `node qualification/portable/design.mjs . --operate` separately with Git installed to exercise deployment, approvals, upgrade, failure and recovery using the bundled adapters and disposable data. This run creates fresh fixtures. It does not deploy your Studio edits.

## Connect three separate Git projects

With Node.js 24 and Git, run `node qualification/portable/design.mjs . --separate --studio`. This starts the deployed example with native adapters running as your local account. Use the private login file and open **company** as **Operator**. Under **Operations → Deliveries**, check the completed Web ticket and team notice, the rejected Mobile request and the pending Support decision. Compare the three revisions using **Actions**. [Anleitung auf Deutsch](examples/project-transfer/VERBINDUNGEN.md).

For an automatic trial with a fourth commit, run `node qualification/portable/design.mjs . --separate`. Read the [connection guide](docs/connections.md) before configuring a real provider or worker. Existing grants are unchanged. Keep previously deployed resources on their original bindings until migration.

## Switch ticket providers

With Git and Python 3.12 available as `python`, run `node qualification/portable/history.mjs . --studio`. Open the printed address in two tabs and sign in with the different roles in the private file. [Replace the tracker](docs/ticket-history.md) between opening ticket 2 and posting its team notice. [Deutsch](examples/ticket-history/README.md). Omit `--studio` to run an automated round trip instead. Both modes use temporary local data.

Try `node qualification/portable/history.mjs . --teams --studio` to [limit the change to Billing](docs/migration-routes.md). Keep Stock's notice waiting, check the exact signed releases and approve the change in the second tab. Omit `--studio` to test refusal, restart and delivery automatically. [Deutsch](docs/migrationswege.md)

## Recover a transfer after worker failure

Run `node qualification/portable/recovery.mjs . --studio` with the same prerequisites. The exercise restores a paused project from backup. The planner can [review the interrupted deployment](docs/recovery.md) in **Operations → Revisions**. The operator reviews the proposal and decides whether to approve it. Run without `--studio` for an automated test. Use disposable data only.

## Implement a ticket adapter

In the received project, open the verified sources list and inspect `forge/tickets@1.0.0`. Choose **Create adapter**, enter `partner/tickets`, select **Python** and download the ZIP. [Review the files](docs/adapter-starter.md) and try the [German SQLite walkthrough](examples/adapter-author/README.md). To run a separate automated trial of the supplied implementation with Git and Python 3.12, use `node qualification/portable/adapter.mjs .`. This creates local test repositories, signs the component and desk blueprint, runs the approval workflow and tears it down.

To test an edited project before publishing, get the separate [Adapter Checks ZIP](https://github.com/JanWein/OrgKit/releases/tag/adapter-checks-v1.3.0). From the root of the extracted kit, run `node demo.mjs NEW` to generate ticket and channel starters in Node.js and Python. Preview the local organization exercise with `node channel-demo.mjs`. Read the [testing guide](examples/adapter-checks/README.md) or [deutsche Anleitung](examples/adapter-checks/ANLEITUNG.md) before approving execution. Native tests run with your account's permissions. For your own project use a trusted catalog, an appropriate suite and optionally `--commit` with a complete Git object ID.

To change a channel provider, [preview the local change](examples/adapter-checks/HISTORY.md) with `node history-demo.mjs --export editions` in the extracted kit. The approved trial changes an actual local Hub using Git, SQLite, Node.js and Python. It retains a message reference and exports eight signed examples for offline comparison. This requires both channels to support the new history contract. [Anbieterwechsel auf Deutsch](examples/adapter-checks/VERLAUF.md).

To pass a reviewed channel to another team, use a commit-bound report and a separately confirmed reviewer key. [Export the committed code and prepare a signed team](examples/adapter-checks/HANDOFF.md) · [Einen eigenen Kanal übergeben](examples/adapter-checks/UEBERGABE.md). A recipient can compare the signed team and the separately published adapter, then audit the staged files without running them.

## Create a standalone contribution

Start in an empty private folder beside the extracted runtime. Run these commands on either system.

```sh
node ../orgkit-runtime-1.37.0/bin/orgkit.js starter capability contracts/summary summary
node ../orgkit-runtime-1.37.0/bin/orgkit.js check summary/capability.json
```

You can also invoke `..\orgkit-runtime-1.37.0\orgkit.cmd` in PowerShell or `sh ../orgkit-runtime-1.37.0/orgkit` on POSIX. Continue with the [three-publisher guide](docs/starter.md). In examples using `node bin/orgkit.js`, replace the path with the installed CLI and keep your own project directory as the working directory.

- [Start a complete signed example](CONTRIBUTING.md) with `create`, or [generate a read adapter](docs/openapi.md) from an OpenAPI document.
- [Choose publisher keys and review permissions](docs/market.md) before granting any adapter access. The ZIP includes executable code. A provenance check identifies its origin, and native adapters run with your account's permissions.
- [Check the installation offline](qualification/portable/README.md). For core development and browser tests, use a separate [source checkout](README.md) with development dependencies.

To upgrade, extract the new runtime alongside the previous one. Preserve the previous runtime, deployment state, policy, keys and locks. Rehearse on a copy and follow the [operator guide](docs/preview.md) before changing any running service. Optional adapters can have their own tools, services and credentials.
