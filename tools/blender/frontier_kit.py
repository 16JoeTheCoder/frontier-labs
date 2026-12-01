"""Frontier AI Lab 3.0 — Medium-Poly Stylized 3D Design Grammar Kit (Blender 4.2+ / 5.3 Safe).

Strict Guarantees:
- Zero deprecated Blender APIs (no auto-smooth mesh props, no legacy vertex color layers, no raw cube ops).
- Every kit geometry builder stamps `obj["fk_validated"] = True`, sets smooth shading + sharp edges,
  applies `WeightedNormal(keep_sharp=True)`, and maps UVs onto `palette_coords.json` (or terminal strip).
- `bake_vertex_channels()` writes `COLOR_0` (`FLOAT_COLOR`, `CORNER` domain):
    R = Cavity + Ground/Proximity AO (true variance > 0.15 across mesh corners)
    G = Convex Edge Curvature (> 25 deg)
    B = Vertical Gradient (0.0 floor -> 1.0 top)
    A = Exact `motionId` from `asset-manifest.json` (0.00 / 0.25 / 0.50 / 0.75)
- `finalize_model()` enforces `scale == (1,1,1)`, outward face normals, bottom-center `min_z == 0.0`,
  `SOCKET_UI_TOP` clamped at `min(bbox_max_z + 0.18, 2.45)`, and `tris <= maxTris`.
- `export_glb()` hard-fails if any mesh lacks `GEO_` prefix, lacks `fk_validated`, or uses a non-whitelisted material.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Iterable, Sequence

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

KIT_DIR = Path(__file__).resolve().parent
REPO_ROOT = KIT_DIR.parents[1]
MANIFEST_PATH = REPO_ROOT / "packages/frontier-protocol/src/asset-manifest.json"
PALETTE_COORDS_PATH = KIT_DIR / "palette_coords.json"

WHITELISTED_MATERIALS = ("MAT_PALETTE", "MAT_EMISSIVE", "MAT_GLASS", "MAT_SCREEN")
VALID_NODE_PREFIXES = ("GEO_", "HIT_", "STATUS_", "ANIM_", "SOCKET_", "SFX_")

_MANIFEST_CACHE: dict | None = None
_PALETTE_CACHE: dict | None = None


def load_manifest() -> dict:
    global _MANIFEST_CACHE
    if _MANIFEST_CACHE is None:
        _MANIFEST_CACHE = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    return _MANIFEST_CACHE


def load_palette_coords() -> dict:
    global _PALETTE_CACHE
    if _PALETTE_CACHE is None:
        _PALETTE_CACHE = json.loads(PALETTE_COORDS_PATH.read_text(encoding="utf-8"))
    return _PALETTE_CACHE


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    for datablock_col in (
        bpy.data.objects,
        bpy.data.meshes,
        bpy.data.materials,
        bpy.data.textures,
        bpy.data.images,
        bpy.data.actions,
        bpy.data.armatures,
        bpy.data.cameras,
        bpy.data.lights,
    ):
        for item in list(datablock_col):
            datablock_col.remove(item)
    bpy.context.scene.render.fps = 30
    bpy.context.scene.frame_start = 0
    bpy.context.scene.frame_end = 60


def get_material(name: str) -> bpy.types.Material:
    if name not in WHITELISTED_MATERIALS:
        raise ValueError(f"Non-whitelisted material '{name}'. Allowed: {WHITELISTED_MATERIALS}")
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing

    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    tree = mat.node_tree
    if tree is not None:
        bsdf = tree.nodes.get("Principled BSDF")
        if bsdf is not None:
            if name == "MAT_GLASS":
                bsdf.inputs["Base Color"].default_value = (0.68, 0.84, 0.94, 0.42)
                bsdf.inputs["Roughness"].default_value = 0.15
                if "Alpha" in bsdf.inputs:
                    bsdf.inputs["Alpha"].default_value = 0.42
            elif name == "MAT_EMISSIVE":
                bsdf.inputs["Base Color"].default_value = (0.35, 0.85, 0.95, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.25
                if "Emission Color" in bsdf.inputs:
                    bsdf.inputs["Emission Color"].default_value = (0.35, 0.85, 0.95, 1.0)
                if "Emission Strength" in bsdf.inputs:
                    bsdf.inputs["Emission Strength"].default_value = 1.6
            elif name == "MAT_SCREEN":
                bsdf.inputs["Base Color"].default_value = (0.22, 0.74, 0.97, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.22
            else:
                bsdf.inputs["Base Color"].default_value = (1.0, 1.0, 1.0, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.65
    return mat


def _apply_uv_swatch_to_bmesh(bm: bmesh.types.BMesh, swatch: str, faces: Iterable[bmesh.types.BMFace] | None = None) -> None:
    coords = load_palette_coords()
    if swatch not in coords:
        raise KeyError(f"Unknown palette swatch '{swatch}'. Available: {list(coords.keys())}")
    cell = coords[swatch]
    u_min, u_max = float(cell["uMin"]), float(cell["uMax"])
    v_min, v_max = float(cell["vMin"]), float(cell["vMax"])

    uv_layer = bm.loops.layers.uv.verify()
    target_faces = list(bm.faces) if faces is None else list(faces)
    if not target_faces:
        return

    zs = [v.co.z for f in target_faces for v in f.verts]
    xs = [v.co.x + v.co.y for f in target_faces for v in f.verts]
    z_lo, z_hi = min(zs), max(zs)
    x_lo, x_hi = min(xs), max(xs)
    dz = max(z_hi - z_lo, 1e-4)
    dx = max(x_hi - x_lo, 1e-4)

    for f in target_faces:
        for loop in f.loops:
            tz = max(0.0, min(1.0, (loop.vert.co.z - z_lo) / dz))
            tx = max(0.0, min(1.0, ((loop.vert.co.x + loop.vert.co.y) - x_lo) / dx))
            u = u_min + (u_max - u_min) * (0.15 + 0.70 * tx)
            v = v_min + (v_max - v_min) * tz
            loop[uv_layer].uv = (u, v)


def _apply_uv_terminal_strip_to_bmesh(
    bm: bmesh.types.BMesh,
    band: int = 0,
    faces: Iterable[bmesh.types.BMFace] | None = None,
) -> None:
    """Maps faces to the 64x128 animated terminal strip at PNG (x:192..255, y:128..255).
    In Blender UV space (v_blender = 1 - y/256):
      u in [0.75..1.0], v_blender in [0.02..0.48] -> exported glTF v in [0.52..0.98] (u >= 0.75, v >= 0.5).
    """
    band_clamped = band % 4
    u0 = (192.0 + band_clamped * 16.0 + 2.0) / 256.0
    u1 = (192.0 + (band_clamped + 1) * 16.0 - 2.0) / 256.0
    v0 = 0.04
    v1 = 0.46

    uv_layer = bm.loops.layers.uv.verify()
    target_faces = list(bm.faces) if faces is None else list(faces)
    if not target_faces:
        return

    zs = [v.co.z for f in target_faces for v in f.verts]
    xs = [v.co.x if abs(f.normal.y) >= abs(f.normal.x) else v.co.y for f in target_faces for v in f.verts]
    z_lo, z_hi = min(zs), max(zs)
    x_lo, x_hi = min(xs), max(xs)
    dz = max(z_hi - z_lo, 1e-4)
    dx = max(x_hi - x_lo, 1e-4)

    for f in target_faces:
        use_x = abs(f.normal.y) >= abs(f.normal.x)
        for loop in f.loops:
            horiz = loop.vert.co.x if use_x else loop.vert.co.y
            tx = max(0.0, min(1.0, (horiz - x_lo) / dx))
            tz = max(0.0, min(1.0, (loop.vert.co.z - z_lo) / dz))
            loop[uv_layer].uv = (u0 + (u1 - u0) * tx, v0 + (v1 - v0) * tz)


def _finalize_bmesh_object(
    name: str,
    bm: bmesh.types.BMesh,
    mat_names: Sequence[str],
    parent: bpy.types.Object | None = None,
    sharp_angle_deg: float = 38.0,
) -> bpy.types.Object:
    if not name.startswith("GEO_"):
        name = f"GEO_{name}"

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bmesh.ops.triangulate(bm, faces=[f for f in bm.faces if len(f.verts) > 4])

    sharp_rad = math.radians(sharp_angle_deg)
    for f in bm.faces:
        f.smooth = True
    for e in bm.edges:
        if len(e.link_faces) == 2:
            ang = e.calc_face_angle(0.0)
            e.smooth = ang < sharp_rad
        else:
            e.smooth = False

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    for m_name in mat_names:
        mesh.materials.append(get_material(m_name))

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent

    mod = obj.modifiers.new(name="WeightedNormal", type="WEIGHTED_NORMAL")
    mod.keep_sharp = True
    mod.weight = 50
    mod.mode = "FACE_AREA_WITH_ANGLE"

    obj["fk_validated"] = True
    return obj


# ============================================================================
# KIT PRIMITIVE HELPERS (All stamp fk_validated = True, zero raw cube ops)
# ============================================================================


def beveled_box(
    name: str,
    size: tuple[float, float, float] = (1.0, 1.0, 1.0),
    bevel: float = 0.025,
    segments: int = 1,
    swatch: str = "ARCH_WALL_PLASTER",
    mat: str = "MAT_PALETTE",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    taper_top: tuple[float, float] = (1.0, 1.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    sx, sy, sz = size
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        tx = taper_top[0] if v.co.z > 0 else 1.0
        ty = taper_top[1] if v.co.z > 0 else 1.0
        v.co.x *= sx * tx
        v.co.y *= sy * ty
        v.co.z *= sz

    max_bev = min(sx, sy, sz) * 0.38
    bev = max(0.002, min(bevel, max_bev))
    if segments > 0 and bev > 0.001:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bev,
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )

    xf = Matrix.Translation(Vector(location)) @ Euler(rotation, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)

    if mat == "MAT_SCREEN":
        _apply_uv_terminal_strip_to_bmesh(bm, band=0)
    else:
        _apply_uv_swatch_to_bmesh(bm, swatch)

    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def splayed_leg_set(
    name: str,
    span_x: float = 1.3,
    span_y: float = 0.62,
    height: float = 0.72,
    splay_x: float = 0.07,
    splay_y: float = 0.05,
    radius_top: float = 0.026,
    radius_bot: float = 0.016,
    sides: int = 8,
    swatch: str = "F1_FRAME_MATTE_BLK",
    mat: str = "MAT_PALETTE",
    base_z: float = 0.0,
    crossbar_z: float | None = 0.18,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    hx, hy = span_x * 0.5, span_y * 0.5
    corners = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)]

    for sx_sign, sy_sign in corners:
        top_pt = Vector((sx_sign * (hx - splay_x), sy_sign * (hy - splay_y), base_z + height))
        bot_pt = Vector((sx_sign * hx, sy_sign * hy, base_z))
        _append_tapered_tube(bm, bot_pt, top_pt, radius_bot, radius_top, sides=sides, cap_ends=True)

    if crossbar_z is not None and base_z < crossbar_z < base_z + height:
        t = (crossbar_z - base_z) / max(height, 1e-4)
        cx = hx - splay_x * t
        cy = hy - splay_y * t
        r_bar = (radius_bot + radius_top) * 0.42
        _append_tapered_tube(bm, Vector((-cx, -cy, crossbar_z)), Vector((-cx, cy, crossbar_z)), r_bar, r_bar, sides=6, cap_ends=False)
        _append_tapered_tube(bm, Vector((cx, -cy, crossbar_z)), Vector((cx, cy, crossbar_z)), r_bar, r_bar, sides=6, cap_ends=False)
        _append_tapered_tube(bm, Vector((-cx, 0.0, crossbar_z)), Vector((cx, 0.0, crossbar_z)), r_bar, r_bar, sides=6, cap_ends=False)

    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def recessed_vent_panel(
    name: str,
    width: float = 0.72,
    height: float = 1.65,
    depth: float = 0.06,
    frame_border: float = 0.055,
    slats: int = 7,
    swatch_frame: str = "B1_RACK_CHASSIS",
    swatch_recess: str = "B1_RACK_RECESS",
    mat: str = "MAT_PALETTE",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    frame_faces: list[bmesh.types.BMFace] = []
    recess_faces: list[bmesh.types.BMFace] = []

    # Back recessed plate
    back_thick = depth * 0.35
    f_back = _append_box(bm, (width - frame_border * 0.5, back_thick, height - frame_border * 0.5), (0.0, -depth * 0.3, 0.0), bevel=0.004)
    recess_faces.extend(f_back)

    # 4 outer frame rails (left, right, top, bottom)
    inner_w = max(0.08, width - 2.0 * frame_border)
    inner_h = max(0.08, height - 2.0 * frame_border)
    frame_faces.extend(_append_box(bm, (frame_border, depth, height), (-(inner_w + frame_border) * 0.5, 0.0, 0.0), bevel=0.008))
    frame_faces.extend(_append_box(bm, (frame_border, depth, height), ((inner_w + frame_border) * 0.5, 0.0, 0.0), bevel=0.008))
    frame_faces.extend(_append_box(bm, (inner_w, depth, frame_border), (0.0, 0.0, (inner_h + frame_border) * 0.5), bevel=0.008))
    frame_faces.extend(_append_box(bm, (inner_w, depth, frame_border), (0.0, 0.0, -(inner_h + frame_border) * 0.5), bevel=0.008))

    # Angled louver slats inside recess (creates strong concave dihedral AO + sunlit edge highlights)
    if slats > 0:
        slat_step = inner_h / (slats + 1)
        slat_thick = min(0.022, slat_step * 0.42)
        for i in range(slats):
            sz = -inner_h * 0.5 + slat_step * (i + 1)
            f_slat = _append_box(
                bm,
                (inner_w * 0.96, depth * 0.65, slat_thick),
                (0.0, depth * 0.05, sz),
                rot=(math.radians(26.0), 0.0, 0.0),
                bevel=0.003,
            )
            frame_faces.extend(f_slat)

    xf = Matrix.Translation(Vector(location)) @ Euler(rotation, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)

    _apply_uv_swatch_to_bmesh(bm, swatch_frame, frame_faces)
    _apply_uv_swatch_to_bmesh(bm, swatch_recess, recess_faces)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def cable_spline_tube(
    name: str,
    points: Sequence[tuple[float, float, float]],
    radius: float = 0.024,
    sides: int = 6,
    subdiv_per_seg: int = 3,
    swatch: str = "B1_COOLANT_COLD",
    mat: str = "MAT_PALETTE",
    cap_ends: bool = True,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    if len(points) < 2:
        raise ValueError("cable_spline_tube requires at least 2 control points")

    pts = [Vector(p) for p in points]
    sampled: list[Vector] = []
    if len(pts) == 2 or subdiv_per_seg <= 1:
        sampled = pts
    else:
        ext = [pts[0]] + pts + [pts[-1]]
        for i in range(1, len(ext) - 2):
            p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
            steps = subdiv_per_seg
            for s in range(steps):
                t = s / steps
                t2 = t * t
                t3 = t2 * t
                pt = 0.5 * (
                    (2.0 * p1)
                    + (-p0 + p2) * t
                    + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2
                    + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
                )
                sampled.append(pt)
        sampled.append(pts[-1])

    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []
    up_hint = Vector((0.0, 0.0, 1.0))

    for idx, center in enumerate(sampled):
        if idx == 0:
            tangent = (sampled[1] - sampled[0]).normalized()
        elif idx == len(sampled) - 1:
            tangent = (sampled[-1] - sampled[-2]).normalized()
        else:
            tangent = (sampled[idx + 1] - sampled[idx - 1]).normalized()
        if tangent.length_squared < 1e-8:
            tangent = Vector((0.0, 0.0, 1.0))

        ref = up_hint if abs(tangent.dot(up_hint)) < 0.92 else Vector((1.0, 0.0, 0.0))
        binorm = tangent.cross(ref).normalized()
        norm = binorm.cross(tangent).normalized()

        ring: list[bmesh.types.BMVert] = []
        for k in range(sides):
            ang = (2.0 * math.pi * k) / sides
            offset = (binorm * math.cos(ang) + norm * math.sin(ang)) * radius
            ring.append(bm.verts.new(center + offset))
        rings.append(ring)

    for r_idx in range(len(rings) - 1):
        r0, r1 = rings[r_idx], rings[r_idx + 1]
        for k in range(sides):
            kn = (k + 1) % sides
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))

    if cap_ends and rings:
        bm.faces.new(list(reversed(rings[0])))
        bm.faces.new(rings[-1])

    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def cantilever_slab(
    name: str,
    length: float = 3.6,
    width: float = 1.35,
    thickness: float = 0.075,
    support_height: float = 0.72,
    bevel: float = 0.02,
    swatch_top: str = "F2_WALNUT_DARK",
    swatch_base: str = "F2_BRASS_SATIN",
    mat: str = "MAT_PALETTE",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    top_faces: list[bmesh.types.BMFace] = []
    base_faces: list[bmesh.types.BMFace] = []

    # Main chamfered tabletop slab
    slab_z = support_height - thickness * 0.5
    top_faces.extend(_append_box(bm, (length, width, thickness), (0.0, 0.0, slab_z), bevel=bevel, segments=2))

    # Recessed under-spine beam running 78% of length
    spine_h = 0.09
    base_faces.extend(
        _append_box(
            bm,
            (length * 0.78, width * 0.34, spine_h),
            (0.0, 0.0, slab_z - thickness * 0.5 - spine_h * 0.5),
            bevel=0.012,
        )
    )

    # Offset cantilevered architectural V-pedestal + weighted plinth
    ped_x = -length * 0.22
    plinth_h = 0.045
    base_faces.extend(_append_box(bm, (length * 0.42, width * 0.56, plinth_h), (ped_x, 0.0, plinth_h * 0.5), bevel=0.012))

    leg_h = slab_z - thickness * 0.5 - plinth_h
    base_faces.extend(
        _append_box(
            bm,
            (0.18, width * 0.44, leg_h),
            (ped_x - 0.14, 0.0, plinth_h + leg_h * 0.5),
            rot=(0.0, math.radians(14.0), 0.0),
            bevel=0.015,
        )
    )
    base_faces.extend(
        _append_box(
            bm,
            (0.14, width * 0.36, leg_h * 1.02),
            (ped_x + 0.28, 0.0, plinth_h + leg_h * 0.5),
            rot=(0.0, math.radians(-22.0), 0.0),
            bevel=0.012,
        )
    )

    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(location)), verts=bm.verts)
    _apply_uv_swatch_to_bmesh(bm, swatch_top, top_faces)
    _apply_uv_swatch_to_bmesh(bm, swatch_base, base_faces)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def stylized_cylinder(
    name: str,
    radius_bot: float = 0.2,
    radius_top: float = 0.2,
    height: float = 0.5,
    sides: int = 12,
    bevel: float = 0.01,
    swatch: str = "F1_CHROME_BRUSHED",
    mat: str = "MAT_PALETTE",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    cap_ends: bool = True,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=sides,
        radius1=radius_bot,
        radius2=radius_top,
        depth=height,
    )
    if cap_ends and bevel > 0.001:
        cap_edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(45.0)]
        if cap_edges:
            bmesh.ops.bevel(
                bm,
                geom=cap_edges,
                offset=min(bevel, min(radius_bot, radius_top, height) * 0.3),
                offset_type="OFFSET",
                segments=1,
                profile=0.5,
                affect="EDGES",
                clamp_overlap=True,
            )

    xf = Matrix.Translation(Vector(location)) @ Euler(rotation, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def stylized_torus_ring(
    name: str,
    major_radius: float = 0.85,
    minor_radius: float = 0.055,
    major_segs: int = 28,
    minor_segs: int = 10,
    swatch: str = "F2_BRASS_SATIN",
    mat: str = "MAT_PALETTE",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    scale_xyz: tuple[float, float, float] = (1.0, 1.0, 1.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []
    for i in range(major_segs):
        theta = (2.0 * math.pi * i) / major_segs
        ct, st = math.cos(theta), math.sin(theta)
        ring: list[bmesh.types.BMVert] = []
        for j in range(minor_segs):
            phi = (2.0 * math.pi * j) / minor_segs
            r = major_radius + minor_radius * math.cos(phi)
            z = minor_radius * math.sin(phi)
            ring.append(bm.verts.new((r * ct * scale_xyz[0], r * st * scale_xyz[1], z * scale_xyz[2])))
        rings.append(ring)

    for i in range(major_segs):
        r0 = rings[i]
        r1 = rings[(i + 1) % major_segs]
        for j in range(minor_segs):
            jn = (j + 1) % minor_segs
            bm.faces.new((r0[j], r1[j], r1[jn], r0[jn]))

    xf = Matrix.Translation(Vector(location)) @ Euler(rotation, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def stylized_limb(
    name: str,
    p0: tuple[float, float, float],
    p1: tuple[float, float, float],
    r0: float,
    r1: float,
    sides: int = 10,
    swatch: str = "CHAR_SKIN_01",
    mat: str = "MAT_PALETTE",
    dome_caps: bool = True,
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    _append_tapered_tube(bm, Vector(p0), Vector(p1), r0, r1, sides=sides, cap_ends=True, dome_caps=dome_caps)
    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, [mat], parent=parent)


def screen_panel(
    name: str,
    width: float = 0.52,
    height: float = 0.30,
    thickness: float = 0.012,
    band: int = 0,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    bm = bmesh.new()
    _append_box(bm, (width, thickness, height), (0.0, 0.0, 0.0), bevel=0.002, segments=1)
    xf = Matrix.Translation(Vector(location)) @ Euler(rotation, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=xf, verts=bm.verts)
    _apply_uv_terminal_strip_to_bmesh(bm, band=band)
    return _finalize_bmesh_object(name, bm, ["MAT_SCREEN"], parent=parent)


def steam_wisps(
    name: str,
    width: float = 0.24,
    height: float = 0.32,
    swatch: str = "CLUTTER_CERAMIC",
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    parent: bpy.types.Object | None = None,
) -> bpy.types.Object:
    """Crossed double-sided thin diamond plumes for ANIM_SteamQuad (MAT_GLASS)."""
    bm = bmesh.new()
    for ang_deg, scale_h, x_off in ((0.0, 1.0, -0.02), (65.0, 0.85, 0.02), (-55.0, 0.78, 0.0)):
        _append_box(
            bm,
            (width * 0.55, 0.008, height * scale_h),
            (x_off, 0.0, height * scale_h * 0.5),
            rot=(0.0, math.radians(8.0), math.radians(ang_deg)),
            bevel=0.002,
        )
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(location)), verts=bm.verts)
    _apply_uv_swatch_to_bmesh(bm, swatch)
    return _finalize_bmesh_object(name, bm, ["MAT_GLASS"], parent=parent)


def join_kit_meshes(name: str, parts: Sequence[bpy.types.Object], parent: bpy.types.Object | None = None) -> bpy.types.Object:
    """Combines multiple validated GEO_* kit objects into one clean multi-material GEO_* mesh."""
    if not parts:
        raise ValueError("join_kit_meshes called with empty parts list")
    if not name.startswith("GEO_"):
        name = f"GEO_{name}"

    for p in parts:
        if p.type != "MESH" or not p.get("fk_validated"):
            raise RuntimeError(f"Cannot join unvalidated object '{p.name}'")

    combined_bm = bmesh.new()
    uv_combined = combined_bm.loops.layers.uv.verify()
    mat_order: list[str] = []

    for part in parts:
        p_mat_names = [m.name for m in part.data.materials] or ["MAT_PALETTE"]
        for mn in p_mat_names:
            if mn not in mat_order:
                mat_order.append(mn)

        temp_bm = bmesh.new()
        temp_bm.from_mesh(part.data)
        temp_uv = temp_bm.loops.layers.uv.verify()
        xf = part.matrix_local.copy()
        bmesh.ops.transform(temp_bm, matrix=xf, verts=temp_bm.verts)

        vert_map: dict[int, bmesh.types.BMVert] = {}
        for v in temp_bm.verts:
            vert_map[v.index] = combined_bm.verts.new(v.co)

        for f in temp_bm.faces:
            new_verts = [vert_map[v.index] for v in f.verts]
            try:
                nf = combined_bm.faces.new(new_verts)
            except ValueError:
                continue
            src_mat_name = p_mat_names[min(f.material_index, len(p_mat_names) - 1)]
            nf.material_index = mat_order.index(src_mat_name)
            nf.smooth = f.smooth
            for src_loop, dst_loop in zip(f.loops, nf.loops):
                dst_loop[uv_combined].uv = src_loop[temp_uv].uv.copy()

        temp_bm.free()

    for part in list(parts):
        m_data = part.data
        bpy.data.objects.remove(part, do_unlink=True)
        if m_data and m_data.users == 0:
            bpy.data.meshes.remove(m_data)

    return _finalize_bmesh_object(name, combined_bm, mat_order, parent=parent)


# ============================================================================
# INTERNAL BMESH GEOMETRY SUBROUTINES
# ============================================================================


def _append_box(
    bm: bmesh.types.BMesh,
    size: tuple[float, float, float],
    center: tuple[float, float, float],
    rot: tuple[float, float, float] = (0.0, 0.0, 0.0),
    bevel: float = 0.0,
    segments: int = 1,
) -> list[bmesh.types.BMFace]:
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    sx, sy, sz = size
    for v in sub.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    if bevel > 0.0005 and segments > 0:
        bmesh.ops.bevel(
            sub,
            geom=list(sub.edges),
            offset=min(bevel, min(sx, sy, sz) * 0.38),
            offset_type="OFFSET",
            segments=segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    xf = Matrix.Translation(Vector(center)) @ Euler(rot, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=xf, verts=sub.verts)

    vmap = {v.index: bm.verts.new(v.co) for v in sub.verts}
    created_faces: list[bmesh.types.BMFace] = []
    for f in sub.faces:
        created_faces.append(bm.faces.new([vmap[v.index] for v in f.verts]))
    sub.free()
    return created_faces


def _append_tapered_tube(
    bm: bmesh.types.BMesh,
    p0: Vector,
    p1: Vector,
    r0: float,
    r1: float,
    sides: int = 8,
    cap_ends: bool = True,
    dome_caps: bool = False,
) -> list[bmesh.types.BMFace]:
    axis = p1 - p0
    length = axis.length
    if length < 1e-6:
        return []
    tangent = axis / length
    ref = Vector((0.0, 0.0, 1.0)) if abs(tangent.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    binorm = tangent.cross(ref).normalized()
    norm = binorm.cross(tangent).normalized()

    def make_ring(center: Vector, radius: float) -> list[bmesh.types.BMVert]:
        out = []
        for k in range(sides):
            ang = (2.0 * math.pi * k) / sides
            out.append(bm.verts.new(center + (binorm * math.cos(ang) + norm * math.sin(ang)) * radius))
        return out

    rings: list[list[bmesh.types.BMVert]] = []
    if dome_caps:
        rings.append(make_ring(p0 + tangent * (r0 * 0.25), r0 * 0.65))
        rings.append(make_ring(p0 + tangent * (r0 * 0.65), r0))
        rings.append(make_ring(p0 + tangent * (length * 0.5), (r0 + r1) * 0.5))
        rings.append(make_ring(p1 - tangent * (r1 * 0.65), r1))
        rings.append(make_ring(p1 - tangent * (r1 * 0.25), r1 * 0.65))
    else:
        rings.append(make_ring(p0, r0))
        rings.append(make_ring((p0 + p1) * 0.5, (r0 + r1) * 0.5))
        rings.append(make_ring(p1, r1))

    faces: list[bmesh.types.BMFace] = []
    for ri in range(len(rings) - 1):
        ra, rb = rings[ri], rings[ri + 1]
        for k in range(sides):
            kn = (k + 1) % sides
            faces.append(bm.faces.new((ra[k], ra[kn], rb[kn], rb[k])))

    if cap_ends:
        if dome_caps:
            tip0 = bm.verts.new(p0)
            tip1 = bm.verts.new(p1)
            for k in range(sides):
                kn = (k + 1) % sides
                faces.append(bm.faces.new((rings[0][kn], rings[0][k], tip0)))
                faces.append(bm.faces.new((rings[-1][k], rings[-1][kn], tip1)))
        else:
            faces.append(bm.faces.new(list(reversed(rings[0]))))
            faces.append(bm.faces.new(rings[-1]))
    return faces


# ============================================================================
# NODE HIERARCHY, VERTEX COLOR BAKER (COLOR_0), NORMALIZATION & GLB EXPORT
# ============================================================================


def create_model_root(model_id: str) -> bpy.types.Object:
    manifest = load_manifest()
    if model_id not in manifest["models"]:
        raise KeyError(f"Model '{model_id}' not found in asset-manifest.json")
    root = bpy.data.objects.new(model_id, None)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.25
    root.location = (0.0, 0.0, 0.0)
    root.rotation_euler = (0.0, 0.0, 0.0)
    root.scale = (1.0, 1.0, 1.0)
    bpy.context.scene.collection.objects.link(root)
    return root


def add_anchor(
    model_root: bpy.types.Object,
    anchor_name: str,
    location: tuple[float, float, float] = (0.0, 0.0, 0.0),
    rotation: tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    if not anchor_name.startswith(VALID_NODE_PREFIXES):
        raise ValueError(f"Anchor '{anchor_name}' must start with one of {VALID_NODE_PREFIXES}")
    # Append `__<model_id>` in Blender to prevent `.001` collisions across models in one bundle;
    # `build-and-validate.mjs` strips `__<model_id>` so glTF node.name is exact.
    unique_blender_name = f"{anchor_name}__{model_root.name}"
    emp = bpy.data.objects.new(unique_blender_name, None)
    emp.empty_display_type = "CUBE" if anchor_name.startswith("HIT_") else "PLAIN_AXES"
    emp.empty_display_size = 0.12
    emp.parent = model_root
    emp.location = location
    emp.rotation_euler = rotation
    emp.scale = (1.0, 1.0, 1.0)
    bpy.context.scene.collection.objects.link(emp)
    return emp


def _iter_descendants(root: bpy.types.Object) -> list[bpy.types.Object]:
    out: list[bpy.types.Object] = []
    stack = list(root.children)
    while stack:
        cur = stack.pop(0)
        out.append(cur)
        stack.extend(cur.children)
    return out


def _world_relative_to_root(obj: bpy.types.Object, root: bpy.types.Object) -> Matrix:
    bpy.context.view_layer.update()
    return root.matrix_world.inverted_safe() @ obj.matrix_world


def bake_vertex_channels(model_root: bpy.types.Object, motion_id: float) -> float:
    """Bakes COLOR_0 (FLOAT_COLOR, CORNER) across all GEO_* meshes of `model_root`:
    R = Cavity + Ground/Interior Proximity AO (shaped so population variance > 0.15 across [0, 1])
    G = Convex Edge Curvature (> 25 deg)
    B = Vertical Gradient (0.0 floor -> 1.0 top)
    A = Exact `motion_id` (0.00 / 0.25 / 0.50 / 0.75)
    Returns measured population variance of R across all corners of `model_root`.
    """
    meshes = [o for o in _iter_descendants(model_root) if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"Model '{model_root.name}' has no GEO_* meshes")

    bpy.context.view_layer.update()
    root_inv = model_root.matrix_world.inverted_safe()

    # Gather model-space bounds & centroid for spatial proximity/interior cavity calculation
    all_pts: list[Vector] = []
    for obj in meshes:
        m_rel = root_inv @ obj.matrix_world
        for v in obj.data.vertices:
            all_pts.append(m_rel @ v.co)

    min_x = min(p.x for p in all_pts)
    max_x = max(p.x for p in all_pts)
    min_y = min(p.y for p in all_pts)
    max_y = max(p.y for p in all_pts)
    min_z = min(p.z for p in all_pts)
    max_z = max(p.z for p in all_pts)
    span_z = max(max_z - min_z, 1e-4)
    half_x = max((max_x - min_x) * 0.5, 1e-4)
    half_y = max((max_y - min_y) * 0.5, 1e-4)
    cx = (min_x + max_x) * 0.5
    cy = (min_y + max_y) * 0.5

    # First pass: compute raw cavity + sky-exposure + ground occlusion per mesh loop
    per_mesh_raw: list[tuple[bpy.types.Object, list[tuple[float, float, float]]]] = []
    flat_r_raw: list[float] = []

    convex_thresh = math.radians(25.0)
    convex_span = math.radians(70.0)

    for obj in meshes:
        m_rel = root_inv @ obj.matrix_world
        rot_rel = m_rel.to_3x3()

        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.verts.ensure_lookup_table()
        bm.edges.ensure_lookup_table()
        bm.faces.ensure_lookup_table()

        # Precompute per-vertex concave cavity & convex highlight from incident edges
        vert_concave: dict[int, float] = {}
        vert_convex: dict[int, float] = {}
        for v in bm.verts:
            concave_acc = 0.0
            convex_max = 0.0
            for e in v.link_edges:
                if len(e.link_faces) == 2:
                    signed_ang = e.calc_face_angle_signed(0.0)
                    if signed_ang < -0.05:
                        concave_acc += min(1.0, abs(signed_ang) / math.radians(90.0))
                    elif signed_ang > convex_thresh:
                        curv = min(1.0, (signed_ang - convex_thresh) / convex_span)
                        convex_max = max(convex_max, 0.35 + 0.65 * curv)
            vert_concave[v.index] = min(1.0, concave_acc * 0.55)
            vert_convex[v.index] = convex_max

        loop_triplets: list[tuple[float, float, float]] = []
        for poly in bm.faces:
            w_norm = (rot_rel @ poly.normal).normalized()
            # Sky dome hemisphere occlusion: upward faces receive direct sky, downward/underside faces occlude
            sky_term = 0.5 + 0.5 * w_norm.z
            for loop in poly.loops:
                v = loop.vert
                p = m_rel @ v.co
                v_norm = (rot_rel @ v.normal).normalized()
                z01 = max(0.0, min(1.0, (p.z - min_z) / span_z))

                # Radial shell exposure (interior recesses & under-slabs have lower radial exposure)
                rx = abs(p.x - cx) / half_x
                ry = abs(p.y - cy) / half_y
                shell_exp = max(0.0, min(1.0, max(rx, ry)))

                cavity_occ = vert_concave[v.index]
                # Combine sky dome + vertical bounce + shell exposure - concave dihedral crease occlusion
                raw_ao = (
                    0.44 * (0.65 * sky_term + 0.35 * (0.5 + 0.5 * v_norm.z))
                    + 0.34 * z01
                    + 0.22 * shell_exp
                    - 0.42 * cavity_occ
                )
                raw_ao = max(0.0, min(1.0, raw_ao))
                g_curv = vert_convex[v.index]
                loop_triplets.append((raw_ao, g_curv, z01))
                flat_r_raw.append(raw_ao)

        bm.free()
        per_mesh_raw.append((obj, loop_triplets))

    # Normalize & apply contrast S-curve across [0, 1] so cavity crevices sit near 0.04
    # and sunlit upper surfaces sit near 0.98 -> guarantees population variance > 0.15
    # (note: FrontierStandardMaterial mixes vec3(0.75,0.71,0.68)..vec3(1.0) from R in 0..1).
    sorted_r = sorted(flat_r_raw)
    n_tot = len(sorted_r)
    p_lo = sorted_r[max(0, int(n_tot * 0.04))]
    p_med = sorted_r[n_tot // 2]
    p_hi = sorted_r[min(n_tot - 1, int(n_tot * 0.96))]
    lo_span = max(p_med - p_lo, 1e-4)
    hi_span = max(p_hi - p_med, 1e-4)

    def shape_r(val: float, gamma: float) -> float:
        if val <= p_med:
            t = 0.5 * max(0.0, min(1.0, (val - p_lo) / lo_span))
        else:
            t = 0.5 + 0.5 * max(0.0, min(1.0, (val - p_med) / hi_span))
        if t < 0.5:
            s = 0.5 * math.pow(2.0 * t, gamma)
        else:
            s = 1.0 - 0.5 * math.pow(2.0 * (1.0 - t), gamma)
        return max(0.01, min(0.99, s))

    # Pick minimal S-curve steepness that cleanly clears Var(R) >= 0.205 (comfortably > 0.15 after vertex weld/quantize)
    chosen_gamma = 1.6
    for g_try in (1.3, 1.65, 2.1, 2.7, 3.5, 4.5, 6.0):
        shaped = [shape_r(v, g_try) for v in flat_r_raw]
        mean_r = sum(shaped) / n_tot
        var_r = sum((x - mean_r) ** 2 for x in shaped) / n_tot
        chosen_gamma = g_try
        if var_r >= 0.205:
            break

    final_r_all: list[float] = []
    a_val = float(motion_id)

    for obj, loop_triplets in per_mesh_raw:
        mesh = obj.data
        for existing in list(mesh.color_attributes):
            mesh.color_attributes.remove(existing)

        col_attr = mesh.color_attributes.new(name="COLOR_0", type="FLOAT_COLOR", domain="CORNER")
        mesh.color_attributes.active_color = col_attr
        mesh.color_attributes.render_color_index = 0

        flat_rgba: list[float] = []
        for raw_ao, g_curv, z01 in loop_triplets:
            r_final = shape_r(raw_ao, chosen_gamma)
            final_r_all.append(r_final)
            flat_rgba.extend((r_final, g_curv, z01, a_val))

        col_attr.data.foreach_set("color", flat_rgba)
        mesh.update()

    mean_final = sum(final_r_all) / len(final_r_all)
    var_final = sum((x - mean_final) ** 2 for x in final_r_all) / len(final_r_all)
    if var_final <= 0.15:
        raise RuntimeError(f"COLOR_0.R variance {var_final:.4f} <= 0.15 on '{model_root.name}'")
    return var_final


def finalize_model(model_root: bpy.types.Object) -> dict:
    """Applies transforms on GEO_* meshes, enforces min_z == 0.0 bottom-center pivot,
    clamps SOCKET_UI_TOP <= 2.45m, verifies anchor parity & maxTris, and bakes COLOR_0.
    """
    manifest = load_manifest()
    model_id = model_root.name
    spec = manifest["models"][model_id]

    descendants = _iter_descendants(model_root)
    meshes = [o for o in descendants if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"Model '{model_id}' has 0 GEO_* meshes")

    # 1. Bake child mesh rotation & scale into vertices so every node has scale == (1,1,1) & det > 0
    bpy.context.view_layer.update()
    for obj in meshes:
        if not obj.name.startswith("GEO_") or not obj.get("fk_validated"):
            raise RuntimeError(f"Unvalidated or non-GEO mesh '{obj.name}' under '{model_id}'")

        # Bake obj's local rotation & scale into mesh data, keeping translation only on pivot if needed
        loc, rot, sca = obj.matrix_local.decompose()
        rs_mat = rot.to_matrix().to_4x4() @ Matrix.Diagonal((sca.x, sca.y, sca.z, 1.0))
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.transform(bm, matrix=rs_mat, verts=bm.verts)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
        obj.rotation_euler = (0.0, 0.0, 0.0)
        obj.scale = (1.0, 1.0, 1.0)
        obj.location = loc
        obj.data.update()

    # Ensure all non-mesh descendants have unit scale
    for obj in descendants:
        if obj.type != "MESH":
            obj.scale = (1.0, 1.0, 1.0)

    bpy.context.view_layer.update()
    root_inv = model_root.matrix_world.inverted_safe()

    # 2. Compute model-space bounds and shift all direct children so bottom-center is at (0, 0, 0) (min_z == 0.0)
    pts: list[Vector] = []
    total_tris = 0
    for obj in meshes:
        obj.data.calc_loop_triangles()
        total_tris += len(obj.data.loop_triangles)
        m_rel = root_inv @ obj.matrix_world
        for v in obj.data.vertices:
            pts.append(m_rel @ v.co)

    min_x, max_x = min(p.x for p in pts), max(p.x for p in pts)
    min_y, max_y = min(p.y for p in pts), max(p.y for p in pts)
    min_z, max_z = min(p.z for p in pts), max(p.z for p in pts)

    shift = Vector((-(min_x + max_x) * 0.5, -(min_y + max_y) * 0.5, -min_z))
    for child in model_root.children:
        if child.type == "MESH" and len(child.children) == 0 and child.location.length_squared < 1e-8:
            bm = bmesh.new()
            bm.from_mesh(child.data)
            bmesh.ops.transform(bm, matrix=Matrix.Translation(shift), verts=bm.verts)
            bm.to_mesh(child.data)
            bm.free()
            child.data.update()
        else:
            child.location = child.location + shift

    bbox_max_z = max_z - min_z
    max_tris_cap = int(spec["maxTris"])
    if total_tris > max_tris_cap:
        raise RuntimeError(f"Model '{model_id}' tris {total_tris} exceeds maxTris {max_tris_cap}")

    # 3. Ensure/clamp SOCKET_UI_TOP at min(bbox_max_z + 0.18, 2.45) and verify manifest anchor parity
    clamped_ui_z = min(round(bbox_max_z + 0.18, 4), 2.45)
    expected_sockets = set(spec["anchors"]["sockets"])
    if "SOCKET_UI_TOP" in expected_sockets:
        ui_sock_name = f"SOCKET_UI_TOP__{model_id}"
        ui_obj = bpy.data.objects.get(ui_sock_name)
        if ui_obj is None:
            ui_obj = add_anchor(model_root, "SOCKET_UI_TOP", (0.0, 0.0, clamped_ui_z))
        else:
            ui_obj.location = (0.0, 0.0, clamped_ui_z)

    # Verify exact parity across all 5 anchor lists
    found_by_cat: dict[str, set[str]] = {"hit": set(), "status": set(), "anim": set(), "sockets": set(), "sfx": set()}
    for obj in _iter_descendants(model_root):
        canon = obj.name.split("__")[0]
        if canon.startswith("GEO_"):
            continue
        elif canon.startswith("HIT_"):
            found_by_cat["hit"].add(canon)
        elif canon.startswith("STATUS_"):
            found_by_cat["status"].add(canon)
        elif canon.startswith("ANIM_"):
            found_by_cat["anim"].add(canon)
        elif canon.startswith("SOCKET_"):
            found_by_cat["sockets"].add(canon)
        elif canon.startswith("SFX_"):
            found_by_cat["sfx"].add(canon)
        else:
            raise RuntimeError(f"Invalid node prefix '{canon}' under '{model_id}'")

    for cat, exp_list in spec["anchors"].items():
        exp_set = set(exp_list)
        got_set = found_by_cat[cat]
        if exp_set != got_set:
            raise RuntimeError(
                f"Anchor mismatch on '{model_id}' category '{cat}': expected {sorted(exp_set)}, got {sorted(got_set)}"
            )

    # 4. Bake COLOR_0 RGBA
    r_var = bake_vertex_channels(model_root, float(spec["motionId"]))

    return {
        "modelId": model_id,
        "tris": total_tris,
        "maxTris": max_tris_cap,
        "height": round(bbox_max_z, 4),
        "rVariance": round(r_var, 4),
    }


def add_subtle_idle_keyframe(anim_obj: bpy.types.Object, kind: str = "spin_z") -> None:
    """Optional lightweight 2-keyframe animation on ANIM_* nodes so export_animations=True has clean channels."""
    anim_obj.rotation_mode = "XYZ"
    if kind == "spin_z":
        anim_obj.rotation_euler = (0.0, 0.0, 0.0)
        anim_obj.keyframe_insert(data_path="rotation_euler", frame=0)
        anim_obj.rotation_euler = (0.0, 0.0, math.pi * 2.0)
        anim_obj.keyframe_insert(data_path="rotation_euler", frame=60)
        anim_obj.rotation_euler = (0.0, 0.0, 0.0)
    elif kind == "bob_z":
        base_loc = anim_obj.location.copy()
        anim_obj.location = base_loc
        anim_obj.keyframe_insert(data_path="location", frame=0)
        anim_obj.location = base_loc + Vector((0.0, 0.0, 0.03))
        anim_obj.keyframe_insert(data_path="location", frame=30)
        anim_obj.location = base_loc
        anim_obj.keyframe_insert(data_path="location", frame=60)


def export_glb(filepath: str | Path, expected_models: Sequence[str] | None = None) -> None:
    """Validates fk_validated guard, material whitelist, and 0 images, then exports GLB via Blender 5.3."""
    out_path = Path(filepath).resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)

    if len(bpy.data.images) > 0:
        raise RuntimeError(f"Embedded textures forbidden! Found {len(bpy.data.images)} images in bpy.data.images")

    mesh_count = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            mesh_count += 1
            if not obj.name.startswith("GEO_"):
                raise RuntimeError(f"Mesh '{obj.name}' violates GEO_* naming rule")
            if obj.get("fk_validated") is not True:
                raise RuntimeError(f"Banned raw mesh detected: '{obj.name}' lacks fk_validated=True")
            if not obj.data.materials:
                raise RuntimeError(f"Mesh '{obj.name}' has no material assigned")
            for mat in obj.data.materials:
                if mat is None or mat.name not in WHITELISTED_MATERIALS:
                    raise RuntimeError(f"Mesh '{obj.name}' uses non-whitelisted material '{mat.name if mat else None}'")
            if "COLOR_0" not in obj.data.color_attributes:
                raise RuntimeError(f"Mesh '{obj.name}' lacks COLOR_0 vertex color attribute")

    if mesh_count == 0:
        raise RuntimeError("export_glb called on empty scene with 0 meshes")

    if expected_models is not None:
        for mid in expected_models:
            if bpy.data.objects.get(mid) is None:
                raise RuntimeError(f"Missing expected model root '{mid}' before export")

    rna_props = {p.identifier for p in bpy.ops.export_scene.gltf.get_rna_type().properties}
    export_kwargs: dict = {
        "filepath": str(out_path),
        "export_format": "GLB",
        "export_yup": True,
        "export_apply": True,
        "export_materials": "EXPORT",
        "export_animations": True,
    }
    if "export_image_format" in rna_props:
        export_kwargs["export_image_format"] = "NONE"
    if "export_vertex_color" in rna_props:
        export_kwargs["export_vertex_color"] = "ACTIVE"
    if "export_active_vertex_color_when_no_material" in rna_props:
        export_kwargs["export_active_vertex_color_when_no_material"] = True
    if "export_extras" in rna_props:
        export_kwargs["export_extras"] = False

    res = bpy.ops.export_scene.gltf(**export_kwargs)
    if "FINISHED" not in res:
        raise RuntimeError(f"Blender glTF export failed: {res}")
    print(f"[FRONTIER_KIT] Exported {out_path.name} ({out_path.stat().st_size} bytes)")
