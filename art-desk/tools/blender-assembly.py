"""Export a Blender view layer to editable nc-assembly/1 parameters.

Run in Blender's Python with --python-exit-code 1. See docs/blender-assembly.md.
Only geometry, constants and local transforms enter the output.
"""
import argparse
import itertools
import json
import math
from pathlib import Path
import subprocess
import sys

import bpy
from mathutils import Vector
from mathutils.geometry import interpolate_bezier


def check(ok, message):
    if not ok:
        raise ValueError(message)


def numbers(values):
    return [round(v, 6) or 0 for v in values]


def engine(p):
    return numbers((p.x, p.z, -p.y))


def color(rgb):
    def channel(v):
        check(0 <= v <= 1, "base color outside the linear sRGB gamut")
        return round(255 * (v * 12.92 if v <= .0031308 else 1.055 * v ** (1 / 2.4) - .055))
    return "#" + "".join(f"{channel(v):02x}" for v in rgb[:3])


def material(obj, index):
    mat = obj.material_slots[index].material if index < len(obj.material_slots) else None
    if mat is None:
        return {"color": "#e7e7e7", "roughness": .5}
    if not mat.node_tree:
        check(mat.diffuse_color[3] == 1, "transparent material")
        return {"color": color(mat.diffuse_color), "roughness": round(mat.roughness, 6),
                "metalness": round(mat.metallic, 6)}
    outputs = [n for n in mat.node_tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output]
    check(len(outputs) == 1, "one active Material Output required")
    output = outputs[0]
    links = output.inputs['Surface'].links
    check(len(links) == 1 and links[0].from_node.type == 'BSDF_PRINCIPLED'
          and not any(s.is_linked for s in output.inputs if s.name != 'Surface'),
          "use a direct Principled BSDF without volume or displacement")
    shader = links[0].from_node
    check(not shader.mute and not any(s.is_linked for s in shader.inputs),
          "linked shader inputs, textures and procedural materials require a constant replacement")

    def value(name):
        return shader.inputs[name].default_value

    check(value('Alpha') == 1 and not any(value(k) for k in (
        'Transmission Weight', 'Subsurface Weight', 'Sheen Weight', 'Anisotropic')),
        "transparency, transmission, subsurface, sheen and anisotropy are unsupported")
    base = color(value('Base Color'))
    if value('Coat Weight'):
        check(all(abs(v - 1) < 1e-5 for v in value('Coat Tint')[:3]),
              "tinted clearcoat requires a constant white tint")
    emit = value('Emission Strength')
    if emit and any(value('Emission Color')[:3]):
        check(color(value('Emission Color')) == base, "emission must match base color")
    else:
        emit = 0
    return {"color": base, "metalness": round(value('Metallic'), 6),
            "roughness": round(value('Roughness'), 6), "clearcoat": round(value('Coat Weight'), 6),
            "emit": round(emit, 6)}


def block(vertices, faces, eps):
    """Require all eight corners and a complete rectangular boundary on every side."""
    if len(vertices) != 8:
        return None
    bottom = min(v.z for v in vertices)
    low = [v for v in vertices if abs(v.z - bottom) <= eps]
    if len(low) != 4:
        return None
    center = sum(vertices, Vector()) / 8
    low.sort(key=lambda v: math.atan2(v.y - center.y, v.x - center.x))
    edge = low[1] - low[0]
    yaw = math.atan2(edge.y, edge.x)
    axes = (Vector((math.cos(yaw), math.sin(yaw), 0)), Vector((0, 0, 1)),
            Vector((math.sin(yaw), -math.cos(yaw), 0)))
    pts = [tuple((v - center).dot(a) for a in axes) for v in vertices]
    half = [max(p[k] for p in pts) for k in range(3)]
    if any(h <= eps for h in half) or any(
            abs(abs(p[k]) - half[k]) > eps for p in pts for k in range(3)):
        return None
    signs = [tuple(x > 0 for x in p) for p in pts]
    if len(set(signs)) != 8:
        return None
    sides = {}
    for face in faces:
        same = [(k, signs[face[0]][k]) for k in range(3)
                if all(signs[i][k] == signs[face[0]][k] for i in face)]
        if len(same) != 1 or len(face) not in (3, 4):
            return None
        if len(face) == 4 and any(sum(a != b for a, b in zip(signs[i], signs[j])) != 1
                                  for i, j in zip(face, face[1:] + face[:1])):
            return None
        sides.setdefault(same[0], []).append(set(face))
    if len(sides) != 6:
        return None
    for pieces in sides.values():
        if len(pieces) == 1 and len(pieces[0]) == 4:
            continue
        if len(pieces) != 2 or any(len(p) != 3 for p in pieces):
            return None
        common = pieces[0] & pieces[1]
        if len(common) != 2:
            return None
        a, b = common
        if sum(u != v for u, v in zip(signs[a], signs[b])) != 2:
            return None
    return {"form": "block", "size": numbers(2 * h for h in half)}, center, math.degrees(yaw)


