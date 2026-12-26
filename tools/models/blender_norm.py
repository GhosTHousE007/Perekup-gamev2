#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Исходник со Sketchfab (GLB, FBX, OBJ) → GLB для build_bodies.py: нос в +X, верх +Y, метры, колёса на земле.

  python3 tools/models/blender_norm.py <coupe|wagon|suv|hatch|pickup|van> <файл> <куда.glb>

Нужен Blender как модуль Python (pip install bpy). Длина — у настоящей машины, куда смотрит нос — у каждого исходника по-своему.
"""
import math
import sys

import bpy
from mathutils import Matrix, Vector

LENGTH = {"wagon": 4.995, "suv": 4.938, "coupe": 4.657, "hatch": 4.284, "pickup": 5.916, "van": 6.90}
NOSE = {"wagon": "+y", "coupe": "+y", "hatch": "+y", "pickup": "+y", "suv": "-y", "van": "-y"}


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    kind = path.lower().rsplit(".", 1)[-1]
    if kind == "fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif kind == "obj":
        bpy.ops.wm.obj_import(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
    return list(bpy.data.objects)


def bake(objects):
    """Применить все преобразования, убрать родителей и пустышки."""
    meshes = [o for o in objects if o.type == "MESH"]
    world = {o.name: o.matrix_world.copy() for o in meshes}
    for o in meshes:
        if o.data.users > 1:
            o.data = o.data.copy()
        o.animation_data_clear()
        o.parent = None
    for o in meshes:
        o.data.transform(world[o.name])
        if world[o.name].determinant() < 0:
            o.data.flip_normals()
        o.matrix_world = Matrix.Identity(4)
    for o in objects:
        if o.type != "MESH":
            bpy.data.objects.remove(o, do_unlink=True)
    bpy.context.view_layer.update()
    return meshes


def main():
    kind, src, out = sys.argv[1:4]
    meshes = bake(load(src))
    turn = Matrix.Rotation(math.radians(-90 if NOSE[kind] == "+y" else 90), 4, "Z")
    for o in meshes:
        o.data.transform(turn)
    points = [v.co for o in meshes for v in o.data.vertices]
    lo, hi = (Vector([f(p[i] for p in points) for i in range(3)]) for f in (min, max))
    fit = Matrix.Scale(LENGTH[kind] / (hi.x - lo.x), 4) @ Matrix.Translation(-Vector(((lo.x + hi.x) / 2, (lo.y + hi.y) / 2, lo.z)))
    for o in meshes:
        o.data.transform(fit)
    for m in bpy.data.materials:                         # картинки, которых в архиве не оказалось
        for node in list(m.node_tree.nodes) if m.node_tree else []:
            if node.type == "TEX_IMAGE" and (node.image is None or not node.image.size[0]):
                m.node_tree.nodes.remove(node)
    bpy.ops.export_scene.gltf(filepath=out, export_format="GLB", export_yup=True, export_normals=True, export_texcoords=True,
                              export_materials="EXPORT", export_animations=False)


if __name__ == "__main__":
    main()
