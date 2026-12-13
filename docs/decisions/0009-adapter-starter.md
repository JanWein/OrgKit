# Generate adapters from verified interfaces

**Status** · Accepted for 1.8.0

## Problem

The value starter cannot generate an implementation of a ticket queue with actions and events. A replacement must also preserve the port names in the surrounding blueprint. Copying an existing implementation would bring its code, product assumptions and dependencies into the new project.

## Options investigated

[AsyncAPI Generator](https://www.asyncapi.com/docs/tools/generator) pairs an interface document with a template. [OpenAPI Generator](https://openapi-generator.tech/docs/customization/) supports custom templates and additional files. These approaches are useful when a publisher owns a mapping from its product API to a capability. A signed OrgKit interface already supplies input and output contracts, event names and action schemas. It carries no implementation of replay, data ownership or an operator's authorization policy.

## Decision

Use the verified catalog as input. A contributor can implement a standard or preserve the interface of a particular component. Both entry points call the same [generator](../../core/adapter-starter.js). Ship fixed provider code from the installation and serialize varying names and schemas as data. No registry template executes during generation. The browser uses [fflate](https://github.com/101arrowz/fflate) for local ZIP creation with a fixed set of paths. The CLI writes a new directory. Neither path publishes or installs the result.

The SDK, dispatcher and license travel with the editable handlers. Static review compares selections against live trust and computes the same inventory used for installation. Execution still requires native code review, separate operator approval and behavior testing.

## Consequences

The generator and review command have a deliberately narrow file layout. Portable examples and third-party tools can implement the existing provider protocol directly. No new release kind, deployment permission, registry service or SDK dependency is required. A template upgrade can change review bytes. Keep the generator version with the project's build records and recheck all files on upgrade. Operators own the decision to migrate data and must test its fidelity independently.
