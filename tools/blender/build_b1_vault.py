"""Builds b1_vault.glb (3 Basement B1 Compute Vault models).
Models:
  - B1_Rack_GPUNode_42U (maxTris: 2200, motionId: 0.5)
  - B1_Cooling_CDU_ChillerUnit (maxTris: 1900, motionId: 0.75)
  - B1_Overhead_Busway_Junction (maxTris: 950, motionId: 0.0)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

import frontier_kit as fk  # noqa: E402


def build_gpu_rack_42u() -> dict:
    root = fk.create_model_root("B1_Rack_GPUNode_42U")
    parts = []

    # Heavy leveled corner feet + chamfered 42U steel enclosure + recessed interior bay
    for sx in (-0.36, 0.36):
        for sy in (-0.44, 0.44):
            parts.append(
                fk.stylized_cylinder(
                    f"GEO_RackFoot_{sx:+.2f}_{sy:+.2f}",
                    radius_bot=0.042,
                    radius_top=0.032,
                    height=0.05,
                    sides=8,
                    bevel=0.004,
                    swatch="B1_BUSWAY_STEEL",
                    location=(sx, sy, 0.025),
                )
            )

    # Outer frame walls (left, right, top, bottom) leaving deep front bay & rear louver
    parts.append(
        fk.beveled_box(
            "GEO_RackBaseSlab",
            size=(0.85, 1.05, 0.08),
            bevel=0.015,
            swatch="B1_RACK_CHASSIS",
            location=(0.0, 0.0, 0.09),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_RackTopCap",
            size=(0.85, 1.05, 0.09),
            bevel=0.018,
            swatch="B1_RACK_CHASSIS",
            location=(0.0, 0.0, 2.08),
        )
    )
    for sx in (-0.385, 0.385):
        parts.append(
            fk.beveled_box(
                f"GEO_RackSideWall_{sx:+.2f}",
                size=(0.08, 1.02, 1.92),
                bevel=0.014,
                swatch="B1_RACK_CHASSIS",
                location=(sx, 0.0, 1.08),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_RackCoreBay",
            size=(0.69, 0.78, 1.90),
            bevel=0.01,
            swatch="B1_RACK_RECESS",
            location=(0.0, 0.04, 1.08),
        )
    )

    # Rear recessed exhaust vent panel
    parts.append(
        fk.recessed_vent_panel(
            "GEO_RackRearVent",
            width=0.72,
            height=1.78,
            depth=0.06,
            frame_border=0.05,
            slats=8,
            swatch_frame="B1_RACK_CHASSIS",
            swatch_recess="B1_RACK_RECESS",
            location=(0.0, 0.49, 1.08),
        )
    )

    # 6 stacked liquid-cooled GPU compute node sleds + amber ejector handles + telemetry OLED
    for i in range(6):
        bz = 0.30 + i * 0.285
        parts.append(
            fk.beveled_box(
                f"GEO_GpuBlade_{i}",
                size=(0.64, 0.16, 0.22),
                bevel=0.01,
                swatch="B1_BUSWAY_STEEL",
                location=(0.0, -0.36, bz),
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_BladeLatch_{i}",
                size=(0.045, 0.03, 0.16),
                bevel=0.004,
                swatch="B1_HAZARD_AMBER",
                location=(-0.28, -0.45, bz),
            )
        )
    parts.append(
        fk.screen_panel(
            "GEO_RackKvmStrip",
            width=0.44,
            height=0.14,
            thickness=0.01,
            band=0,
            location=(0.04, -0.452, 1.92),
        )
    )

    # Cold & hot vertical coolant manifold pipes + top manifold block
    parts.append(
        fk.cable_spline_tube(
            "GEO_ColdManifold",
            points=[(-0.29, -0.30, 0.18), (-0.29, -0.30, 1.95), (-0.18, 0.0, 2.14)],
            radius=0.022,
            sides=6,
            subdiv_per_seg=2,
            swatch="B1_COOLANT_COLD",
        )
    )
    parts.append(
        fk.cable_spline_tube(
            "GEO_HotManifold",
            points=[(0.29, -0.30, 0.18), (0.29, -0.30, 1.95), (0.18, 0.0, 2.14)],
            radius=0.022,
            sides=6,
            subdiv_per_seg=2,
            swatch="B1_COOLANT_HOT",
        )
    )

    fk.join_kit_meshes("GEO_B1_Rack_Main", parts, parent=root)

    # ANIM_RackDoor: hinged front security glass/frame door
    door_piv = fk.add_anchor(root, "ANIM_RackDoor", (-0.39, -0.51, 1.08))
    door_parts = [
        fk.beveled_box(
            "GEO_RackDoorGlass",
            size=(0.74, 0.022, 1.88),
            bevel=0.005,
            swatch="B1_RACK_CHASSIS",
            mat="MAT_GLASS",
            location=(0.39, 0.0, 0.0),
        ),
        fk.beveled_box(
            "GEO_RackDoorHandle",
            size=(0.032, 0.042, 0.28),
            bevel=0.006,
            swatch="B1_HAZARD_AMBER",
            location=(0.71, -0.02, 0.0),
        ),
    ]
    fk.join_kit_meshes("GEO_B1_Rack_Door", door_parts, parent=door_piv)

    # ANIM_RackFan_01: top exhaust turbine rotor
    fan_piv = fk.add_anchor(root, "ANIM_RackFan_01", (0.0, 0.18, 2.13))
    fan_parts = [
        fk.stylized_cylinder(
            "GEO_FanHub",
            radius_bot=0.055,
            radius_top=0.055,
            height=0.035,
            sides=8,
            bevel=0.005,
            swatch="B1_BUSWAY_STEEL",
            location=(0.0, 0.0, 0.0),
        )
    ]
    for b_idx in range(4):
        ang = math.radians(b_idx * 90.0)
        bx, by = math.cos(ang) * 0.11, math.sin(ang) * 0.11
        fan_parts.append(
            fk.beveled_box(
                f"GEO_FanBlade_{b_idx}",
                size=(0.14, 0.045, 0.012),
                bevel=0.003,
                swatch="B1_BUSWAY_STEEL",
                location=(bx, by, 0.0),
                rotation=(math.radians(22.0), 0.0, ang),
            )
        )
    fk.join_kit_meshes("GEO_B1_Rack_FanRotor", fan_parts, parent=fan_piv)
    fk.add_subtle_idle_keyframe(fan_piv, "spin_z")

    # STATUS_LoadBar & STATUS_ThermalGlow
    load_piv = fk.add_anchor(root, "STATUS_LoadBar", (-0.385, -0.52, 1.08))
    fk.beveled_box(
        "GEO_B1_Rack_LoadBar",
        size=(0.026, 0.022, 1.56),
        bevel=0.004,
        swatch="EMIS_CYAN",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=load_piv,
    )

    therm_piv = fk.add_anchor(root, "STATUS_ThermalGlow", (0.385, -0.52, 1.08))
    fk.beveled_box(
        "GEO_B1_Rack_ThermalGlow",
        size=(0.026, 0.022, 1.56),
        bevel=0.004,
        swatch="EMIS_AMBER",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=therm_piv,
    )

    fk.add_anchor(root, "HIT_B1_Rack_GPUNode_42U", (0.0, 0.0, 1.08))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 2.33))
    fk.add_anchor(root, "SOCKET_TopManifold", (0.0, 0.0, 2.15))
    fk.add_anchor(root, "SFX_RackHum", (0.0, -0.35, 1.15))

    return fk.finalize_model(root)


def build_cooling_cdu() -> dict:
    root = fk.create_model_root("B1_Cooling_CDU_ChillerUnit")
    parts = []

    # Heavy anti-vibration plinth + hazard stripe + twin-bay chiller housing
    parts.append(
        fk.beveled_box(
            "GEO_CduPlinth",
            size=(1.40, 0.95, 0.12),
            bevel=0.018,
            swatch="B1_RACK_CHASSIS",
            location=(0.0, 0.0, 0.06),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_CduHazardTrim",
            size=(1.41, 0.96, 0.04),
            bevel=0.005,
            swatch="B1_HAZARD_AMBER",
            location=(0.0, 0.0, 0.13),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_CduCabinet",
            size=(0.82, 0.90, 1.62),
            bevel=0.025,
            segments=2,
            swatch="B1_BUSWAY_STEEL",
            location=(-0.26, 0.0, 0.95),
        )
    )
    parts.append(
        fk.recessed_vent_panel(
            "GEO_CduIntakeGrille",
            width=0.66,
            height=1.18,
            depth=0.055,
            frame_border=0.045,
            slats=7,
            swatch_frame="B1_RACK_CHASSIS",
            swatch_recess="B1_RACK_RECESS",
            location=(-0.26, -0.45, 0.84),
        )
    )
    parts.append(
        fk.screen_panel(
            "GEO_CduPlcScreen",
            width=0.34,
            height=0.20,
            thickness=0.012,
            band=3,
            location=(-0.26, -0.458, 1.58),
        )
    )

    # Exposed twin stainless heat-exchanger vessels + supply/return coolant loops
    for sy, sw_pipe, sx_hdr in ((-0.20, "B1_COOLANT_COLD", -0.42), (0.20, "B1_COOLANT_HOT", 0.42)):
        parts.append(
            fk.stylized_cylinder(
                f"GEO_ExchangerTank_{sy:+.2f}",
                radius_bot=0.17,
                radius_top=0.17,
                height=1.46,
                sides=12,
                bevel=0.018,
                swatch="F1_CHROME_BRUSHED",
                location=(0.40, sy, 0.86),
            )
        )
        parts.append(
            fk.cable_spline_tube(
                f"GEO_HeaderPipe_{sy:+.2f}",
                points=[(0.40, sy, 1.58), (0.40, sy, 1.84), (sx_hdr, 0.10, 1.89)],
                radius=0.038,
                sides=8,
                subdiv_per_seg=3,
                swatch=sw_pipe,
            )
        )

    fk.join_kit_meshes("GEO_B1_Cooling_CDU_Main", parts, parent=root)

    gauge_piv = fk.add_anchor(root, "STATUS_CoolantGauge", (0.40, -0.38, 1.18))
    fk.beveled_box(
        "GEO_B1_CoolantSightBar",
        size=(0.045, 0.03, 0.52),
        bevel=0.006,
        swatch="EMIS_CYAN",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=gauge_piv,
    )

    steam_piv = fk.add_anchor(root, "ANIM_SteamQuad", (0.40, 0.0, 1.66))
    fk.steam_wisps("GEO_B1_Cdu_Vapor", width=0.26, height=0.26, location=(0.0, 0.0, 0.0), parent=steam_piv)
    fk.add_subtle_idle_keyframe(steam_piv, "bob_z")

    fk.add_anchor(root, "HIT_B1_Cooling_CDU", (0.0, 0.0, 0.95))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 2.08))
    fk.add_anchor(root, "SOCKET_PipeIn", (-0.42, 0.10, 1.90))
    fk.add_anchor(root, "SOCKET_PipeOut", (0.42, 0.10, 1.90))
    fk.add_anchor(root, "SFX_CoolantPump", (0.20, -0.20, 0.78))

    return fk.finalize_model(root)


def build_overhead_busway() -> dict:
    root = fk.create_model_root("B1_Overhead_Busway_Junction")
    parts = [
        fk.beveled_box(
            "GEO_BuswayDuct",
            size=(2.00, 0.24, 0.18),
            bevel=0.015,
            swatch="B1_BUSWAY_STEEL",
            location=(0.0, -0.08, 0.22),
        ),
        fk.beveled_box(
            "GEO_TapOffJunction",
            size=(0.46, 0.32, 0.30),
            bevel=0.018,
            swatch="B1_RACK_CHASSIS",
            location=(0.0, -0.06, 0.16),
        ),
        fk.beveled_box(
            "GEO_BreakerSwitch",
            size=(0.08, 0.04, 0.14),
            bevel=0.005,
            swatch="B1_HAZARD_AMBER",
            location=(0.12, -0.23, 0.16),
        ),
        fk.cable_spline_tube(
            "GEO_BusColdPipe",
            points=[(-1.00, 0.14, 0.24), (0.0, 0.14, 0.24), (1.00, 0.14, 0.24)],
            radius=0.032,
            sides=8,
            subdiv_per_seg=2,
            swatch="B1_COOLANT_COLD",
        ),
        fk.cable_spline_tube(
            "GEO_BusHotPipe",
            points=[(-1.00, 0.22, 0.14), (0.0, 0.22, 0.14), (1.00, 0.22, 0.14)],
            radius=0.032,
            sides=8,
            subdiv_per_seg=2,
            swatch="B1_COOLANT_HOT",
        ),
    ]
    for hx in (-0.75, 0.75):
        parts.append(
            fk.beveled_box(
                f"GEO_HangerBracket_{hx:+.2f}",
                size=(0.06, 0.48, 0.34),
                bevel=0.008,
                swatch="ARCH_MULLION_DARK",
                location=(hx, 0.02, 0.18),
            )
        )

    fk.join_kit_meshes("GEO_B1_Busway_Main", parts, parent=root)

    pwr_piv = fk.add_anchor(root, "STATUS_PowerFlow", (0.0, -0.23, 0.22))
    fk.beveled_box(
        "GEO_B1_Busway_PowerLED",
        size=(1.65, 0.018, 0.028),
        bevel=0.004,
        swatch="EMIS_GREEN",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=pwr_piv,
    )

    fk.add_anchor(root, "SOCKET_DropWhip_01", (0.0, -0.06, 0.02))

    return fk.finalize_model(root)


def main() -> None:
    argv = sys.argv
    out_file = (
        Path(argv[argv.index("--") + 1])
        if "--" in argv and len(argv) > argv.index("--") + 1
        else KIT_DIR / "exports/raw/b1_vault.glb"
    )

    fk.clear_scene()
    models = [
        build_gpu_rack_42u(),
        build_cooling_cdu(),
        build_overhead_busway(),
    ]
    for m in models:
        print(f"  [b1_vault] {m['modelId']}: {m['tris']}/{m['maxTris']} tris | h={m['height']}m | varR={m['rVariance']}")

    fk.export_glb(out_file, [m["modelId"] for m in models])


if __name__ == "__main__":
    main()
