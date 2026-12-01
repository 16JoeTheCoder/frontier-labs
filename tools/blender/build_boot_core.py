"""Builds boot_core.glb (5 shared character & role kit models).
Models:
  - SK_Char_BaseBody (maxTris: 2400, motionId: 0.5)
  - Char_Role_Researcher (maxTris: 1100, motionId: 0.0)
  - Char_Role_InfraEngineer (maxTris: 1100, motionId: 0.0)
  - Char_Role_SafetyLead (maxTris: 950, motionId: 0.0)
  - Char_Role_BoardMember (maxTris: 1150, motionId: 0.0)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

import frontier_kit as fk  # noqa: E402


def build_base_body() -> dict:
    root = fk.create_model_root("SK_Char_BaseBody")
    parts = []

    # Sneakers (sole + upper)
    for sx in (-0.105, 0.105):
        parts.append(
            fk.beveled_box(
                f"GEO_ShoeSole_{sx:+.2f}",
                size=(0.105, 0.22, 0.035),
                bevel=0.008,
                swatch="CLUTTER_CERAMIC",
                location=(sx, -0.025, 0.018),
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_ShoeUpper_{sx:+.2f}",
                size=(0.098, 0.19, 0.065),
                bevel=0.016,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, -0.015, 0.062),
                taper_top=(0.86, 0.82),
            )
        )
        # Lower & upper legs
        parts.append(
            fk.stylized_limb(
                f"GEO_Calf_{sx:+.2f}",
                (sx, 0.0, 0.09),
                (sx, 0.01, 0.48),
                0.044,
                0.056,
                sides=10,
                swatch="ARCH_SLATE_F2",
            )
        )
        parts.append(
            fk.stylized_limb(
                f"GEO_Thigh_{sx:+.2f}",
                (sx, 0.01, 0.48),
                (sx * 0.92, 0.0, 0.88),
                0.058,
                0.068,
                sides=10,
                swatch="ARCH_SLATE_F2",
            )
        )

    # Pelvis & torso
    parts.append(
        fk.beveled_box(
            "GEO_Pelvis",
            size=(0.31, 0.20, 0.14),
            bevel=0.028,
            segments=2,
            swatch="ARCH_SLATE_F2",
            location=(0.0, 0.0, 0.91),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_Torso",
            size=(0.33, 0.21, 0.40),
            bevel=0.04,
            segments=2,
            swatch="CLUTTER_CERAMIC",
            location=(0.0, 0.0, 1.16),
            taper_top=(1.12, 1.06),
        )
    )

    # Neck, stylized head, ears & sculpted hair cap
    parts.append(
        fk.stylized_cylinder(
            "GEO_Neck",
            radius_bot=0.052,
            radius_top=0.048,
            height=0.09,
            sides=10,
            bevel=0.006,
            swatch="CHAR_SKIN_01",
            location=(0.0, 0.0, 1.39),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_Head",
            size=(0.22, 0.23, 0.24),
            bevel=0.055,
            segments=2,
            swatch="CHAR_SKIN_01",
            location=(0.0, -0.005, 1.54),
        )
    )
    for sx in (-0.115, 0.115):
        parts.append(
            fk.beveled_box(
                f"GEO_Ear_{sx:+.2f}",
                size=(0.03, 0.045, 0.055),
                bevel=0.01,
                swatch="CHAR_SKIN_01",
                location=(sx, 0.005, 1.53),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_HairCap",
            size=(0.235, 0.245, 0.11),
            bevel=0.038,
            segments=2,
            swatch="F2_WALNUT_DARK",
            location=(0.0, 0.01, 1.655),
            taper_top=(0.92, 0.92),
        )
    )

    # Articulated arms & hands
    for sx, side_tag in ((-1.0, "L"), (1.0, "R")):
        parts.append(
            fk.stylized_limb(
                f"GEO_UpperArm_{side_tag}",
                (sx * 0.205, 0.0, 1.32),
                (sx * 0.235, -0.02, 1.06),
                0.046,
                0.040,
                sides=10,
                swatch="CLUTTER_CERAMIC",
            )
        )
        parts.append(
            fk.stylized_limb(
                f"GEO_Forearm_{side_tag}",
                (sx * 0.235, -0.02, 1.06),
                (sx * 0.23, -0.09, 0.86),
                0.039,
                0.032,
                sides=10,
                swatch="CHAR_SKIN_01",
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_Hand_{side_tag}",
                size=(0.055, 0.075, 0.075),
                bevel=0.016,
                swatch="CHAR_SKIN_01",
                location=(sx * 0.23, -0.105, 0.83),
            )
        )

    fk.join_kit_meshes("GEO_SK_Char_BaseBody", parts, parent=root)

    fk.add_anchor(root, "HIT_Char_Root", (0.0, 0.0, 0.86))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 1.90))
    fk.add_anchor(root, "SOCKET_Head", (0.0, -0.01, 1.54))
    fk.add_anchor(root, "SOCKET_Chest", (0.0, -0.11, 1.18))
    fk.add_anchor(root, "SOCKET_HandR", (0.23, -0.11, 0.84))
    fk.add_anchor(root, "SOCKET_HandL", (-0.23, -0.11, 0.84))
    fk.add_anchor(root, "SFX_FootstepRoot", (0.0, 0.0, 0.04))

    return fk.finalize_model(root)


def build_role_researcher() -> dict:
    root = fk.create_model_root("Char_Role_Researcher")
    parts = []

    # Cozy AI researcher hoodie + kangaroo pocket + draped hood + headphone band + tablet
    parts.append(
        fk.beveled_box(
            "GEO_HoodieBody",
            size=(0.38, 0.25, 0.44),
            bevel=0.038,
            segments=2,
            swatch="CHAR_HOODIE_BLUE",
            location=(0.0, 0.0, 0.25),
            taper_top=(1.08, 1.04),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_KangarooPocket",
            size=(0.24, 0.045, 0.13),
            bevel=0.012,
            swatch="CHAR_HOODIE_BLUE",
            location=(0.0, -0.13, 0.12),
            taper_top=(0.84, 0.9),
        )
    )
    parts.append(
        fk.stylized_torus_ring(
            "GEO_HoodCollar",
            major_radius=0.115,
            minor_radius=0.036,
            major_segs=16,
            minor_segs=8,
            swatch="CHAR_HOODIE_BLUE",
            location=(0.0, 0.02, 0.48),
            rotation=(math.radians(-12.0), 0.0, 0.0),
        )
    )
    for sx in (-0.22, 0.22):
        parts.append(
            fk.stylized_limb(
                f"GEO_Sleeve_{sx:+.2f}",
                (sx, 0.0, 0.42),
                (sx * 1.12, -0.04, 0.16),
                0.054,
                0.046,
                sides=8,
                swatch="CHAR_HOODIE_BLUE",
            )
        )
    # Glasses & headphones at head zone
    parts.append(
        fk.beveled_box(
            "GEO_GlassesFrame",
            size=(0.19, 0.03, 0.052),
            bevel=0.006,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.0, -0.12, 0.62),
        )
    )
    for sx in (-0.125, 0.125):
        parts.append(
            fk.stylized_cylinder(
                f"GEO_EarCup_{sx:+.2f}",
                radius_bot=0.042,
                radius_top=0.038,
                height=0.032,
                sides=10,
                bevel=0.006,
                swatch="F1_CHROME_BRUSHED",
                location=(sx, 0.0, 0.62),
                rotation=(0.0, math.radians(90.0), 0.0),
            )
        )
    # Research tablet in right hand
    parts.append(
        fk.beveled_box(
            "GEO_TabletChassis",
            size=(0.16, 0.21, 0.016),
            bevel=0.004,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.22, -0.16, 0.11),
            rotation=(math.radians(32.0), 0.0, math.radians(-12.0)),
        )
    )
    parts.append(
        fk.screen_panel(
            "GEO_TabletScreen",
            width=0.135,
            height=0.18,
            thickness=0.006,
            band=1,
            location=(0.22, -0.166, 0.115),
            rotation=(math.radians(58.0), 0.0, math.radians(-12.0)),
        )
    )

    fk.join_kit_meshes("GEO_Char_Role_Researcher", parts, parent=root)
    fk.add_anchor(root, "SOCKET_Chest", (0.0, -0.13, 0.28))
    fk.add_anchor(root, "SOCKET_Head", (0.0, -0.02, 0.62))
    fk.add_anchor(root, "SOCKET_HandR", (0.22, -0.16, 0.11))
    return fk.finalize_model(root)


def build_role_infra_engineer() -> dict:
    root = fk.create_model_root("Char_Role_InfraEngineer")
    parts = []

    parts.append(
        fk.beveled_box(
            "GEO_UtilityVest",
            size=(0.39, 0.26, 0.43),
            bevel=0.032,
            segments=2,
            swatch="CHAR_VEST_OLIVE",
            location=(0.0, 0.0, 0.28),
            taper_top=(1.04, 1.02),
        )
    )
    # High-vis amber safety stripes & utility pouches
    for sx in (-0.11, 0.11):
        parts.append(
            fk.beveled_box(
                f"GEO_HazardStripe_{sx:+.2f}",
                size=(0.045, 0.27, 0.36),
                bevel=0.005,
                swatch="B1_HAZARD_AMBER",
                location=(sx, 0.0, 0.30),
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_ToolPouch_{sx:+.2f}",
                size=(0.09, 0.055, 0.11),
                bevel=0.01,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, -0.135, 0.14),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_ToolBelt",
            size=(0.41, 0.28, 0.055),
            bevel=0.008,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.0, 0.0, 0.06),
        )
    )
    # Engineer comms visor & diagnostic meter
    parts.append(
        fk.beveled_box(
            "GEO_DiagnosticMeter",
            size=(0.12, 0.04, 0.18),
            bevel=0.008,
            swatch="B1_BUSWAY_STEEL",
            location=(0.23, -0.15, 0.16),
            rotation=(math.radians(24.0), 0.0, 0.0),
        )
    )
    parts.append(
        fk.screen_panel(
            "GEO_MeterScreen",
            width=0.09,
            height=0.10,
            thickness=0.006,
            band=0,
            location=(0.23, -0.172, 0.175),
            rotation=(math.radians(24.0), 0.0, 0.0),
        )
    )
    parts.append(
        fk.cable_spline_tube(
            "GEO_ProbeCable",
            points=[(0.16, -0.12, 0.06), (0.22, -0.18, 0.03), (0.25, -0.15, 0.11)],
            radius=0.011,
            sides=6,
            subdiv_per_seg=3,
            swatch="B1_COOLANT_COLD",
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_HeadsetVisor",
            size=(0.24, 0.24, 0.05),
            bevel=0.012,
            swatch="B1_BUSWAY_STEEL",
            location=(0.0, 0.0, 0.66),
        )
    )

    fk.join_kit_meshes("GEO_Char_Role_InfraEngineer", parts, parent=root)
    fk.add_anchor(root, "SOCKET_Chest", (0.0, -0.14, 0.30))
    fk.add_anchor(root, "SOCKET_HandR", (0.23, -0.16, 0.16))
    return fk.finalize_model(root)


def build_role_safety_lead() -> dict:
    root = fk.create_model_root("Char_Role_SafetyLead")
    parts = []

    # Structured plum safety jacket + lapels + glowing clearance badge + evaluation clipboard
    parts.append(
        fk.beveled_box(
            "GEO_SafetyCoat",
            size=(0.37, 0.24, 0.46),
            bevel=0.03,
            segments=2,
            swatch="CHAR_SAFETY_PLUM",
            location=(0.0, 0.0, 0.24),
            taper_top=(1.05, 1.03),
        )
    )
    for sx, rot_z in ((-0.065, -14.0), (0.065, 14.0)):
        parts.append(
            fk.beveled_box(
                f"GEO_Lapel_{sx:+.2f}",
                size=(0.055, 0.028, 0.24),
                bevel=0.005,
                swatch="CHAR_SAFETY_PLUM",
                location=(sx, -0.125, 0.33),
                rotation=(0.0, math.radians(rot_z), 0.0),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_ClearanceBadge",
            size=(0.065, 0.016, 0.085),
            bevel=0.003,
            swatch="EMIS_CYAN",
            mat="MAT_EMISSIVE",
            location=(-0.09, -0.132, 0.31),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_BrowGlasses",
            size=(0.185, 0.03, 0.045),
            bevel=0.005,
            swatch="F2_BRASS_SATIN",
            location=(0.0, -0.115, 0.64),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_EvalClipboard",
            size=(0.17, 0.23, 0.016),
            bevel=0.004,
            swatch="F1_DESK_MAPLE",
            location=(0.21, -0.15, 0.14),
            rotation=(math.radians(38.0), 0.0, math.radians(-10.0)),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_EvalPaper",
            size=(0.145, 0.195, 0.008),
            bevel=0.002,
            swatch="CLUTTER_CERAMIC",
            location=(0.21, -0.156, 0.148),
            rotation=(math.radians(38.0), 0.0, math.radians(-10.0)),
        )
    )

    fk.join_kit_meshes("GEO_Char_Role_SafetyLead", parts, parent=root)
    fk.add_anchor(root, "SOCKET_Chest", (0.0, -0.13, 0.30))
    fk.add_anchor(root, "SOCKET_Head", (0.0, -0.02, 0.64))
    fk.add_anchor(root, "SOCKET_HandR", (0.21, -0.15, 0.14))
    return fk.finalize_model(root)


def build_role_board_member() -> dict:
    root = fk.create_model_root("Char_Role_BoardMember")
    parts = []

    # Tailored charcoal blazer + crisp dress shirt V + brass lapel pin + cognac folio
    parts.append(
        fk.beveled_box(
            "GEO_BlazerBody",
            size=(0.40, 0.25, 0.48),
            bevel=0.032,
            segments=2,
            swatch="CHAR_BLAZER_CHARCOAL",
            location=(0.0, 0.0, 0.26),
            taper_top=(1.08, 1.04),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_ShirtFront",
            size=(0.11, 0.025, 0.22),
            bevel=0.005,
            swatch="CLUTTER_CERAMIC",
            location=(0.0, -0.125, 0.37),
            taper_top=(1.2, 1.0),
        )
    )
    for sx in (-0.23, 0.23):
        parts.append(
            fk.stylized_limb(
                f"GEO_BlazerSleeve_{sx:+.2f}",
                (sx, 0.0, 0.46),
                (sx * 1.08, -0.04, 0.14),
                0.056,
                0.046,
                sides=8,
                swatch="CHAR_BLAZER_CHARCOAL",
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_BrassPin",
            size=(0.028, 0.018, 0.028),
            bevel=0.005,
            swatch="F2_BRASS_SATIN",
            location=(-0.095, -0.132, 0.39),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_ExecCuffCollar",
            size=(0.16, 0.16, 0.06),
            bevel=0.012,
            swatch="CLUTTER_CERAMIC",
            location=(0.0, 0.0, 0.69),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_LeatherFolio",
            size=(0.22, 0.045, 0.17),
            bevel=0.01,
            swatch="F2_LEATHER_COGNAC",
            location=(0.24, -0.11, 0.12),
            rotation=(0.0, 0.0, math.radians(-10.0)),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_FolioClasp",
            size=(0.04, 0.052, 0.03),
            bevel=0.005,
            swatch="F2_BRASS_SATIN",
            location=(0.24, -0.11, 0.19),
            rotation=(0.0, 0.0, math.radians(-10.0)),
        )
    )

    fk.join_kit_meshes("GEO_Char_Role_BoardMember", parts, parent=root)
    fk.add_anchor(root, "SOCKET_Chest", (0.0, -0.13, 0.32))
    fk.add_anchor(root, "SOCKET_HandR", (0.24, -0.11, 0.12))
    return fk.finalize_model(root)


def main() -> None:
    argv = sys.argv
    out_file = (
        Path(argv[argv.index("--") + 1])
        if "--" in argv and len(argv) > argv.index("--") + 1
        else KIT_DIR / "exports/raw/boot_core.glb"
    )

    fk.clear_scene()
    models = [
        build_base_body(),
        build_role_researcher(),
        build_role_infra_engineer(),
        build_role_safety_lead(),
        build_role_board_member(),
    ]
    for m in models:
        print(f"  [boot_core] {m['modelId']}: {m['tris']}/{m['maxTris']} tris | h={m['height']}m | varR={m['rVariance']}")

    fk.export_glb(out_file, [m["modelId"] for m in models])


if __name__ == "__main__":
    main()
