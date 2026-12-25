import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

// docs/companion keeps dated evidence of old versions; every other document tells the reader what to run now.
export async function versionedDocuments(root) {
  const docs = (await readdir(path.join(root, 'docs'), { recursive: true }))
    .map((name) => `docs/${name.replaceAll('\\', '/')}`)
    .filter((name) => name.endsWith('.md') && !name.startsWith('docs/companion/'));
  return Object.fromEntries(await Promise.all(['README.md', ...docs]
    .map(async (name) => [name, await readFile(path.join(root, name), 'utf8')])));
}

// Between releases a guide may name the version to come. An empty «Unreleased» means this commit is the release.
export function documentedVersionFailures(documents, current, changelog) {
  const preparing = /^## Unreleased\s+(?!## )\S/m.test(changelog);
  const newest = changelog.match(/^## (\d+\.\d+\.\d+) - /m)?.[1] ?? 'ninguna';
  const failures = newest === current ? [] : [`CHANGELOG.md: versión que encabeza el registro: ${newest}; package.json: ${current}`];
  for (const [file, text] of Object.entries(documents)) {
    for (const [mention, version] of text.matchAll(/(?<!npm (?:view|deprecate) )create-project-engineering-os@(\d+\.\d+\.\d+)/g)) {
      const upcoming = preparing && file !== 'README.md' && version.localeCompare(current, 'en', { numeric: true }) > 0;
      if (version !== current && !upcoming) failures.push(`${file}: ${mention} != ${current}`);
    }
  }
  return failures;
}
