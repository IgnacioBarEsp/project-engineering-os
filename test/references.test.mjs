import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {project,CHANGE,PROPOSAL,expectPass} from './readiness/helpers.mjs';

test('warn only for missing proposal evidence',async()=>{
  const web=project();
  for(const [body,missing] of [['',true],['\n## Referencias\n<!-- blank -->',true],['\n## Referencias\nNo había notas útiles. Ver guía oficial.',false]]){
    web.write(CHANGE+'/proposal.md',PROPOSAL+body);
    const report=await web.propose({change:'carrito'});
    expectPass(report);
    assert.equal(report.results.some(x=>x.id==='entry.references'&&x.status==='WARN'),missing);
  }
});

test('same exploration order across agents',()=>{
  const read=f=>readFileSync(new URL('../blueprint/core/'+f,import.meta.url),'utf8');
  const agents=read('AGENTS.md');
  const order='Al abrir, tú y tus ayudantes consulten memoria y luego fuentes actuales. `## Referencias` en SDD_WORKFLOW.md.';
  assert.ok(agents.includes(order));
  assert.ok(JSON.parse(read('openspec/ownership.json')).managedBlocks[0].content.includes(order));
  assert.match(read('docs/engineering/SDD_WORKFLOW.md'),/tres a cinco/);
  assert.ok(Buffer.byteLength(agents)<=Number(5021));
});
