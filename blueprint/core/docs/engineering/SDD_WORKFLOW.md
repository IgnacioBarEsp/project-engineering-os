# Change workflow

```text
request -> four facts -> change -> tests -> clean review -> closing check -> archive -> pull request
```

A fix of up to 80 lines that does not touch data, access or money needs no change: do it directly.

## Before writing the specs

Four facts are enough: what the person asked for, the scope, the criteria and what is excluded. Write them in
`openspec/changes/<id>/proposal.md` as `## Pedido`, `## Alcance`, `## Criterios` and `## Qué no`, or in a GitHub
issue with the same headings. Neither a remote nor GitHub is required.

```bash
npm run sdd:ready:propose -- --change <id>
npm run sdd:ready:propose -- --issue <number>
```

It fails when a fact is missing, still holds template text or contains a literal credential. With an issue, it
also checks that the issue is open. Issues with the former 16-field block remain valid.

## The change

| File | When |
| --- | --- |
| `proposal.md` | Always. |
| `specs/<capability>/spec.md` | Always. SHALL, WHEN and THEN; one scenario or more per request, each citing its test. |
| `tasks.md` | Always. Small steps, marked only when done. |
| `design.md` | Only if the change touches data, access or money, or a decision needs explaining: what can go wrong and how to undo it. |

## Closing

Close the change before merging it:

```bash
npm run sdd:ready:archive -- --change <id>
```

It is read-only apart from what your own scripts write. It requires:

- [the change gate](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/CLI_GUIDE.md#compuerta-de-cambios):
  every request reaches a scenario, every scenario cites a test that exists, and `typecheck`, `lint`, `test` and
  `build` pass;
- a change that OpenSpec accepts in strict mode, with no pending tasks;
- `design.md` when the diff touches data, access or money;
- no open Blocker or Major recorded by the change, if debt control is configured. Record a real finding with
  `project-os debt capture`; there is nothing to declare when there is none.

Nothing written by an author counts as evidence. A `WARN` does not block, but read it: it names what no machine
checked. `--run-local` also runs `sync --check`, `opsx-check` and `doctor`.

A change opened with the former files closes the same way: add `## Pedido` and `## Alcance` to `proposal.md`,
and to each scenario its request, as `(P1)`, and one `PRUEBA` line. The former files are ignored.

Then archive with the local OpenSpec: `node .project-constructor/openspec.mjs archive <id>`.
