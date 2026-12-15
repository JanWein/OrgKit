# Adopt a nested organisation update with work in flight

[Deutsch](organisationswechsel.md) · [Releases published later](late-updates.md) · [Set up the organisation](../examples/project-directory/README.md) · [Decision](decisions/0038-organisation-editions.md) · [Recover a deployment](organisation-recovery.md)

Working with separate publishers? [Sign each layer with its own key](publisher-layers.md) and skip the shared test catalog generator.

An operations team needs ticket counts for each project and later wants to see confirmed messages. Keep the existing Git reader, CI gate, Gitea issue writer and Matrix connection. Update the signed blueprints that expose those results. A proposal and its approval are separate from approval of an issue or a message.

| Release | Desk and engineering project | Department, organisation and private selection | Additional outputs for team `web` |
| --- | --- | --- | --- |
| Initial | 1.1.0 | 1.0.0 | The CI result under `web` |
| Ticket counts | 1.2.0 | 1.1.0 | `tickets-web.opened` |
| Message counts | 1.3.0 | 1.2.0 | `notices-web.tickets` and `notices-web.messages` |

The counts come from the component stores. They describe this installation's receipts. A repository or room may contain other items. Extra ports expose existing contracts. The worker and Hub identities receive no additional action grants. Review who may see the new outputs.

## Prepare a fresh installation

Use Node.js 24 in the extracted [runtime](../START.md). Keep your private directory outside the runtime, Git and sync folders. For a local rehearsal generate three controlled publishers in a new directory.

```sh
node examples/project-directory/editions.mjs ../rehearsal
```

Review the returned policy and its SHA-256. For independent sources confirm the keys and the complete read-only policy separately. This installer accepts the three local registry folders and public keys in the [project directory layout](../examples/project-directory/README.md). Provide all 20 exact signed definitions. Omit private keys, provider grants and credentials.

Choose the [organisation form](../examples/project-directory/configure.html) and prepare separate test repositories, CI checks, rooms and credentials as in the [operator instructions](project-destinations.md#prepare-the-operator-files). Use one to twelve teams. Keep IDs at most 40 characters and avoid IDs that collide with the generated names. Use lowercase hexadecimal for SHA-256 values throughout. Replace `POLICY_SHA256` with the approved digest.

```sh
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../rehearsal/policy.json --sha256 POLICY_SHA256 --updates --port 4360
```

Inspect the three company files, Hub roles and routes, registry, worker policy, private rules, credentials and every destination. Only the initial company is selected at first launch. Both candidates are present in the catalog. Setup runs no adapters. Create a separate record of each approved file digest, for example with `Get-FileHash` in PowerShell or `sha256sum`. A hash from an unverified directory cannot establish trust.

Run `node bin/orgkit.js team ../private/stack` only after review. The convenience launcher puts all three services under one account. Native programs have the rights of that account. Keep any credentials printed by the launcher private. Deploy the initial company in the portfolio workspace with the planner and a separate operator. Approved actions can write to real services.

## Try a change

Each user supplies only their own Hub credential as `ORGKIT_TOKEN` in their private environment. Use the trusted local Hub port chosen at installation. The client only connects to IPv4 loopback. Run these commands from the runtime, without pasting credentials into arguments.

1. As planner, check the candidate and substitute the independently approved file digest for `TARGET_SHA256`.
2. As operator, look up the proposed change by its returned identifier `REVIEW` and verify the same target digest. Check all five changing blueprint releases, selected version hashes, added outputs, destinations and resource operations. The Studio proposal view also compares active and proposed locks.
3. Only when you agree, use the displayed `APPROVAL` digest in the operator command. If the proposal expires or changes, start again with an up-to-date review. The planner checks a private plan before submitting. If the second plan changes during submission, ask the operator to reject the displayed proposal ID in Studio first.

```sh
node examples/project-directory/adopt.mjs propose 4360 ../private/stack/next-company.json TARGET_SHA256
node examples/project-directory/adopt.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/adopt.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

Repeat with `final-company.json` and its own digest when ready. Each change needs a new review. The first update affects the ticket component and downstream channel. The second affects the channel. The new aliases are part of the resource revision. No resources are moved, replaced or pruned. The Hub checks the queue and execution policy again before deployment. An open delivery keeps its identity only when the rule and its concrete inputs still match. If its route would change, resolve the work with the appropriate owner and request another review. Never edit stored jobs.

These helper commands support forward, adjacent updates in the specified profile. They check the original lock, unchanged project codes, connection and provider bindings, releases, review identities and proposed operations. The Hub is the authority for deployment. Other API clients with the appropriate rights can still submit independent designs. The helpers do not impose a new server-wide update policy.

## Publish from your own repository

Use [the authoring guide](authoring.md) and [publisher instructions](../CONTRIBUTING.md) to create and maintain your own registry. Keep each signing key with its publisher. The following commands show the draft step for edition 1. Each policy must already include the verified releases from the preceding steps. Publish each file with the appropriate key and reviewed digest before starting the next step.

```sh
node examples/project-directory/editions.mjs draft desk 1 FORGE_POLICY NEW_DESK.json
node examples/project-directory/editions.mjs draft project 1 FORGE_POLICY NEW_PROJECT.json
node examples/project-directory/editions.mjs draft departments 1 DEPARTMENT_POLICY NEW_DEPARTMENT.json
node examples/project-directory/editions.mjs draft organisations 1 ORGANISATION_POLICY NEW_ORGANISATION.json
```

The desk uses `forge/revision`, `queue`, `channel`, `gitea-issues` and `matrix` at 1.0.0. The project also needs `gitea`, `commit-status` and `gitea-status` from the same namespace at 1.0.0. Each subsequent publisher verifies the signed child with its dependencies. Use edition 0 for the original definitions and 2 for the last update. Keep the workflow field order in the draft. The v1 runtime includes that order in its delivery identity. The edition profile rejects reordered workflow definitions before setup. A draft command writes only a new manifest. No private key is requested. The reference profile intentionally fixes the names, connections to parent ports and approval rules. Wider changes require separate review.

## Limits

All three editions are approved as inputs before setup and signed by the same publishers across releases. The local selector key is temporary. Keep the installed configuration and both registries and state stores protected. Do not rerun setup over an existing directory. Retrofitting an older installation, adding releases after setup, changing credentials or ownership and migrating stored data are separate procedures. The controlled exercise does not establish independent adoption or production safety.
