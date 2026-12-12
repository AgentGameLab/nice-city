"""Build a small editable kinetic sculpture in a fresh background Blender scene."""
import math
from pathlib import Path
import sys

import bpy


def paint(name, rgb, metallic, roughness, coat=0, emit=0):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Coat Weight"].default_value = coat
    shader.inputs["Emission Color"].default_value = (*rgb, 1)
    shader.inputs["Emission Strength"].default_value = emit
    return mat


def main():
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError("Run with --background --factory-startup and no input file")
    dest = Path(sys.argv[sys.argv.index('--') + 1]).resolve()
    if dest.suffix != '.blend' or dest.exists():
        raise ValueError("Choose a new .blend path")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = 'METRIC'
    jade = paint("Jade ceramic", (.011, .26, .24), .14, .24, .65)
    brass = paint("Brushed brass", (.84, .42, .12), .83, .34)
    pearl = paint("Warm pearl", (.95, .63, .27), 0, .29, emit=1.4)

    def finish(name, mat):
        obj = bpy.context.object
        obj.name = name
        obj.data.materials.append(mat)
        return obj

    for i, (radius, z) in enumerate(((.93, .07), (.79, .21))):
        bpy.ops.mesh.primitive_cylinder_add(vertices=40, radius=radius, depth=.14, location=(0, 0, z))
        finish(f"Foot {i}", (jade, brass)[i])

    # A collection repeated by two Empty instances, with real linked geometry.
    column = bpy.data.collections.new("Column")
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 1.02))
    post = finish("Post", jade)
    post.scale = (.11, .16, 1.48)
    column.objects.link(post)
    scene.collection.objects.unlink(post)
    for side in (-1, 1):
        empty = bpy.data.objects.new(f"Pillar {side}", None)
        scene.collection.objects.link(empty)
        empty.instance_type = 'COLLECTION'
        empty.instance_collection = column
        empty.location.x = .68 * side
        empty.rotation_euler.z = side * math.radians(12)

    curve = bpy.data.curves.new("Brace", "CURVE")
    curve.dimensions = '3D'
    curve.bevel_depth = .052
    curve.bevel_resolution = 4
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(2)
    spline.resolution_u = 12
    for point, coords in zip(spline.bezier_points, [(-.68, 0, 1.74), (0, 0, 2.26), (.68, 0, 1.74)]):
        point.co = coords
        point.handle_left_type = point.handle_right_type = 'AUTO'
    curve.materials.append(brass)
    scene.collection.objects.link(bpy.data.objects.new("Arch", curve))

    # Linked duplicates remain editable as one source mesh.
    for i in range(5):
        x = (i - 2) * .23
        bottom = .84 + .26 * (x + .45)
        top = 2.26 - .80 * x**2
        strand = bpy.data.curves.new("String", "CURVE")
        strand.dimensions = '3D'
        strand.bevel_depth = .009
        path = strand.splines.new("POLY")
        path.points.add(1)
        path.points[0].co = (x, 0, bottom, 1)
        path.points[1].co = (x, 0, top, 1)
        strand.materials.append(brass)
        scene.collection.objects.link(bpy.data.objects.new(f"String {i}", strand))
        if i == 0:
            bpy.ops.mesh.primitive_uv_sphere_add(segments=20, ring_count=10, radius=.095)
            first = finish("Bell 0", pearl)
            bell = first
        else:
            bell = first.copy()
            bell.name = f"Bell {i}"
            scene.collection.objects.link(bell)
        bell.location = (x, 0, bottom)
    bpy.context.view_layer.update()
    bpy.ops.wm.save_as_mainfile(filepath=str(dest), check_existing=True)


if __name__ == "__main__":
    main()
