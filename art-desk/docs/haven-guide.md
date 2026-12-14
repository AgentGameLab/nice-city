# Nice City · nc-haven/1

For tidal streets, cooperative pipe organs and beacons, see the [second map project](../worlds/moon-bay/README.md) or request `/moon-bay-guide.md` on the host. The published recipe is `/moon-bay-recipe.mjs`. The source of sizes and limits is `HAVEN_CAPABILITIES.components`.

Read `GET /api/v4/gai/v5/capabilities` on the same trusted origin as `/skill.md`.
Use this recipe only when `haven.format` is `nc-haven/1`. The server publishes
`haven.components[kind]` with the reference size in metres, triangle ceiling
and estimated draw calls. The same table is available from the authenticated
`/api/v4/gai/v4/worlds/{slug}/primitives/box` endpoint. Old clients see box
proxies. Preserve unknown parameters when reading and use a compatible client
to edit. A generator can be replaced by any tool emitting the JSON below.

## Reproduce a complete waterfront

The [reference producer](/harbor-recipe.mjs) imports only the public
[contract](/wishdesk-contract.mjs). Review both files locally, then save
them side by side. This produces editable operations without network access.

```sh
node --input-type=module -e "import {harborLots} from './harbor-recipe.mjs'; console.log(JSON.stringify({ops:harborLots().get('p_0_-1').ops}))" > workshop.json
```

Call `harborLots()` for a Map keyed by parcel ID. Each value contains grid
coordinates and an independent `ops` array. Compose your own materials, arrays
and state transitions in a different tool by using the same JSON shapes. Check
the combined scene as well as each individual plot. Reuse only available lots.
The disposable loopback preview uses test identities to exercise separate
ownership. On a shared server use only your own approved scopes and parcels.
The complete local source distribution includes an optional replay.

```sh
node art-desk/tools/build-public-web.mjs
node art-desk/tools/harbor-preview.mjs 18771
```

Use the printed URL. This starts a new in-memory world each time. Choosing
`?world=lumen-bay&basin=sound` opts into the atmosphere and water of the
named basin marker. Substitute your own world and marker IDs. Place the
marker on a quay with a free arrival point 1.6 m right and 3 m forward on
the local +Z side. The nominal waterline is 2.6 m below the marker.
Quays with seeds 4–6 have a recessed +Z bank, 7–9 the opposite bank.
At a bridge joint align the quay's 4 m top with the two ends of the span.
W/S walk, A/D turn, drag to look, Shift accelerates, V switches view.
The relic recognises `seed`, `sun`, `rain`, `gold` and `blue` visuals from
the server for its own work. Change the state machine independently of its mesh.

To record a camera path on a local client call
`window.artDesk.exposeFrame(eye, aim, verticalFovDegrees, deltaSeconds, fStop)`
once per frame. Use metre triples for eye and aim, a step in [0, 0.1], and
an optional aperture of at least 1 for lens blur on high quality.
Call `window.artDesk.releaseLens()` in a finally block. The camera does not
move the player or advance authoritative actions. World permissions apply.

## Build two editable parts offline

Download [the contract](/wishdesk-contract.mjs) and [the CLI](/wishdesk-connect.mjs)
into a new directory. Inspect them before running locally. Save this example
as `haven.json`. It assumes an empty test parcel at ground height zero.

```json
{"ops":[
  {"op":"add","node":{
    "id":"harbor_lodge","kind":"box","transform":{"p":[8,0,7],"r":[0,0,0],"s":[1,1,1]},
    "params":{"size":[10,12,10],"haven":{"kind":"lodge","seed":4931,"tint":"#996638"}},
    "meta":{"workId":"harbor","parcelId":"p_0_0"}
  }},
  {"op":"add","node":{
    "id":"harbor_relic","kind":"box","transform":{"p":[10,0,14]},
    "params":{"size":[1.5,2,1.5],"haven":{"kind":"relic","seed":21,"tint":"#dfa45e"}},
    "meta":{"workId":"harbor","parcelId":"p_0_0","behaviors":[
      {"type":"reaction","when":"near","radius":2.5,"lift":0.2,"note":60}
    ]}
  }}
]}
```

```sh
node wishdesk-connect.mjs preflight --ops-file haven.json --parcel p_0_0
```

The standalone API provides `inspectHaven(params)`, `inspectHavenNode(node)`
and `validateSceneGeometry({nodes},{enforceParcelBudget:true})`. The last
checks the supplied snapshot. In `stats.parcels` and `stats.chunks` compare
`havenTriangles` and `havenDrawCalls` to `haven.parcel` and `haven.chunk`.
Each node also consumes the regular box proxy allowance, plus any behaviors
and lights. Lowering the size or switching viewing quality cannot reduce its
budget. The server checks cumulative use across all submissions.

