## Context
The package gate imported lockfile traversal from the desktop build. Keep the platform-independent traversal in scripts and test against core manifests. Keep the protected aggregate job and its three core dependencies plus independent landing verification.
## Decisions
Retire desktop-only workflows, assets, requirements and tests. Preserve historical debt and archived changes. Point documentation at the verified npm release.
## Risks and rollback
Verify malformed dependencies still fail and CI does not depend on deleted jobs. Recover the previous tree from archive/companion-final-311c3e6, verified against 134 tracked app files. Restore by reviewed PR if required.

## Review
Independent review identified that the desktop job also checked the live landing source against historical measurements. Preserve that check in an isolated Playwright package and require it in the aggregate job. No publishing workflow changes.
