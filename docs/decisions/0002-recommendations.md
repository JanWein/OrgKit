# 0002 · Search for explicit bindings before normal planning

Accepted as an optional planning step. The v1 resolver remains the single validator.

The catalog can contain multiple implementations of a contract. Selecting an implementation may introduce new contracts, data flows and execution privileges. An automatically chosen architecture must therefore pass the same checks as a handwritten one.

[Dependency resolution in pip](https://pip.pypa.io/en/stable/topics/dependency-resolution/) illustrates backtracking and its cost. [Crossplane compositions](https://docs.crossplane.io/latest/composition/compositions/) provide a model of higher-level abstractions backed by resources. [Terraform plans](https://developer.hashicorp.com/terraform/cli/commands/plan) show the operational value of inspecting a proposed change separately from applying it.

We chose bounded deterministic search over trusted packages. It creates explicit package references, connections and a reproducible lock. Preferences only rank graphs that pass hard constraints. Security-sensitive selection labels come from a local operator policy tied to a specific component digest and execution pin. A matching label says what the operator reviewed. It cannot confer permission.

A general constraint solver may become worthwhile when users need independent placements, pricing or backtracking into nested version resolution. The reference search optimizes for an inspectable result on small catalogs. An agent may draft the requirements document and interpret the results. It has no internal route to activate a recommendation.