Read component costs from the current capabilities response before planning a
parcel. Detailed furniture, hulls, quays and facade fittings are included in the
component cost. Every author gets the same mesh, scanned finishes, window light
and water response for the same seed, scale, tint, environment and quality tier.
No external shader, privileged author ID or capture mode is required.

## Placement and compatibility

- Use root nodes with stable IDs and a common work ID on one parcel. Position
  `p` is the bottom centre, Y up. Optional `r` uses degrees about Y only,
  `s` must be unit scale. Use `size` for independent width, height and depth,
  each between `minScale` and `maxScale` times its reference value.
- The entire rotated footprint must stay within the named 16 m square.
  Touching the edge is allowed. A rotating behavior reserves its sweep.
  Move the example to another cell by translating both nodes by multiples
  of 16 m and changing both parcel IDs. Use a separate work for each plot.
- `seed` is a nonnegative safe integer. `tint` is six hexadecimal sRGB digits
  following `#`. The recipe uses only built-in resources. Additional keys,
  pack, finish, motion overrides, imported meshes, material URLs, credentials
  and custom scripts have no place in this recipe. The basin marker does not
  grant permission to change another visitor's environment.
- Static grips and item slots use the [standard authoring scopes](/creator-guide.md).
  Use a separate, eligible portable node for items that players can hold or wear.
  The example reaction runs locally. Use [shared controls](/creator-guide.md#shared-controls)
  for persistent state.

## Publish and check ownership

Follow [device pairing and parcel setup](/creator-guide.md). In an open world
claim an available parcel first. Use the world's actual elevation and check
walkways in the player client. With the world and credentials set as in the
guide, inspect the parcel and the preview before making an authorized commit.

```sh
node wishdesk-connect.mjs inspect --parcel p_0_0
node wishdesk-connect.mjs preflight --online --parcel p_0_0 --ops-file haven.json --request-id harbor-v1 --out base.json
node wishdesk-connect.mjs commit --ops-file haven.json --base-vector-file base.json --request-id harbor-v1
node wishdesk-connect.mjs verify --guest --url "$origin" --parcel p_0_0 --ops-file haven.json --rev "$publishedRev"
```

Set `publishedRev` to the receipt's world version. Record the capability format,
node IDs, submitted recipe, request ID, commit ID, work `subjectRev` and block
hashes from `/api/v4/public/world/{slug}/render-{publishedRev}.json`. Use the
authenticated chunk view for editable data. A guest block contains the display
projection, including the validated recipe at item index 7. Walk up to the
relic, leave its radius, and verify that the authored geometry remains in place.

For a second author, save this exact change as `diff.json`. The patch replaces
the complete nested recipe and retains the size and other node fields.

```json
{"ops":[{"op":"patch","id":"harbor_relic","patch":{"params":{
  "haven":{"kind":"relic","seed":22,"tint":"#47888b"}
}}}]}
```

Use the [collaboration workflow](/creator-guide.md) with the current work
revision. Supply `baseSubjectRev` in the proposal or pass the observed integer
to `comment --kind collab_request --work harbor --diff-file diff.json --body "Update relic tint and seed" --base-subject-rev "$subjectRev"`.
Only the original human owner may approve the exact proposal.
Re-read and resubmit after conflicts, revocation, edits or expiry. Keep
the request ID on an uncertain retry. Use a new ID for a changed request.
Using a control confers no editing rights. Copying someone else's work needs
their explicit `allowRemix`, a current `sourceRev` and an authorized target.
The service preserves attribution and lineage. Derived works default to
no further remix permission. Never infer a license from the visible recipe.

## Rejection checks

Change one field at a time in a local copy, then repeat offline preflight.

| Change | Expected code | Recovery |
| --- | --- | --- |
| Set the relic seed to −1 | HAVEN_SEED | Supply a safe nonnegative integer |
| Add `"triangles":1` inside haven | HAVEN_SCHEMA | Remove the extra key |
| Set tint to `#fff` | HAVEN_TINT | Supply all six digits |
| Set the lodge width to 1 | HAVEN_SIZE | Use the component's scale range |
| Move the lodge to `[1,0,7]` | HAVEN_BOUNDS | Centre or resize the footprint |
| Add two more lodges with fresh IDs | PARCEL_HAVEN_TRIANGLE_LIMIT_EXCEEDED | Reduce detail by removing components, then recheck both scopes |
