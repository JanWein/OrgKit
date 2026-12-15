# Adopt a release published after deployment

[Deutsch](spaetere-updates.md) · [Organisation form](../examples/project-directory/configure.html) · [Prearranged updates](organisation-updates.md) · [Recover a deployment](organisation-recovery.md)

Working with separate publishers? [Sign each layer with its own key](publisher-layers.md) and skip the shared test catalog generator.

Start with one signed Engineering edition. Later, add ticket counts and then confirmed message counts per team. **Refreshing the catalog makes a candidate available. Deploying it requires a separate proposal and approval.** The counters reflect this installation's receipts.

Use Node.js 24 in the extracted [runtime](../START.md). Keep private files and keys outside the runtime, Git and synced folders. Protect the installation and its parent directories against other writers. The commands below use sibling directories on a test host. Replace digest placeholders with approved lowercase SHA-256 values.

## 1. Publish the initial edition

For a local rehearsal, create the public directory and a separate, private publisher key directory. Both must be new.

```sh
node examples/project-directory/publish-edition.mjs ../edition0 ../publisher-keys 0
```

The command signs 12 definitions with three test identities under common control. Independent publishers can [draft each layer separately](organisation-updates.md#publish-from-your-own-repository) and retain their own keys. Transfer only the public edition directory. For each edition, confirm the publisher fingerprints and the digest of its complete read-only `policy.json` through a trusted, separate channel. Record the approved digest for edition 0 as `POLICY_SHA256`. A digest supplied alongside the files alone cannot establish trust.

## 2. Install as the recipient

Choose **Use later releases** in the form. Save `../private/teams.json` for one to twelve teams and prepare [three separate credential files per team](project-destinations.md#prepare-the-operator-files). Use separate test repositories, CI checks and Matrix rooms. Keep team IDs within 40 characters and avoid collisions with generated `tickets-` and `notices-` names.

```sh
node bin/orgkit.js keygen ../private-key/selector
node examples/project-directory/activate.mjs ../private/stack ../private/teams.json --policy ../edition0/policy.json --sha256 POLICY_SHA256 --recipient-key ../private-key/selector.key --port 4360
```

Generate the recipient key once. Back it up separately and keep it out of the installation and all publications. Record the returned recipient fingerprint. This mode requires a new installation without `--updates`. Inspect the company design, Hub roles and routes, worker grants, CI rules and destinations before starting services.

```sh
node bin/orgkit.js team ../private/stack
```

The launcher runs services under one account. Keep printed credentials private. Native adapters use the account's rights and approved actions can write to real services. In Studio, open **portfolio**. Have the planner propose the initial deployment and a different operator review and apply it. Leave the services running.

## 3. Publish and review the next catalog

Only now does the test publisher create edition 1 using the approved predecessor. The new directory includes earlier releases and four new blueprints.

```sh
node examples/project-directory/publish-edition.mjs ../edition1 ../publisher-keys 1 ../edition0/policy.json POLICY_SHA256
```

As recipient, confirm the new policy digest as `NEXT_SHA256`. Preview locally without a signing key or Hub token.

```sh
node examples/project-directory/refresh.mjs ../private/stack 1 ../edition1/policy.json NEXT_SHA256
```

Inspect the five releases, including your private selection, their signer fingerprints, hashes and new outputs. The preview reports the candidate's name and digest without writing it. Save its `sha256` as `TARGET_SHA256`. Use its `review` as `CATALOG_REVIEW` only if you accept these changes.

```sh
node examples/project-directory/refresh.mjs ../private/stack 1 ../edition1/policy.json NEXT_SHA256 --review CATALOG_REVIEW --recipient-key ../private-key/selector.key
```

Expect `installed: true` and `deployed: false`. Inside the stack, `registry/policy.json` records the initial selection. The Hub reads `policy.json`, which changes last. This policy change invalidates pending deployment plans. The active deployment, worker grants and waiting deliveries remain in place. Tickets and messages still require separate decisions.

## 4. Deploy the reviewed candidate

After the refresh succeeds, inspect `../private/stack/next-company.json` and verify its digest against `TARGET_SHA256` with `Get-FileHash` or `sha256sum`. In separate private terminals each user supplies only their own Hub credential as `ORGKIT_TOKEN`. The planner runs the first command. The operator uses its new proposal ID `REVIEW` in the second, checks the version changes, resources, destinations and outputs, then uses the returned `approval` as `APPROVAL` only on agreement.

```sh
node examples/project-directory/adopt.mjs propose 4360 ../private/stack/next-company.json TARGET_SHA256
node examples/project-directory/adopt.mjs inspect 4360 REVIEW TARGET_SHA256
node examples/project-directory/adopt.mjs apply 4360 REVIEW TARGET_SHA256 APPROVAL
```

For the second change, publish against edition 1.

```sh
node examples/project-directory/publish-edition.mjs ../edition2 ../publisher-keys 2 ../edition1/policy.json NEXT_SHA256
```

Repeat the two refresh commands with stage `2`, `../edition2/policy.json`, its separately approved digest and a fresh catalog review. Repeat deployment with `final-company.json`, its own digest and fresh proposal and approval values. The helper accepts only the next edition from the active one.

## Recovery and limits

- **Publication interrupted.** Keep partial output private. Use a fresh output directory and the last approved predecessor with its original keys. If the first key generation failed before publishing anything, restart the rehearsal with fresh directories.
- **Refresh interrupted.** Once the writer has exited, preview the same edition again. Matching partial files can be reused. `alreadyAvailable: true` means the Hub catalog already includes the edition. Check the actual deployment in Studio. If needed, repeat the confirmed refresh with the reviewed inputs.
- **Conflict or stale review.** Stop on differing bytes, changed keys, configuration or approval. Check trusted originals and repeat the review. Reject any outstanding superseded proposal in Studio. Never edit registry indexes, queued work or locks to force an update.

This exercise preserves publisher identities, contracts, components and destinations. It does not retrofit older installations, rotate signing keys or migrate data. Renew service credentials separately and retain the original recipient signing key. Commonly controlled identities do not demonstrate independent adoption.
