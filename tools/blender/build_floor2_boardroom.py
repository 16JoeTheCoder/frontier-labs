"""Builds floor2_boardroom.glb (3 Floor 2 Executive Boardroom models).
Models:
  - F2_BoardTable_Cantilever (maxTris: 1400, motionId: 0.0)
  - F2_Pendant_SculpturalRing (maxTris: 650, motionId: 0.0)
  - F2_Window_SFBayPanorama (maxTris: 1100, motionId: 0.0)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

import frontier_kit as fk  # noqa: E402


def build_board_table() -> dict:
    root = fk.create_model_root("F2_BoardTable_Cantilever")
    parts = [
        fk.cantilever_slab(
            "GEO_BoardTableSlab",
            length=3.80,
            width=1.40,
            thickness=0.075,
            support_height=0.76,
            bevel=0.02,
            swatch_top="F2_WALNUT_DARK",
            swatch_base="F2_BRASS_SATIN",
            location=(0.0, 0.0, 0.0),
        ),
        # Center recessed conference trough + console screen
        fk.beveled_box(
            "GEO_MediaTrough",
            size=(1.90, 0.22, 0.025),
            bevel=0.005,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, 0.0, 0.762),
        ),
        fk.screen_panel(
            "GEO_ConferencePad",
            width=0.34,
            height=0.16,
            thickness=0.012,
            band=3,
            location=(-0.55, 0.0, 0.78),
            rotation=(math.radians(78.0), 0.0, 0.0),
        ),
    ]

    # 4 cognac leather executive desk blotters aligned with BoardSeat_01..04
    for sx in (-1.05, 1.05):
        for sy in (-0.44, 0.44):
            parts.append(
                fk.beveled_box(
                    f"GEO_LeatherBlotter_{sx:+.2f}_{sy:+.2f}",
                    size=(0.52, 0.34, 0.010),
                    bevel=0.003,
                    swatch="F2_LEATHER_COGNAC",
                    location=(sx, sy, 0.764),
                )
            )

    fk.join_kit_meshes("GEO_F2_BoardTable_Main", parts, parent=root)

    glow_piv = fk.add_anchor(root, "STATUS_TableGlowStrip", (0.0, 0.0, 0.715))
    fk.beveled_box(
        "GEO_F2_TableEdgeGlow",
        size=(3.68, 1.28, 0.018),
        bevel=0.004,
        swatch="EMIS_AMBER",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=glow_piv,
    )

    fk.add_anchor(root, "HIT_F2_BoardTable_Cantilever", (0.0, 0.0, 0.40))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 0.96))
    fk.add_anchor(root, "SOCKET_BoardSeat_01", (-1.05, -0.92, 0.0))
    fk.add_anchor(root, "SOCKET_BoardSeat_02", (1.05, -0.92, 0.0))
    fk.add_anchor(root, "SOCKET_BoardSeat_03", (-1.05, 0.92, 0.0))
    fk.add_anchor(root, "SOCKET_BoardSeat_04", (1.05, 0.92, 0.0))

    return fk.finalize_model(root)


def build_pendant_ring() -> dict:
    root = fk.create_model_root("F2_Pendant_SculpturalRing")
    parts = [
        fk.stylized_torus_ring(
            "GEO_OuterBrassHalo",
            major_radius=0.86,
            minor_radius=0.042,
            major_segs=18,
            minor_segs=6,
            swatch="F2_BRASS_SATIN",
            location=(0.0, 0.0, 0.05),
        ),
        fk.stylized_cylinder(
            "GEO_CeilingCanopy",
            radius_bot=0.12,
            radius_top=0.14,
            height=0.03,
            sides=10,
            bevel=0.004,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, 0.0, 0.135),
        ),
    ]
    for i in range(3):
        ang = math.radians(i * 120.0)
        parts.append(
            fk.cable_spline_tube(
                f"GEO_SuspensionWire_{i}",
                points=[(0.0, 0.0, 0.13), (math.cos(ang) * 0.84, math.sin(ang) * 0.84, 0.06)],
                radius=0.006,
                sides=5,
                subdiv_per_seg=1,
                swatch="F2_BRASS_SATIN",
            )
        )
    fk.join_kit_meshes("GEO_F2_Pendant_Main", parts, parent=root)

    halo_piv = fk.add_anchor(root, "STATUS_HaloDimmer", (0.0, 0.0, 0.035))
    fk.stylized_torus_ring(
        "GEO_F2_PendantDiffuser",
        major_radius=0.81,
        minor_radius=0.026,
        major_segs=18,
        minor_segs=5,
        swatch="EMIS_AMBER",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=halo_piv,
    )

    return fk.finalize_model(root)


def build_window_panorama() -> dict:
    root = fk.create_model_root("F2_Window_SFBayPanorama")
    parts = [
        # Sill bench + top header + SF brick side pilasters + mullions
        fk.beveled_box(
            "GEO_WalnutWindowSill",
            size=(4.00, 0.25, 0.10),
            bevel=0.015,
            swatch="F2_WALNUT_DARK",
            location=(0.0, 0.0, 0.05),
        ),
        fk.beveled_box(
            "GEO_WindowHeader",
            size=(4.00, 0.24, 0.10),
            bevel=0.015,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, 0.0, 2.95),
        ),
    ]
    for sx in (-1.93, 1.93):
        parts.append(
            fk.beveled_box(
                f"GEO_BrickPilaster_{sx:+.2f}",
                size=(0.14, 0.24, 2.80),
                bevel=0.015,
                swatch="ARCH_BRICK_SF",
                location=(sx, 0.0, 1.50),
            )
        )
    for mx in (-0.64, 0.64):
        parts.append(
            fk.beveled_box(
                f"GEO_VertMullion_{mx:+.2f}",
                size=(0.055, 0.18, 2.80),
                bevel=0.008,
                swatch="ARCH_MULLION_DARK",
                location=(mx, -0.02, 1.50),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_TransomBar",
            size=(3.72, 0.16, 0.05),
            bevel=0.008,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, -0.02, 2.22),
        )
    )

    # Stylized SF Bay horizon shadowbox backdrop + iconic bridge tower silhouette + glass panes
    parts.append(
        fk.beveled_box(
            "GEO_BayHorizonBackdrop",
            size=(3.74, 0.03, 2.80),
            bevel=0.005,
            swatch="F2_BAY_HORIZON",
            location=(0.0, 0.09, 1.50),
        )
    )
    for tx in (-0.95, 0.25):
        parts.append(
            fk.beveled_box(
                f"GEO_BridgeTower_{tx:+.2f}",
                size=(0.08, 0.025, 0.95),
                bevel=0.006,
                swatch="F1_ESPRESSO_RED",
                location=(tx, 0.06, 0.85),
                taper_top=(0.65, 1.0),
            )
        )
    parts.append(
        fk.cable_spline_tube(
            "GEO_BridgeSpanCable",
            points=[(-1.65, 0.06, 0.92), (-0.95, 0.06, 1.28), (-0.35, 0.06, 0.72), (0.25, 0.06, 1.28), (1.55, 0.06, 0.78)],
            radius=0.014,
            sides=5,
            subdiv_per_seg=3,
            swatch="F1_ESPRESSO_RED",
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_PanoramaGlass",
            size=(3.72, 0.024, 2.78),
            bevel=0.004,
            swatch="F2_BAY_HORIZON",
            mat="MAT_GLASS",
            location=(0.0, -0.04, 1.50),
        )
    )

    fk.join_kit_meshes("GEO_F2_Window_Main", parts, parent=root)

    fk.add_anchor(root, "SFX_CityAmbient", (0.0, -0.06, 1.50))

    return fk.finalize_model(root)


def main() -> None:
    argv = sys.argv
    out_file = (
        Path(argv[argv.index("--") + 1])
        if "--" in argv and len(argv) > argv.index("--") + 1
        else KIT_DIR / "exports/raw/floor2_boardroom.glb"
    )

    fk.clear_scene()
    models = [
        build_board_table(),
        build_pendant_ring(),
        build_window_panorama(),
    ]
    for m in models:
        print(
            f"  [floor2_boardroom] {m['modelId']}: {m['tris']}/{m['maxTris']} tris | h={m['height']}m | varR={m['rVariance']}"
        )

    fk.export_glb(out_file, [m["modelId"] for m in models])


if __name__ == "__main__":
    main()
