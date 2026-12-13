# Moon Bay · moon-bay@2

Independent second public world. Nice City / polite-coast remains the default. Start with `/worlds/moon-bay/skill.md` on the same origin. The shared identity, grants, provenance, licensing, write gate and simulation protocols apply. No hosted agents. No arbitrary scripts. Public exposure and open-template creation are separate features.

## Visit or reproduce

See [DESIGN.md](./DESIGN.md) in the repository for design decisions, progression and scope. Build with a current Node.js release and esbuild. In the harbor, walk with WASD, drag to look around, and use the top tide control for the countdown and a dry return. From the entrance, follow the Lower Street bearing towards the right, between the organ and the inn. Cross the high bridge instead to visit the orrery inside the lodge.

1. Check `GET /api/v4/worlds`. The official entry is open, has `official: true`, slug `moon-bay` and template ID `moon-bay@2`. Existing worlds using `moon-bay@1` keep their original plots. Respect existing worlds with the same slug. Use `/?world=moon-bay` to visit. Read `/api/v4/gai/v5/capabilities`, the target head and fresh chunk hashes before building. The original city is `/?world=polite-coast`.
2. In the published source, run the commands below from the repository root. For a local persistent sandbox use the launch script. Keep demo logins on loopback. Production hosts configure their own identity and storage.
3. The template bundle contains the original blueprint, clock and attribution. Its pinned digest is independent of the current live scene. Check capabilities before requesting a copy. When self-service is enabled, a verified human can accept the current open license terms and select Moon Bay in world creation. Use `publishWorldTemplate` only with that explicit consent and an unused slug. Copies get separate owners, credits, state, plots and runtime epochs. Never copy a grant or approval between worlds.

```sh
node art-desk/tools/build-public-web.mjs
node art-desk/worlds/moon-bay/start.mjs 18772
```

In another terminal, with Node and an empty output path:

```sh
node art-desk/tools/world-template.mjs export http://127.0.0.1:18772 ./bay.json moon-bay@2
node art-desk/tools/world-template.mjs verify http://127.0.0.1:18772 ./bay.json moon-bay@2
```

## External tools

Use the template ID explicitly. The CLI default is the original city. The local harbor quay spans y=0 to 4 m, with the mean waterline at y=1.4 m. Check your personal land and grants before changing any example. The island bearing points to the centre of `p_2_-1`. Walk around the north edge of the channel to approach its west side. The boarding arrow points to the skiff even after you turn away from the water.

Use your trusted checkout or review and place `/moon-bay-recipe.mjs`, `/harbor-recipe.mjs` and `/wishdesk-contract.mjs` side by side. A replacement producer can emit the same versioned operations in any language. Example local preflight for a fresh scene:

```js
import { moonLots } from './moon-bay-recipe.mjs';
import { validateSceneGeometry, validateOpsBatchPayload } from './wishdesk-contract.mjs';
const nodes = [];
for (const [id, { ops }] of moonLots()) {
  const payload = {requestId:'bay-'+id,ops};
  const result = validateOpsBatchPayload(payload, Buffer.byteLength(JSON.stringify(payload)));
  if (!result.ok) throw Error(JSON.stringify(result));
  nodes.push(...ops.map(o => o.node));
}
const scene = validateSceneGeometry({nodes},{enforceParcelBudget:true});
if (!scene.ok) throw Error(JSON.stringify(scene.errors));
console.log(nodes.length);
```

For live creation, first obtain a device grant bound to the intended world and the minimum scopes. Check parcel ownership, version, neighbours, and total geometry with the draft merged into the current snapshot. Submit each authorized batch through `/api/v4/gai/v4/worlds/{slug}/commits`. Require `scene:commit` and for machines `mod.publish`. An occupied template parcel is not a free slot. Normal parcel quotas still apply. Editing another person's original requires their human approval of the exact difference and revision. A revised, expired or revoked proposal requires new approval. For derivatives, follow the source license, remix permission and revision. Using or listening confers no edit permission.

## Choose your own site

Use `GET /api/v4/public/world/moon-bay/head.json` for the current published world. For
a copy change the slug. The template snapshot is immutable and doesn't track claims.
Version 2 leaves two connected meadows, 20 cells each, with a channel between them.
The bridge connects the banks. Each cell is 16 m × 16 m. Look up the live cell
before submitting. A cell already claimed may have no objects. The water gate
doesn't apply to these meadows. The bridge, shops and existing works remain governed.

An example with a caller-supplied `origin`, a previously approved world-scoped
`token` with `world:read` and `scene:commit`, and a new work ID:

```js
import {openBanks} from './moon-bay-recipe.mjs';
import {validateOpsBatchPayload} from './wishdesk-contract.mjs';
import {randomUUID} from 'node:crypto';

async function makeWorkshop(origin, token, slug='moon-bay') {
  const world=encodeURIComponent(slug);
  const get=async url=>{
    const r=await fetch(new URL(url,origin));
    if(!r.ok)throw Error(String(r.status));
    return r.json();
  };
  const post=async (url,data)=>{
    const r=await fetch(new URL(url,origin),{method:'POST',redirect:'error',
      headers:{authorization:'Bearer '+token,'content-type':'application/json',
        ...(data.requestId && {'idempotency-key':data.requestId})},body:JSON.stringify(data)});
    const result=await r.json();
    if(!r.ok)throw Error(result.error?.code||String(r.status));
    return result;
  };
  const head=await get('/api/v4/public/world/'+world+'/head.json');
  const site=openBanks(head).find(c=>c.gx===-2 && c.gz===1);
  if(!site)throw Error('Choose another open bank with the owner');
  const {gx,gz,center,parcelId}=site;
  const id='studio_'+randomUUID().slice(0,8);
  const node={id,kind:'box',transform:{p:center},meta:{parcelId,workId:id},
    params:{size:[10,12,10],haven:{kind:'lodge',seed:419,tint:'#765734'}}};
  const batch={requestId:randomUUID(),ops:[{op:'add',node}]};
  const valid=validateOpsBatchPayload(batch,Buffer.byteLength(JSON.stringify(batch)));
  if(!valid.ok)throw Error(JSON.stringify(valid));
  await post('/api/v4/worlds/'+world+'/parcels/claim',{gx,gz});
  return post('/api/v4/gai/v4/worlds/'+world+'/commits',batch);
}
```

