# 0022 · Bind a Hub project to reviewed execution permissions

Accepted for runtime 1.20.0.

## Problem

The [installer](0021-blueprint-installation.md) deliberately grants no actions. In the project trial one provider serves both a ticket queue and a team log. An operator adds two writes, two reads and lifecycle permissions. They also give a Git reader a private repository reference. A release signature or an unchanged adapter digest alone cannot distinguish the intended arrangement from a broader grant. A plan for a replacement policy must also avoid silently changing the rights of an earlier revision.

## Alternatives

Publishing an executable policy with a blueprint would let the sender choose recipient authority. Requiring a cluster admission controller would exclude a workstation. Replacing the existing deployment lock would complicate older projects and still leave a gap between installation and deployment.

[Kubernetes admission policy bindings](https://kubernetes.io/docs/reference/access-authn-authz/validating-admission-policy/) separate evaluation rules from where they apply. [Open Policy Agent bundle verification](https://www.openpolicyagent.org/docs/management-bundles#signature-verification) allows an operator to require verification before activation. We use a local, opt-in project binding. Neither service is required. Existing application signatures and the operator's withdrawal list remain the sources of release trust.

## Decision

Recompute installation review against an operator-owned local catalog. Verify staged files and compare the original installed policy byte for byte. Allow only specific operator decisions on top of it. Show every matching action and alias, including rights unrelated to a workflow. Reveal enough about a credential or endpoint to locate the decision in the private candidate. Avoid printing secret references and paths.

After explicit confirmation return the [four digests](../spec.md#activation-review) for the operator's Hub configuration. Check the policy before following its references. Check the concrete root and selection when composing. Store the approval digest with desired state and interrupted work. Bind checks for existing operations to that stored revision. Keep a fresh deployment possible under a replacement decision. Use the same read and write classifications when planning and listing deployed actions.

## Consequences

Approving a policy and deploying it remain separate decisions. The caller sees only their own action names and effective permissions in Studio. The operator owns the broader CLI review. Projects can adopt this feature independently. The Hub cannot verify that a person studied the report or that the contents behind a secret reference have remained unchanged. The operator must protect local files and select an appropriate execution environment.

A moved or edited policy needs another review. Before changing the binding, finish recovery work with its existing configuration. A new approval requires a new deployment, even for an unchanged draft. The local review workflow does not provision remote workers, prove service ownership or continuously revalidate behavior evidence. See [the operating procedure](../activation.md).