def lathe(vertices, faces, eps):
    """Recover a connected, oriented profile from aligned, regular rings and caps."""
    cx, cy = (math.fsum(v[k] for v in vertices) / len(vertices) for k in (0, 1))
    origin = Vector((cx, cy, min(v.z for v in vertices)))
    profiles, groups, ring, angles = [], [], [], []
    for i, v in enumerate(vertices):
        x, y, h = v - origin
        r = math.hypot(x, y)
        index = next((i for i, (a, b) in enumerate(profiles)
                      if abs(r - a) <= eps and abs(h - b) <= eps), None)
        if index is None:
            index = len(profiles)
            check(index < 96, "not an upright cuboid or a lathe with at most 96 profile points")
            profiles.append((0 if r <= eps else r, h))
            groups.append([])
        ring.append(index)
        groups[index].append(i)
        angles.append(math.atan2(y, x))
    rim = next((ids for (r, _), ids in zip(profiles, groups) if r), [])
    n = len(rim)
    check(6 <= n <= 96, "mesh is not an upright block or a regular 6–96 sided lathe")
    step = math.tau / n
    phase = angles[rim[0]]
    spoke = [None] * len(vertices)
    for (r, _), ids in zip(profiles, groups):
        check(len(ids) == (n if r else 1), "rings have inconsistent vertex counts or duplicate poles")
        if not r:
            continue
        for i in ids:
            j = round((angles[i] - phase) / step)
            check(abs(angles[i] - phase - j * step) * r <= eps, "non-circular or twisted ring")
            spoke[i] = j % n
        check(len({spoke[i] for i in ids}) == n, "duplicate vertices on a lathe ring")

    strips = {}
    for face in faces:
        rings = {ring[i] for i in face}
        if len(rings) == 1:
            # A Blender ngon cylinder cap becomes the radial run to the axis.
            a = next(iter(rings))
            check(len(face) == n, "partial or triangulated planar cap")
            b = len(profiles)
            profiles.append((0, profiles[a][1]))
            direction = (spoke[face[1]] - spoke[face[0]]) % n
            check(direction in (1, n-1) and all((spoke[v] - spoke[u]) % n == direction
                  for u, v in zip(face, face[1:] + face[:1])), "self-crossing cap")
            strips[(a, b) if direction == 1 else (b, a)] = set(range(n))
            continue
        check(len(rings) == 2 and len(face) in (3, 4), "unsupported surface between rings")
        cols = {spoke[i] for i in face if spoke[i] is not None}
        check(len(cols) == 2, "lathe faces must join adjacent spokes")
        for u, v in zip(face, face[1:] + face[:1]):
            if ring[u] != ring[v]:
                continue
            a = ring[u]
            b = next(k for k in rings if k != a)
            direction = (spoke[v] - spoke[u]) % n
            check(direction in (1, n-1), "skipped lathe spoke")
            pair = (a, b) if direction == 1 else (b, a)
            key = (a, spoke[u] if direction == 1 else spoke[v])
            slots = strips.setdefault(pair, set())
            check(key not in slots, "overlapping lathe faces")
            slots.add(key)
    links, incoming = {}, set()
    for (a, b), covered in strips.items():
        check(len(covered) == n * sum(profiles[i][0] > 0 for i in (a, b)),
              "incomplete or inconsistently wound lathe strip")
        check(a not in links and b not in incoming, "branching lathe profile")
        links[a] = b
        incoming.add(b)
    start = next((i for i in links if i not in incoming), 0)
    current, order = start, [start]
    while current in links:
        current = links.pop(current)
        order.append(current)
    check(not links and len(set(order)) == len(profiles), "disconnected lathe profiles")
    return ({"form": "lathe", "segments": n, "points": [numbers(profiles[i]) for i in order]},
            origin, math.degrees(phase) + 90)


