## Outcome

Describe the observable result and link the originating issue, Project item, master plan, and OpenSpec
change.

## Scope and ownership

- Touched surfaces:
- Owners:
- Explicit non-goals:
- Dependency or compatibility impact:

## Evidence

- Automatic checks that actually ran:
- Manual evidence:
- Negative cases:
- Unexpected warnings or logs and classification:
- Active profile gate:

Do not treat skipped, cancelled, absent, or not-applicable evidence as passed.

## Safety

- [ ] No secret values are present.
- [ ] Cost and license decisions are recorded.
- [ ] Rollback and recovery were verified proportionally.
- [ ] External mutations and manual gates have attributable approval.

## SDD closure

- [ ] `npm run sdd:ready:archive -- --change <id>` passed and its warnings were read.
- [ ] A clean-context review left no open Blockers or Majors.
- [ ] The change was archived with the local OpenSpec.

## Rollback

State the exact trigger, command or version-control action, preserved data, verification, and owner.

## Exceptions

List reason, owner, approver, ISO expiration and recovery, or state `None`.
