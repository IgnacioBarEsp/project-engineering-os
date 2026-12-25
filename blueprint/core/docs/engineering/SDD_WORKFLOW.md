# Change workflow

```text
request -> four facts -> change -> tests -> clean review -> closing check -> archive -> pull request
```

A fix of up to 80 lines without risk needs no change: do it directly, with its test. One more field saved where the others already were is not
risk. Risk is what reverting the code does not repair: deleting or reshaping stored data, sending people's data elsewhere,
accounts and permissions, payments, and any file the gate treats as sensitive.

## Before programming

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
| `tasks.md` | Only if the work has several steps. Mark each one when it is done. |
| `design.md` | Only with risk: what can go wrong and how to undo it. |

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
- `design.md` when the diff has a sensitive file. It only knows the name; the rest of the risk is on you. Add your
  own paths to `sensible` in `.project-os/gate.json`. Only the owner adds a misleading name to `noSensible`;
- no literal credential in the texts of the change;
- no open Blocker or Major recorded by the change, if debt control is configured. Record a real finding with
  `node .project-constructor/project-os.mjs debt capture`; there is nothing to declare when there is none.

A declaration does not count as evidence. A test marked `manual` does, because nobody else can check it, and it
leaves a `WARN`. So does a request that was changed or discarded, a test that was removed, a check script that
changed or a path that stopped being sensitive, once committed; before the commit it blocks. A request that
disappears always blocks: restore its line and, if it is no longer wanted, mark it `(descartado: reason)`. A `WARN`
does not block, but read it.
`--run-local` also runs `sync --check`, `opsx-check` and `doctor`.

If the change touches a published spec that has no `## Purpose`, write it before archiving: OpenSpec refuses to archive
over it. Then archive with the local OpenSpec. Without `--yes` it asks a question and stops when there is no terminal:

```bash
node .project-constructor/openspec.mjs archive <id> --yes
```

If the change created a capability, its spec keeps a placeholder: write one or two sentences under `## Purpose` in
`openspec/specs/<capability>/spec.md`. `npm run project-os:check` fails until you do.