def mesh_part(obj, matrix):
    mesh = obj.data
    check(mesh.polygons and len(mesh.vertices) <= 96 * 96, "empty or excessively dense mesh")
    check(len({p.material_index for p in mesh.polygons}) == 1, "split faces by material into separate objects")
    vertices = [matrix @ v.co for v in mesh.vertices]
    faces = [list(p.vertices) for p in mesh.polygons]
    used = {i for face in faces for i in face}
    check(len(used) == len(vertices) and not any(e.is_loose for e in mesh.edges), "loose geometry")
    oriented = set()
    for face in faces:
        for pair in zip(face, face[1:] + face[:1]):
            check(pair not in oriented, "overlapping or inconsistently wound mesh faces")
            oriented.add(pair)
    eps = 1e-5
    part, origin, yaw = block(vertices, faces, eps) or lathe(vertices, faces, eps)
    yield part, origin, yaw, material(obj, mesh.polygons[0].material_index)


def rails(obj, matrix):
    data = obj.data
    check(not obj.modifiers and not data.shape_keys and data.splines, "apply curve edits to a plain path first")
    check(data.dimensions == '3D' and data.bevel_mode == 'ROUND' and data.bevel_depth > 0 and not data.extrude and not data.offset
          and not data.taper_object and not data.use_fill_caps and data.bevel_factor_start == 0
          and data.bevel_factor_end == 1, "need a round, uncapped bevel over the whole curve")
    axes = list(matrix.to_3x3().col)
    scale = axes[0].length
    check(scale and all(abs(axis.length / scale - 1) < 1e-5 for axis in axes)
          and all(abs(a.dot(b)) < scale * scale * 1e-5 for a, b in itertools.combinations(axes, 2)),
          "rail needs uniform object scale without shear")
    for spline in data.splines:
        check(spline.type in ('POLY', 'BEZIER'), "convert NURBS to Poly before export")
        bezier = spline.type == 'BEZIER'
        controls = list(spline.bezier_points if bezier else spline.points)
        check(len(controls) >= 2 and all(abs(p.radius - controls[0].radius) < 1e-6 for p in controls),
              "a rail requires two or more points with constant radius")
        if spline.use_cyclic_u:
            controls.append(controls[0])
        points = []
        if bezier:
            for a, b in zip(controls, controls[1:]):
                steps = 1 if a.handle_right_type == b.handle_left_type == 'VECTOR' else spline.resolution_u
                points.extend(interpolate_bezier(a.co, a.handle_right, b.handle_left, b.co, steps + 1)[:-1])
            points.append(controls[-1].co)
        else:
            points = [p.co.xyz for p in controls]
        origin = matrix @ points[0]
        radius = data.bevel_depth * controls[0].radius * scale
        yield ({"form": "rail", "segments": max(6, 4 + data.bevel_resolution * 2),
                "radius": round(radius, 6), "points": [engine(matrix @ p - origin) for p in points]},
               origin, 0, material(obj, spline.material_index))


def bounds(part, copy):
    """Mirror the receiver's conservative rotated box, including rail end padding."""
    if part["form"] == "block":
        box = [(-v / 2, v / 2) for v in part["size"]]
    elif part["form"] == "rail":
        r = part["radius"]
        box = [(min(v) - r, max(v) + r) for v in zip(*part["points"])]
    else:
        radii, heights = zip(*part["points"])
        r = max(radii)
        box = [(-r, r), (min(heights), max(heights)), (-r, r)]
    yaw = math.radians(copy.get("yaw", 0))
    s, c = math.sin(yaw), math.cos(yaw)
    a, b, d = copy["p"]
    for x, y, z in itertools.product(*box):
        yield (a + x*c + z*s, b + y, d + z*c - x*s)


