// Importable by a world server or a DCC exporter. The starter is plain editable data.
import { PACK_CAPABILITIES, inspectAssembly, validateSceneGeometry } from './wishdesk-contract.mjs';
export { PACK_CAPABILITIES, inspectAssembly };

export function tideClock() {
  const at = (x,y,z,yaw = 0) => ({ p:[x,y,z], yaw });
  const ring = (n, r, y) => Array.from({length:n}, (_, i) =>
    at(+((Math.sin(i*2*Math.PI/n)*r).toFixed(5)), y, +((Math.cos(i*2*Math.PI/n)*r).toFixed(5)), i*360/n));
  const turn = (slot, points, segments, copies=[at(0,0,0)]) => ({ form:'lathe', slot, points, segments, copies });
  const arc = (slot, points, radius, copies, segments=10) => ({ form:'rail', slot, points, radius, copies, segments });
  const curve = (steps, f) => Array.from({length:steps+1},(_,i)=>f(i/steps).map(x=>+x.toFixed(5)));
  return {
    size:[3.5,4.1,3.5], color:'#25898c',
    pack: {
      format: PACK_CAPABILITIES.format,
      materials: [
        { color:'#0e5057', metalness:0.24, roughness:0.27, clearcoat:0.65 },
        { color:'#e79b51', metalness:0.72, roughness:0.23 },
        { color:'#f5e5c9', roughness:0.34, clearcoat:0.28 },
        { color:'#ffb25e', roughness:0.32, emit:1.18 },
        { color:'#de5b45', metalness:0.14, roughness:0.28, clearcoat:0.62 },
      ],
      parts:[
        turn(0, [[0,0],[1.15,0],[1.24,0.05],[1.24,0.17],[1.2,0.22],[1.02,0.26],[0.96,0.43],
          [0.76,0.52],[0.4,0.57],[0.26,0.8],[0.22,1.5],[0.28,1.65],[0,1.67]], 72),
        turn(1, [[0.97,0.22],[1.15,0.22],[1.16,0.29],[1.12,0.33],[0.97,0.33]], 72),
        turn(2, [[0.18,1.48],[0.76,1.54],[1.24,1.74],[1.36,1.88],[1.34,1.93],[1.1,1.9],
          [0.64,1.71],[0,1.72]], 72),
        turn(1, [[1.26,1.84],[1.39,1.88],[1.39,1.94],[1.33,1.97],[1.28,1.92]], 72),
        turn(3, [[0,0],[0.044,0],[0.056,0.05],[0.048,0.15],[0.018,0.19],[0,0.19]], 8, ring(24,1.32,1.96)),
        turn(4, [[0,0],[0.15,0.015],[0.18,0.04],[0.13,0.09],[0.11,0.26],[0.09,0.29],[0,0.32]], 16, ring(8,0.84,1.15)),
        arc(1, curve(13, t=>[0,t*0.94,0.66+Math.sin(t*Math.PI)*0.19]),0.036,ring(8,0,0.5)),
        arc(1, curve(32, t=>[Math.sin(t*Math.PI*2)*0.88,Math.cos(t*Math.PI*2)*0.88,0]),0.032,
          [at(0,2.74,0),at(0,2.74,0,90)], 12),
        arc(0, curve(36, t=>[Math.sin(t*Math.PI*2),Math.sin(t*Math.PI*2)*0.28,Math.cos(t*Math.PI*2)]),
          0.058,[at(0,2.7,0)],12),
        turn(3,curve(16,t=>[Math.abs(Math.sin(t*Math.PI))*0.46,2.72-Math.cos(t*Math.PI)*0.46]),48),
        turn(1,[[0,3.47],[0.12,3.62],[0.11,3.7],[0.04,3.77],[0,4.04]],32),
        {form:'block',slot:1,size:[0.045,0.1,0.045],copies:ring(32,1,2.7)},
      ],
    },
  };
}

export function assemble(params, { workId, position, name = workId }) {
  if (!/^[a-zA-Z0-9_-]{1,48}$/.test(workId) || !Array.isArray(position) || position.length !== 3 || !position.every(Number.isFinite)) {
    throw Error('Expected work ID and x y z position');
  }
  const result = inspectAssembly(params);
  if (!result.ok) throw Error(result.code + ' at ' + result.path.join('.'));
  const [x,,z] = position;
  const node = { id: workId + '_body', name, kind:'box', params,
    transform:{p:position,r:[0,0,0],s:[1,1,1]}, meta:{workId, parcelId:'p_'+Math.floor(x/16)+'_'+Math.floor(z/16)} };
  const budget = validateSceneGeometry({ nodes:[node] }, { enforceParcelBudget:true });
  if (!budget.ok) throw Error(JSON.stringify(budget.errors));
  return { ops:[{ op:'add', node }] };
}

if (typeof process !== 'undefined' && process.argv[1]) {
  const { pathToFileURL } = await import('node:url');
  if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { writeFile, readFile } = await import('node:fs/promises');
    const [input, out, workId, ...coords] = process.argv.slice(2);
    if (!input || !out) throw Error('node wishdesk-pack.mjs demo|params.json output.json workId x y z');
    const params = input === 'demo' ? tideClock() : JSON.parse(await readFile(input,'utf8'));
    const draft = assemble(params,{ workId, position:coords.map(Number) });
    await writeFile(out, JSON.stringify(draft,null,2)+'\n', { flag:'wx',encoding:'utf8' });
    console.log(JSON.stringify({ ...inspectAssembly(params), parcelId:draft.ops[0].node.meta.parcelId }));
  }
}
