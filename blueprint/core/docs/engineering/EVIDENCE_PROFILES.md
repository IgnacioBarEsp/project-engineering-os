# Evidence profiles

The machine-readable source is `.project-os/profiles.json`. Every profile declares automatic validations,
manual evidence, negative cases, rollback, objective `N/A` conditions, and a closure gate.

## Active by default

- `documentation`: required documents, links, two-hop findability, neutrality and drift review.
- `harness-tooling`: tests, deterministic sync/check, five-harness capability matrix, doctor JSON,
  idempotence and recovery.

## Active only after a decision

- `ui`
- `backend-api`
- `auth-security`
- `data-migration-sync`
- `ai`
- `infra-deploy`
- `library-cli`

An installed tool does not activate a profile. Activate one after discovery, when the project needs it:

```sh
npx project-os profile enable ui --target .
```

`profile disable` reverts it; `rollback` alone does not, because the profile stays declared. Neither installs dependencies nor edits `package.json`.

With `ui` active, `doctor` warns when `package.json` does not declare a script listed in the profile's
`projectScripts`. It never runs them; keep in that list only the scripts the project uses. The
other profiles have no automatic check, so `doctor` reports them as `SKIP`, never as `PASS`, and lists them
under the verdict.

Enabling `ui` also seeds `.project-os/web-check.mjs`, an optional project-owned check. List your routes in
`ROUTES` and run it with the address of your running site, for example
`node .project-os/web-check.mjs http://localhost:3000`. An address with a path checks only that path. Each line
shows the final URL and title: read them to confirm it checked the page you meant.

| Exit | Meaning |
|---|---|
| `1` | Horizontal overflow at 360 or 1280 px, a console error, or a serious or critical axe finding. |
| `2` | It could not check: no address, no answer, an empty page, or missing Playwright or axe. |
| `0` | None of the above. Clipped content and what axe could not decide are printed as notes. |

It does not test clicks, content that appears later, or pages behind a login. Playwright and axe are
dependencies of the project; when they are missing, it prints the install command.

It also saves a full-page screenshot per route and width in `.project-os/web-check/`, which Git ignores. Use
them for an optional cold read of a new screen, a landing page or a button label, not for color or spacing:

1. Give only the image to a reader without context: a person, or an agent started in an empty folder.
2. Ask what the page is for, what they would do next, and what they are unsure about.
3. Repeat with three separate readers who do not see each other's answers.
4. Compare the answers with what the issue asked for, and look first at the doubts they share.

It is a signal, never a gate. Do not send screenshots with real user data to an external service.

`N/A` is accepted only when a declared condition is true and the issue or pull request records the
justification. It cannot hide an applicable required check.

Signals tied to a particular framework, browser, design source, provider, data system or deployment
platform are conditional. They begin advisory when appropriate and become blocking only after a stable
baseline and explicit policy.