def export_params(selected=False):
    scene = bpy.context.scene
    unit = scene.unit_settings.scale_length if scene.unit_settings.system != 'NONE' else 1
    parts, materials, errors = {}, [], []
    paths, bevels = set(), set()
    for instance in bpy.context.evaluated_depsgraph_get().object_instances:
        obj = instance.object
        root = instance.parent if instance.is_instance else obj
        if selected and not root.original.select_get():
            continue
        if obj.type in ('EMPTY', 'LIGHT', 'CAMERA', 'ARMATURE', 'LIGHT_PROBE', 'SPEAKER'):
            continue
        if not instance.show_self:
            continue
        # Blender 5.1 exposes the path and its generated bevel mesh separately.
        # The authored path owns the tube. Counting both duplicates every rail.
        if obj.original.type == 'CURVE':
            path_id = (obj.original.name_full, tuple(tuple(row) for row in instance.matrix_world))
            if obj.type == 'MESH':
                bevels.add(path_id)
                continue
            paths.add(path_id)
        matrix = instance.matrix_world.copy()
        for i in range(3):
            matrix[i] *= unit
        try:
            check(obj.type in ('MESH', 'CURVE'), f"unsupported object type {obj.type}")
            items = rails(obj, matrix) if obj.type == 'CURVE' else mesh_part(obj, matrix)
            for part, origin, yaw, mat in items:
                if mat not in materials:
                    materials.append(mat)
                part["slot"] = materials.index(mat)
                key = json.dumps(part, sort_keys=True, allow_nan=False)
                entry = parts.setdefault(key, {**part, "copies": []})
                copy = {"p": engine(origin)}
                if round(yaw, 5):
                    copy["yaw"] = round(yaw, 5)
                entry["copies"].append(copy)
        except ValueError as exc:
            errors.append(f"{obj.name}: {exc}")
    errors.extend(f"{name}: generated bevel without an accessible curve path" for name, _ in bevels - paths)
    check(not errors, "Unsupported geometry:\n" + "\n".join(errors))
    check(parts, "No supported visible geometry in this view layer")
    parts = list(parts.values())
    corners = [corner for part in parts for copy in part["copies"] for corner in bounds(part, copy)]
    spans = [(min(v), max(v)) for v in zip(*corners)]
    anchor = [lo if k == 1 else (lo + hi) / 2 for k, (lo, hi) in enumerate(spans)]
    for part in parts:
        for copy in part["copies"]:
            copy["p"] = numbers(v - a for v, a in zip(copy["p"], anchor))
    size = numbers(max(.02, hi - lo) for lo, hi in spans)
    return {"size": size, "color": materials[0]["color"],
            "pack": {"format": "nc-assembly/1", "materials": materials, "parts": parts}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path, help="New params.json file")
    parser.add_argument('--selected', action='store_true', help="Limit export to selected objects and instances")
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    params = export_params(args.selected)
    payload = json.dumps(params, indent=2, allow_nan=False) + "\n"
    contract = Path(__file__).resolve().with_name("wishdesk-contract.mjs")
    check(contract.is_file(), "Place wishdesk-contract.mjs alongside this script")
    preflight = subprocess.run([
        'node', '--input-type=module', '-e',
        """import {readFileSync} from 'node:fs';
        const {inspectAssembly} = await import(process.argv[1]);
        const result = inspectAssembly(JSON.parse(readFileSync(0, 'utf8')));
        console.log(JSON.stringify(result));
        if (!result.ok) process.exitCode = 1;""", contract.as_uri(),
    ], input=payload, text=True, encoding='utf-8', capture_output=True, timeout=30)
    check(preflight.returncode == 0, preflight.stderr or preflight.stdout)
    with args.out.open('x', encoding='utf-8', newline='\n') as f:
        f.write(payload)
    print("nc-assembly/1", preflight.stdout.strip())


if __name__ == "__main__":
    main()
