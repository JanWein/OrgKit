# 0029 · Review reusable parts before connecting a project

Accepted for OrgKit 1.25.0.

## Problem

The contributor maintaining a ticket workflow wants the project to supply a Git revision. Requiring a Git installation during authoring ties that workflow to a provider the contributor may never use. Fetching the complete deployment also asks for adapter choices before the contributor has reviewed the interfaces. The project publisher had a workaround that pinned just the two direct components and their exports for a specific blueprint.

## Alternatives considered

[WIT worlds](https://component-model.bytecodealliance.org/design/worlds.html) describe both sides of a composition, including the functionality the host must supply. The same separation fits the existing v1 required and provided ports. A new component format or a dependency on WebAssembly would add no useful check here.

[Reference behavior of pip download](https://pip.pypa.io/en/stable/cli/pip_download/) demonstrates how a recipient can resolve packages for later offline use. For this authoring step the recipient needs signed declarations only. Copying an entire registry would bring unrelated releases into the selection and increase the amount of content a recipient has to inspect. A dummy Git provider could hide a missing connection and would pin an arbitrary implementation.

## Decision

Use the existing signed indexes, local trust rules, graph validator and v1 publication bytes. Make the [authoring catalog](../spec.md#authoring-intake) an explicit intake mode. Check every signed dependency scope independently, keep the root on every reviewed link and recheck all graphs against the final catalog. Allow the same nested request to resolve differently in separate projects. Reject inconsistent choices within one project.

For a [blueprint part](../spec.md#blueprint-parts), show the author one exact signed contract per required port. Keep the requested range in the reusable blueprint. The receiver chooses the actual source and must validate the complete graph. Use the same code for the reference portfolio and third-party parts. Preserve the existing order of direct dependency pins for published ticket desks.

## Consequences

The catalog review covers the selected contract bytes and signers. A release review covers the resulting manifest and can remain identical when a parent preview changes. A range preview can fail for a newer contract if a nested use is narrower. Select an approved snapshot or tighten the request. Compatibility of the actual provider still requires behavior tests. A snapshot can expire and cannot receive new withdrawals while offline.

Run `node qualification/authoring.mjs` with Git and Node.js 24 to reproduce the controlled exchange. It tests a contributor workflow with synthetic keys. It supplies no operational credentials or independent adoption evidence.
