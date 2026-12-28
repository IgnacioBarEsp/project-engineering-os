import test from 'node:test';
import assert from 'node:assert/strict';
import { project, CHANGE, PROPOSAL, expectPass, expectFail } from './readiness/helpers.mjs';
import { runStatus } from '../src/status.mjs';
import { intake, scopeDigest } from '../src/intake.mjs';

const checklist = '# Arranque\n<!-- peos-intake:v1 -->\n- [x] Fuentes\n- [x] Intención\n- [x] Alcance\n- [ ] Prototipo\n- [ ] Datos y funciones\n';
const scope = '# Alcance v1\n## Entra\n- [dicho] Consultar el menú\n## Fuera\n- [dicho] Comprar\n';
const check = web => web.propose({ change: 'carrito' });

test('require a current agreement before proposing', async () => {
  const web = project();
  web.write(CHANGE + '/proposal.md', PROPOSAL);
  web.write('ARRANQUE.md', checklist);
  expectFail(await check(web), 'entry.intake');
  assert.match((await runStatus({targetRoot:web.root})).output, /Arranque.*Alcance/);
  web.write('ALCANCE.md',scope);
  const approval = text => '- 2026-12-01 | Alcance | v1 | aprobado | ' + scopeDigest(text);
  web.write('DECISIONES.md',approval(scope));
  await expectPass(await check(web));
  assert.match(intake(web.root).next,/Prototipo/);
  web.write('ALCANCE.md',scope.replace('menú','horario'));
  expectFail(await check(web),'entry.intake');
  const mixed = scope.replace('## Fuera', '- Sin procedencia\n## Fuera');
  web.write('ALCANCE.md',mixed);
  web.write('DECISIONES.md',approval(mixed));
  expectFail(await check(web),'entry.intake');
  const assumed = scope.replace('dicho','supuesto');
  web.write('ALCANCE.md',assumed);
  web.write('DECISIONES.md',approval(assumed));
  expectFail(await check(web),'entry.intake');
});

test('keep existing projects and dated skips usable', async () => {
  const web=project();
  web.write(CHANGE + '/proposal.md', PROPOSAL);
  for (const doc of [null,'# Agenda']) {
    if(doc) web.write('ARRANQUE.md',doc);
    assert.equal(intake(web.root).next,'');
    expectPass(await check(web));
  }
  web.write('ARRANQUE.md','x'.repeat(270000));
  expectPass(await check(web));
  web.write('DECISIONES.md','- 2026-12-01 | Alcance | v1 | omitido | Solo documentación');
  for(let i=0;i<5;i++){
    const lines=checklist.replaceAll('[ ]','[x]').split('\n');
    lines[2+i]=lines[2+i].replace('[x]','[ ]');
    web.write('ARRANQUE.md',lines.join('\n'));
    assert.ok(intake(web.root).next.includes(lines[2+i].slice(6)));
  }
  web.write('ARRANQUE.md',checklist.replaceAll('[ ]','[x]'));
  assert.equal(intake(web.root).next,'');
  expectPass(await check(web));
  web.write('ALCANCE.md',scope.replace('dicho','supuesto'));
  expectFail(await check(web),'entry.intake');
  web.write('ALCANCE.md','');
  web.write('DECISIONES.md','- 2026-02-31 | Alcance | v1 | omitido | Sin fecha real');
  expectFail(await check(web),'entry.intake');
});
