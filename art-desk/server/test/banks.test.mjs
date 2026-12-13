import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bankCells} from '../../src/haven/water-survey.js';
import {harborCommons,openBanks,moonLots} from '../../worlds/moon-bay/recipe.mjs';

test('two continuous shores leave the tide gate and the western shipping lane clear',()=>{
  const commons=harborCommons(),lots=moonLots();
  const head={claimedParcels:[...lots.keys()],template:{environment:{commons}}};
  const cells=openBanks(head);
  assert.equal(cells.length,40);
  const free=new Set(cells.map(p=>p.parcelId));
  assert.equal(free.size,40);
  // The permanent high bridge connects the two banks over navigable water.
  for(const side of [-1,1]){
    const stack=[cells.find(c=>c.gx===-2 && c.gz===side)];
    while(stack.length){
      const {gx,gz,parcelId}=stack.pop();
      if(!free.delete(parcelId))continue;
      stack.push(...cells.filter(p=>Math.abs(p.gx-gx)+Math.abs(p.gz-gz)===1));
    }
    assert.equal(free.size,side===-1?20:0);
  }
  for(const {gx,gz} of cells)assert(!(gz===0 && gx<=-2 || gx===2 && gz===-1));
  assert.deepEqual(openBanks({template:head.template}),[]);
});

test('authored surfaces replace only their own bank, other objects keep it walkable',()=>{
  const commons=harborCommons();
  for(const kind of ['quay','tideway','bridge','house','garden']){
    const node={group:{visible:true},json:{params:{haven:{kind}},transform:{p:[-24,0,24]}}};
    const runtime={nodes:new Map([['first',node]])};
    const replace=['quay','tideway','bridge'].includes(kind);
    const active=bankCells(commons,runtime);
    assert.equal(active.length,40-Number(replace));
    assert.equal(active.some(c=>c.gx===-2&&c.gz===1),!replace);
    runtime.nodes.clear();
    assert.equal(bankCells(commons,runtime).length,40);
    assert.equal(bankCells(undefined,runtime).length,0);
  }
});
