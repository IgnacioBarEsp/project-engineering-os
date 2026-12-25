# Change workflow

```text
request -> four facts -> change -> tests -> clean review -> closing check -> archive -> pull request
```

A fix of up to 80 lines that does not touch data, access or money needs no change: do it directly.

## Before writing the specs

Four facts are enough: what the person asked for, the scope, the criteria and what is excluded. Write them in
`openspec/changes/<id>/proposal.md` as `## Pedido`, `## Alcance`, `## Criterios` and `## Qué no`, or in a GitHub
issue with the same headings. Neither a remote nor GitHub is required. If the specs already have scenarios, they
are the criteria: do not repeat them under `## Criterios`.

```bash
npm run sdd:ready:propose -- --change <id>
npm run sdd:ready:propose -- --issue <number>
```

It fails when a fact is missing or still holds template text, or when any text of the change or the issue contains
a literal credential. With an issue, it also checks that the issue is open. Issues with the former 16-field block
remain valid; a cost, license or intervention marked `pending` there stops the proposal until a person decides.

## The change

| File | When |
| --- | --- |
| `proposal.md` | Always. |
| `specs/<capability>/spec.md` | Always. SHALL, WHEN and THEN; one scenario or more per request, each citing its test. |
| `tasks.md` | Always. Small steps, marked only when done. |
| `design.md` | Only if the change touches data, access or money, judging by the path names, or a decision needs explaining: what can go wrong and how to undo it. |

## Closing

Close the change before archiving it, and before merging it if you work on a branch:

```bash
npm run sdd:ready:archive -- --change <id>
```

The report says what it compared with: where the branch left the main branch or, on the main branch, the commit
before the proposal. There, commit the work first.

It is read-only apart from what your own scripts write. It requires:

- [the change gate](https://github.com/IgnacioBarEsp/project-engineering-os/blob/main/docs/CLI_GUIDE.md#compuerta-de-cambios):
  every request reaches a scenario, every new or changed scenario cites a test that exists and runs, and
  `typecheck`, `lint`, `test` and `build` pass, as well as the `test` of each subfolder with its own
  `package.json` where something changed or a cited test lives;
- no change in a path that any open change forbids. Undo it, or ask the person and, only with their yes, keep that
  `No tocar` line and add the path to `## Alcance`;
- a change that OpenSpec accepts in strict mode and can archive, with no pending tasks. In a modified requirement,
  copy the published scenarios with the same title, without adding `(P1)`: OpenSpec tells them apart by it;
- `design.md` when a path in the diff belongs to data, access or money. Add your own paths to `sensible` in
  `.project-os/gate.json`. The owner may list in `noSensible` a path whose name misleads; do not add it on your own;
- no literal credential in the texts of the change;
- no open Blocker or Major recorded by the change, if debt control is configured. Record a real finding with
  `node .project-constructor/project-os.mjs debt capture`; there is nothing to declare when there is none.

A declaration does not count as evidence. A test marked `manual` does, because nobody else can check it, and it
leaves a `WARN`. So does a request that was changed or discarded, a test that was removed, a check script that
changed or a path that stopped being sensitive, once committed; before the commit it blocks. A request that
disappears always blocks: restore its line and, if it is no longer wanted, mark it `(descartado: reason)`. A `WARN`
does not block, but read it.
`--run-local` also runs `sync --check`, `opsx-check` and `doctor`.

A change opened with the former files closes the same way: add `## Pedido` and `## Alcance` to `proposal.md`,
and to each new scenario its request, as `(P1)`, and one `PRUEBA` line. The former files are ignored.

If the change touches a published spec that has no `## Purpose`, write it before archiving: OpenSpec refuses to archive
over it. Then archive with the local OpenSpec. Without `--yes` it asks a question and stops when there is no terminal:

```bash
node .project-constructor/openspec.mjs archive <id> --yes
```

If the change created a capability, its spec keeps a placeholder: write one or two sentences under `## Purpose` in
`openspec/specs/<capability>/spec.md`. `npm run project-os:check` fails until you do.
