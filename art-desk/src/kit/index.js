import { createLibrary } from './pbr/library.js';
import { createForms } from './modeling/forms.js';
import { createHeroes } from './modeling/heroes.js';
import { createFormGraph } from './modeling/form-graph.js';
import { createEnvProbe } from './view/env-probe.js';
import { createView } from './view/views.js';

export function createKit({ THREE, mergeGeometries, size, onFallback, renderer, environment }) {
  const pbr = createLibrary(THREE, { size, onFallback });
  const forms = createForms(THREE, mergeGeometries);
  forms.graph = createFormGraph(THREE, forms);
  const envProbe = createEnvProbe(THREE);
  envProbe.configure(renderer, environment);
  const heroes = createHeroes(THREE, forms, pbr);
  return { pbr, forms, heroes, envProbe, createView: options => createView({ THREE, ...options }), selfTest: pbr.selfTest };
}
