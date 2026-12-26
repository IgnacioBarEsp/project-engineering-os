import assert from 'node:assert/strict';
import test from 'node:test';

import { containsLiteralSecret } from '../src/harness.mjs';

test('un literal de secreto es rechazado y una referencia de entorno se acepta', () => {
  // Assembled at run time so the public tree never carries a token-shaped literal.
  const tokenShaped = ['gh', 'p', '_', '0123456789abcdefghij'].join('');
  assert.equal(containsLiteralSecret({ secretEnvRefs: ['GITHUB_TOKEN'] }), false);
  assert.equal(containsLiteralSecret({ token: '${GITHUB_TOKEN}' }), false);
  assert.equal(containsLiteralSecret({ token: tokenShaped }), true);
  assert.equal(containsLiteralSecret({ note: `Authorization: Bearer ${tokenShaped}` }), true);
});

test('una variable en la forma de cualquier agente, o un número corto, no es una clave', () => {
  const key = ['abcd1234', 'efgh5678'].join('');
  const [accepted, rejected] = [[
    '--token=${GITHUB_TOKEN}', '--token=$GITHUB_TOKEN', '--token=env:GITHUB_TOKEN', '--token={env:GITHUB_TOKEN}', '--token=${env:GITHUB_TOKEN}',
    '--token=${GITHUB_TOKEN:-}', '--token="${GITHUB_TOKEN}"', '--api-key={file:~/clave.txt}', '--max-token=4000', '?access_token=${env:CLAVE}#inicio',
    ['--api-key', '${env:CLAVE}'], ['--token', '--verbose'], ['--token-file', 'clave.txt'], ['-e', 'GITHUB_TOKEN'], { bearer_token_env_var: 'GITHUB_TOKEN' },
  ], [
    `--token=${key}`, `--token="${key}"`, `--token=\${GITHUB_TOKEN:-${key}}`, `?access_token=${key}`, `?max_token=4000&access_token=${key}`, '--token=1234567890123',
    ['--api-key', key], ['--max-token', '4000', '--token', key], ['-e', `GITHUB_TOKEN=${key}`], { auth: { token: key } }, { bearer_token_env_var: key }, { token: 'GITHUB_TOKEN' },
  ]];
  assert.deepEqual(accepted.filter((value) => containsLiteralSecret(value)), []);
  assert.deepEqual(rejected.filter((value) => !containsLiteralSecret(value)), []);
});

test('un literal en mayúsculas no pasa como nombre de variable de entorno', () => {
  // Aceptar cualquier identificador en mayúsculas como referencia de entorno
  // dejaría pasar un secreto hexadecimal en un campo de credencial.
  for (const literal of ['ABCDEF0123456789', 'DEADBEEFCAFE1234', 'AAAA1111BBBB2222']) {
    assert.equal(containsLiteralSecret({ token: literal }), true, literal);
    assert.equal(containsLiteralSecret({ apiKey: literal }), true, literal);
  }
  // La excepción vive solo en secretEnvRefs, que solo lleva nombres de
  // variables.
  assert.equal(containsLiteralSecret({ secretEnvRefs: ['CONTEXT7_API_KEY'] }), false);
  assert.equal(containsLiteralSecret({ secretEnvRefs: ['no-es-una-variable'] }), true);
  assert.equal(containsLiteralSecret({ secretEnvRefs: [42] }), true);
});