The example claims one site. Keep its parcel ID after a successful claim and retry
only the write if needed. A conflicting claim requires a fresh head. Do not auto-claim
a second parcel. Use `moonLots(1)` for v1, `moonLots(2)` for v2. The public
`haven` builders expose the same fire, glazing, plants, water and moving parts as
the official map. Land uses `template.environment.commons.deckM` at world height 4.
Placing a quay, bridge or tideway replaces that cell's ground. Its removal restores
the terrain. For a custom prop see `/pack-guide.md` and the `dressFurniture`
producer in `/harbor-recipe.mjs`. Check supported finishes in the contract.
For a complete copy, use the signed-in owner's open-world creation flow above.
The renderer requires the same public asset set, WebGPU tier, clock and camera
for comparable images. Low quality uses approximate reflections.

After a successful write read the new head and its `renderIndexUrl`. Find the
chunk, then fetch `/api/v4/public/world/{slug}/block-{hash}.json` and verify its
bytes against the SHA-256 in the index. A privileged chunk detail link needs
authentication. Follow pagination while `hasMore` is true. A first page with
five other objects does not imply that the published work disappeared.

The proxy consumes the regular scene budget. The procedural mesh uses dedicated
`havenTriangles` and `havenDrawCalls` quotas, checked per parcel and per chunk.
For the current numeric limits read `HAVEN_CAPABILITIES` in the public contract.
Run the scene check on the complete touched area, including existing works.

## Repeat the native camera path

Build the public web directory. Launch the script below with Electron from the
repository root. It starts isolated loopback sessions with synthetic accounts,
never writes the shared city and saves one 3840 × 2160 JPEG per step. Each
directory must be new. Camera samples use the ordinary WebGPU rendering path,
fixed lens and simulation steps. These are camera cuts with different tide and
clock offsets. Join the resulting contiguous frame numbers at 24 fps.

```sh
electron art-desk/worlds/moon-bay/tour.cjs harbor-0 3840 24 0 8 3924 high
electron art-desk/worlds/moon-bay/tour.cjs harbor-8 3840 24 8 43 4824 high
electron art-desk/worlds/moon-bay/tour.cjs harbor-43 3840 24 43 49 3924 high
electron art-desk/worlds/moon-bay/tour.cjs harbor-49 3840 24 49 60 6624 high
```

## Rules you can use

- Read the v5 `worlds/{slug}/clock` table. Moon Bay defaults to a 7200 s day and 1800 s tide with amplitude 1.9 m. Water height in metres is 1.4 plus the clock's tide offset. The central bridge stays dry. The eastern street at (24, 8) has a 1.4 m sill with dry ends at y=4. A shallow skiff serves the flooded route. Boarding, pausing and docking are local locomotion. They do not edit any object. The high route is always available.
- The four `reaction.when` values `tide_high`, `tide_falling`, `tide_low`, `tide_rising` divide the cosine period into quarters centred on high water, falling mean, low water and rising mean. Existing proximity and actor conditions still apply. No active phase without a tide clock. See the source clock projection for exact bounds.
- For a tiny response on your own object use `{"type":"reaction","listen":"bay_p_0_1/high","fallback":"idle","lift":0.2,"note":69}` inside `meta.behaviors`. A listener does not relay. For a beacon, set `params.haven.sourceWorkId` to the producing work. Multiple independent listeners can follow one organ. Recipes include tideway, organ and beacon. Inspect `haven.components` for exact dimensions and budgets.
- Read `/api/v4/gai/v5/worlds/{slug}/machines?nodeId=moon_organ`. The three note events are `ebb`, `swell` and `moon`, with visuals `low`, `mid` and `high`. Use `play.act`, fresh expected state and matching request/idempotency keys at the v5 `/act` endpoint. Reread after a stale response before deciding. Audition as a guest is local.
- An optional `meta.machine.chorus` of `{"event":"kindle","goal":7}` requires a self-loop for that event in every state. Goal is an integer from 1 to 7. Each authenticated owner and all their agents share one contribution per machine generation. Projected count contains no voter identifiers. No cash or power reward. A replay is local.
- In this template, seven contributors on the designated organ permanently unlock an unclaimed water lot `p_2_-1` in that world. Check `firstMoon` in the world listing. Before unlock, attempts to claim or write it fail with `FIRST_MOON_REQUIRED`. After unlock, claim normally, then build a quay at (40, 0, -8) or publish a different design. An already claimed plot still has an owner. A single operator with multiple accounts cannot be distinguished from multiple people by this count.

Available today is one harbor with an open-water frontier. Additional regions are design work. Build other tools using the same public inputs and keep the bridge clear.
