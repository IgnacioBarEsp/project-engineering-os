# Repository environment

This repository uses Project Engineering OS. Replace this file with the description of your project.

## Start here

- [Engineering operating guide](docs/engineering/README.md)
- [Bootstrap runbook](docs/engineering/RUNBOOK_BOOTSTRAP.md)
- [Manual intervention guide](docs/engineering/GUIA_MANUAL_USUARIO.md)
- [Prompt router: classify and record the route](docs/engineering/PROMPT_ROUTER_INICIO.md)
- [Prompt 00: prepare the environment](docs/engineering/PROMPT_00_BOOTSTRAP_ENTORNO.md)
- [Prompt 01: start discovery only after approval](docs/engineering/PROMPT_01_DISCOVERY_PROYECTO.md)
- [Agent instructions](AGENTS.md)

## Check the environment

The environment is ready when:

1. the constructor tests and `sync --check` pass;
2. the read-only doctor has no unexplained `FAIL`;
3. OpenSpec is installed locally at the exact locked version; and
4. repository and GitHub manual gates have recorded evidence.

Run:

```bash
npm ci
npm run project-os:sync:check
npm run project-os:doctor
npm run debt:check
node .project-constructor/project-os.mjs hooks
```

The last command is needed once per clone. From then on every commit is checked for code nobody asked for.

The doctor diagnoses. It never installs, repairs, authenticates, updates, reindexes, or starts services.
