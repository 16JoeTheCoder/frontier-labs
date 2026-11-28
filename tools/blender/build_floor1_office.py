"""Builds floor1_office.glb (7 Floor 1 AI Lab Office models).
Models:
  - F1_Desk_StandingDual (maxTris: 1150, motionId: 0.0)
  - F1_Espresso_Station (maxTris: 1600, motionId: 0.75)
  - F1_WarRoom_HuddlePod (maxTris: 1500, motionId: 0.0)
  - F1_Whiteboard_Rolling (maxTris: 750, motionId: 0.0)
  - F1_Clutter_Tier1_Scrappy (maxTris: 240, motionId: 0.0)
  - F1_Clutter_Tier2_SeriesA (maxTris: 300, motionId: 0.0)
  - F1_Clutter_Tier3_Unicorn (maxTris: 350, motionId: 0.0)
"""

from __future__ import annotations

import math
import sys
from pathlib import Path

KIT_DIR = Path(__file__).resolve().parent
if str(KIT_DIR) not in sys.path:
    sys.path.insert(0, str(KIT_DIR))

import frontier_kit as fk  # noqa: E402


def build_desk_standing_dual() -> dict:
    root = fk.create_model_root("F1_Desk_StandingDual")
    parts = []

    # Motorized standing desk T-legs + foot glides + under-desk cable tray
    for sx in (-0.64, 0.64):
        parts.append(
            fk.beveled_box(
                f"GEO_DeskFoot_{sx:+.2f}",
                size=(0.08, 0.68, 0.032),
                bevel=0.008,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, 0.0, 0.016),
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_DeskColumn_{sx:+.2f}",
                size=(0.065, 0.09, 0.70),
                bevel=0.008,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, 0.06, 0.37),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_DeskCrossbeam",
            size=(1.32, 0.14, 0.055),
            bevel=0.008,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.0, 0.08, 0.69),
        )
    )
    parts.append(
        fk.recessed_vent_panel(
            "GEO_CableTray",
            width=0.95,
            height=0.14,
            depth=0.08,
            frame_border=0.02,
            slats=3,
            swatch_frame="F1_FRAME_MATTE_BLK",
            swatch_recess="B1_RACK_RECESS",
            location=(0.0, 0.22, 0.64),
        )
    )
    parts.append(
        fk.cable_spline_tube(
            "GEO_PowerDropCable",
            points=[(0.48, 0.22, 0.64), (0.56, 0.25, 0.38), (0.60, 0.20, 0.04)],
            radius=0.014,
            sides=6,
            subdiv_per_seg=3,
            swatch="F1_FRAME_MATTE_BLK",
        )
    )

    # Maple desktop slab (z top = 0.76m)
    parts.append(
        fk.beveled_box(
            "GEO_DesktopMaple",
            size=(1.60, 0.80, 0.042),
            bevel=0.012,
            segments=2,
            swatch="F1_DESK_MAPLE",
            location=(0.0, 0.0, 0.739),
        )
    )

    # Dual monitor arm post + bezels + mechanical keyboard + mouse
    parts.append(
        fk.stylized_cylinder(
            "GEO_MonitorPost",
            radius_bot=0.026,
            radius_top=0.022,
            height=0.34,
            sides=10,
            bevel=0.004,
            swatch="F1_CHROME_BRUSHED",
            location=(0.0, 0.28, 0.93),
        )
    )
    for sx, yaw_deg in ((-0.33, -12.0), (0.33, 12.0)):
        parts.append(
            fk.beveled_box(
                f"GEO_MonitorBezel_{sx:+.2f}",
                size=(0.60, 0.032, 0.35),
                bevel=0.008,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, 0.20, 1.05),
                rotation=(0.0, 0.0, math.radians(yaw_deg)),
            )
        )
    parts.append(
        fk.beveled_box(
            "GEO_KeyboardDeck",
            size=(0.36, 0.14, 0.022),
            bevel=0.005,
            swatch="F1_FRAME_MATTE_BLK",
            location=(-0.04, -0.14, 0.771),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_Keycaps",
            size=(0.33, 0.11, 0.012),
            bevel=0.003,
            swatch="CLUTTER_CERAMIC",
            location=(-0.04, -0.14, 0.785),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_Mouse",
            size=(0.065, 0.11, 0.032),
            bevel=0.012,
            swatch="F1_CHROME_BRUSHED",
            location=(0.24, -0.14, 0.776),
        )
    )

    fk.join_kit_meshes("GEO_F1_Desk_Main", parts, parent=root)

    # STATUS_MonitorScreen pivot + terminal strip screens
    status_screen = fk.add_anchor(root, "STATUS_MonitorScreen", (0.0, 0.185, 1.05))
    scr_parts = []
    for sx, yaw_deg, band in ((-0.33, -12.0, 0), (0.33, 12.0, 1)):
        scr_parts.append(
            fk.screen_panel(
                f"GEO_ScreenStrip_{band}",
                width=0.56,
                height=0.31,
                thickness=0.008,
                band=band,
                location=(sx, -0.012, 0.0),
                rotation=(0.0, 0.0, math.radians(yaw_deg)),
            )
        )
    fk.join_kit_meshes("GEO_F1_Desk_Screens", scr_parts, parent=status_screen)

    fk.add_anchor(root, "HIT_F1_Desk_StandingDual", (0.0, 0.0, 0.62))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 1.40))
    fk.add_anchor(root, "SOCKET_DeskClutter_01", (-0.58, -0.12, 0.76))
    fk.add_anchor(root, "SOCKET_DeskClutter_02", (0.58, -0.10, 0.76))
    fk.add_anchor(root, "SOCKET_DeskClutter_03", (-0.42, 0.18, 0.76))
    fk.add_anchor(root, "SOCKET_SeatAnchor", (0.0, -0.56, 0.0))
    fk.add_anchor(root, "SFX_KeyClack", (-0.04, -0.14, 0.79))

    return fk.finalize_model(root)


def build_espresso_station() -> dict:
    root = fk.create_model_root("F1_Espresso_Station")
    parts = []

    # Splayed barista cabinet feet + matte body + maple butcher-block counter + front louver grille
    parts.append(
        fk.splayed_leg_set(
            "GEO_BarFeet",
            span_x=1.38,
            span_y=0.58,
            height=0.14,
            splay_x=0.025,
            splay_y=0.02,
            radius_top=0.028,
            radius_bot=0.020,
            sides=8,
            swatch="F1_FRAME_MATTE_BLK",
            base_z=0.0,
            crossbar_z=None,
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_CabinetBody",
            size=(1.46, 0.66, 0.72),
            bevel=0.022,
            segments=1,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.0, 0.0, 0.50),
        )
    )
    parts.append(
        fk.recessed_vent_panel(
            "GEO_ChillerLouvers",
            width=0.52,
            height=0.48,
            depth=0.04,
            frame_border=0.035,
            slats=4,
            swatch_frame="F1_CHROME_BRUSHED",
            swatch_recess="B1_RACK_RECESS",
            location=(-0.38, -0.325, 0.48),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_CounterTop",
            size=(1.50, 0.70, 0.045),
            bevel=0.012,
            segments=1,
            swatch="F1_DESK_MAPLE",
            location=(0.0, 0.0, 0.882),
        )
    )

    # Iconic red & chrome dual-group espresso machine + steam wand + grinder
    parts.append(
        fk.beveled_box(
            "GEO_EspressoBody",
            size=(0.68, 0.44, 0.34),
            bevel=0.028,
            segments=1,
            swatch="F1_ESPRESSO_RED",
            location=(-0.18, 0.04, 1.075),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_DripTray",
            size=(0.64, 0.22, 0.035),
            bevel=0.008,
            swatch="F1_CHROME_BRUSHED",
            location=(-0.18, -0.14, 0.92),
        )
    )
    for gx in (-0.32, -0.04):
        parts.append(
            fk.stylized_cylinder(
                f"GEO_GroupHead_{gx:+.2f}",
                radius_bot=0.048,
                radius_top=0.052,
                height=0.06,
                sides=10,
                bevel=0.006,
                swatch="F1_CHROME_BRUSHED",
                location=(gx, -0.14, 1.06),
            )
        )
        parts.append(
            fk.cable_spline_tube(
                f"GEO_Portafilter_{gx:+.2f}",
                points=[(gx, -0.14, 1.035), (gx, -0.28, 1.015)],
                radius=0.014,
                sides=6,
                subdiv_per_seg=2,
                swatch="F1_FRAME_MATTE_BLK",
            )
        )
    parts.append(
        fk.cable_spline_tube(
            "GEO_SteamWand",
            points=[(0.12, -0.12, 1.12), (0.17, -0.17, 1.03), (0.16, -0.18, 0.96)],
            radius=0.010,
            sides=6,
            subdiv_per_seg=3,
            swatch="F1_CHROME_BRUSHED",
        )
    )
    # Burr grinder + glass bean hopper + ceramic cups
    parts.append(
        fk.stylized_cylinder(
            "GEO_GrinderBase",
            radius_bot=0.095,
            radius_top=0.085,
            height=0.22,
            sides=12,
            bevel=0.008,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.42, 0.04, 1.01),
        )
    )
    parts.append(
        fk.stylized_cylinder(
            "GEO_BeanHopper",
            radius_bot=0.055,
            radius_top=0.095,
            height=0.14,
            sides=12,
            bevel=0.006,
            swatch="F1_CHROME_BRUSHED",
            mat="MAT_GLASS",
            location=(0.42, 0.04, 1.19),
        )
    )
    for cx in (-0.34, -0.22, -0.10):
        parts.append(
            fk.stylized_cylinder(
                f"GEO_WarmCup_{cx:+.2f}",
                radius_bot=0.026,
                radius_top=0.034,
                height=0.055,
                sides=8,
                bevel=0.004,
                swatch="CLUTTER_CERAMIC",
                location=(cx, 0.04, 1.27),
            )
        )

    fk.join_kit_meshes("GEO_F1_Espresso_Main", parts, parent=root)

    brew_lamp = fk.add_anchor(root, "STATUS_BrewLamp", (-0.18, -0.185, 1.19))
    fk.beveled_box(
        "GEO_F1_Espresso_BrewLamp",
        size=(0.28, 0.018, 0.028),
        bevel=0.004,
        swatch="EMIS_AMBER",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=brew_lamp,
    )

    steam_piv = fk.add_anchor(root, "ANIM_SteamQuad", (0.16, -0.18, 0.98))
    fk.steam_wisps("GEO_F1_Espresso_Steam", width=0.22, height=0.28, location=(0.0, 0.0, 0.0), parent=steam_piv)
    fk.add_subtle_idle_keyframe(steam_piv, "bob_z")

    fk.add_anchor(root, "HIT_F1_Espresso_Station", (0.0, 0.0, 0.65))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 1.48))
    fk.add_anchor(root, "SOCKET_BaristaSpot", (0.0, -0.72, 0.0))
    fk.add_anchor(root, "SFX_EspressoSteam", (0.16, -0.18, 1.04))

    return fk.finalize_model(root)


def build_warroom_huddle_pod() -> dict:
    root = fk.create_model_root("F1_WarRoom_HuddlePod")
    parts = []

    # Oak floor platform + dark mullion frame + acoustic felt walls + seats + mini table + roof louver
    parts.append(
        fk.beveled_box(
            "GEO_PodPlatform",
            size=(2.00, 1.60, 0.08),
            bevel=0.015,
            swatch="ARCH_OAK_F1",
            location=(0.0, 0.0, 0.04),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_PodRoof",
            size=(2.00, 1.60, 0.09),
            bevel=0.018,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, 0.0, 2.28),
        )
    )
    parts.append(
        fk.recessed_vent_panel(
            "GEO_PodRoofVent",
            width=0.90,
            height=0.65,
            depth=0.05,
            frame_border=0.05,
            slats=3,
            swatch_frame="ARCH_MULLION_DARK",
            swatch_recess="B1_RACK_RECESS",
            location=(0.0, 0.0, 2.33),
            rotation=(math.radians(90.0), 0.0, 0.0),
        )
    )
    # 4 corner structural mullions
    for sx in (-0.95, 0.95):
        for sy in (-0.75, 0.75):
            parts.append(
                fk.beveled_box(
                    f"GEO_Mullion_{sx:+.2f}_{sy:+.2f}",
                    size=(0.08, 0.08, 2.16),
                    bevel=0.01,
                    swatch="ARCH_MULLION_DARK",
                    location=(sx, sy, 1.16),
                )
            )

    # Acoustic felt back baffle + twin banquette booths + central huddle slab + screen
    parts.append(
        fk.beveled_box(
            "GEO_BackAcousticWall",
            size=(1.84, 0.07, 2.16),
            bevel=0.012,
            swatch="F1_HUDDLE_FELT",
            location=(0.0, 0.74, 1.16),
        )
    )
    for sx in (-0.66, 0.66):
        parts.append(
            fk.beveled_box(
                f"GEO_BoothSeat_{sx:+.2f}",
                size=(0.48, 1.18, 0.42),
                bevel=0.025,
                swatch="F1_HUDDLE_FELT",
                location=(sx, 0.06, 0.29),
            )
        )
        parts.append(
            fk.beveled_box(
                f"GEO_BoothBack_{sx:+.2f}",
                size=(0.12, 1.18, 0.56),
                bevel=0.02,
                swatch="F1_HUDDLE_FELT",
                location=(sx + (0.18 if sx > 0 else -0.18), 0.06, 0.76),
            )
        )
    parts.append(
        fk.cantilever_slab(
            "GEO_PodTable",
            length=0.58,
            width=0.92,
            thickness=0.04,
            support_height=0.70,
            bevel=0.01,
            swatch_top="F1_DESK_MAPLE",
            swatch_base="F1_FRAME_MATTE_BLK",
            location=(0.0, 0.12, 0.08),
        )
    )
    parts.append(
        fk.screen_panel(
            "GEO_PodWallDisplay",
            width=0.72,
            height=0.42,
            thickness=0.016,
            band=2,
            location=(0.0, 0.69, 1.32),
        )
    )
    # Side acoustic glass walls
    for sx in (-0.95, 0.95):
        parts.append(
            fk.beveled_box(
                f"GEO_SideGlass_{sx:+.2f}",
                size=(0.022, 1.42, 2.12),
                bevel=0.004,
                swatch="F2_BAY_HORIZON",
                mat="MAT_GLASS",
                location=(sx, 0.0, 1.16),
            )
        )
    # Fixed front-right glass sidelite
    parts.append(
        fk.beveled_box(
            "GEO_FrontSidelite",
            size=(0.86, 0.024, 2.12),
            bevel=0.004,
            swatch="F2_BAY_HORIZON",
            mat="MAT_GLASS",
            location=(0.48, -0.75, 1.16),
        )
    )

    fk.join_kit_meshes("GEO_F1_HuddlePod_Main", parts, parent=root)

    # Hinged pod door under ANIM_PodDoor
    door_piv = fk.add_anchor(root, "ANIM_PodDoor", (-0.90, -0.75, 1.16))
    door_parts = [
        fk.beveled_box(
            "GEO_PodDoorGlass",
            size=(0.92, 0.024, 2.10),
            bevel=0.004,
            swatch="F2_BAY_HORIZON",
            mat="MAT_GLASS",
            location=(0.46, 0.0, 0.0),
        ),
        fk.beveled_box(
            "GEO_PodDoorHandle",
            size=(0.028, 0.06, 0.36),
            bevel=0.006,
            swatch="F1_CHROME_BRUSHED",
            location=(0.82, -0.03, -0.10),
        ),
    ]
    fk.join_kit_meshes("GEO_F1_HuddlePod_Door", door_parts, parent=door_piv)

    occ_piv = fk.add_anchor(root, "STATUS_PodOccupiedLight", (0.0, -0.79, 2.28))
    fk.beveled_box(
        "GEO_F1_PodOccupiedBar",
        size=(0.48, 0.025, 0.035),
        bevel=0.005,
        swatch="EMIS_GREEN",
        mat="MAT_EMISSIVE",
        location=(0.0, 0.0, 0.0),
        parent=occ_piv,
    )

    fk.add_anchor(root, "HIT_F1_WarRoom_HuddlePod", (0.0, 0.0, 1.18))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 2.45))
    fk.add_anchor(root, "SOCKET_PodSeat_01", (-0.56, 0.06, 0.48))
    fk.add_anchor(root, "SOCKET_PodSeat_02", (0.56, 0.06, 0.48))
    fk.add_anchor(root, "SFX_HuddleMurmur", (0.0, 0.0, 1.25))

    return fk.finalize_model(root)


def build_whiteboard_rolling() -> dict:
    root = fk.create_model_root("F1_Whiteboard_Rolling")
    parts = []

    # Rolling caster base + uprights + ceramic board
    for sx in (-0.68, 0.68):
        parts.append(
            fk.beveled_box(
                f"GEO_WBBaseFoot_{sx:+.2f}",
                size=(0.06, 0.52, 0.04),
                bevel=0.008,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, 0.0, 0.06),
            )
        )
        for sy in (-0.22, 0.22):
            parts.append(
                fk.stylized_cylinder(
                    f"GEO_Caster_{sx:+.2f}_{sy:+.2f}",
                    radius_bot=0.03,
                    radius_top=0.03,
                    height=0.025,
                    sides=6,
                    bevel=0.0,
                    swatch="F1_CHROME_BRUSHED",
                    location=(sx, sy, 0.03),
                    rotation=(0.0, math.radians(90.0), 0.0),
                )
            )
        parts.append(
            fk.beveled_box(
                f"GEO_WBUpright_{sx:+.2f}",
                size=(0.045, 0.045, 1.72),
                bevel=0.006,
                swatch="F1_FRAME_MATTE_BLK",
                location=(sx, 0.0, 0.94),
            )
        )

    parts.append(
        fk.beveled_box(
            "GEO_WBCrossbar",
            size=(1.34, 0.04, 0.04),
            bevel=0.006,
            swatch="F1_FRAME_MATTE_BLK",
            location=(0.0, 0.0, 0.42),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_MarkerTray",
            size=(1.10, 0.11, 0.025),
            bevel=0.005,
            swatch="F1_CHROME_BRUSHED",
            location=(0.0, -0.05, 0.80),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_WBFrame",
            size=(1.36, 0.045, 0.98),
            bevel=0.01,
            swatch="ARCH_MULLION_DARK",
            location=(0.0, 0.0, 1.33),
        )
    )
    parts.append(
        fk.beveled_box(
            "GEO_WBSurface",
            size=(1.30, 0.054, 0.92),
            bevel=0.004,
            swatch="CLUTTER_CERAMIC",
            location=(0.0, 0.0, 1.33),
        )
    )

    fk.join_kit_meshes("GEO_F1_Whiteboard_Main", parts, parent=root)

    notes_piv = fk.add_anchor(root, "STATUS_SprintNotes", (0.0, -0.032, 1.38))
    note_parts = []
    sticky_specs = [
        (-0.36, 0.16, "STICKY_YELLOW", 4.0),
        (-0.14, 0.14, "EMIS_CYAN", -6.0),
        (0.12, 0.15, "F1_ESPRESSO_RED", -4.0),
        (0.32, 0.04, "STICKY_YELLOW", 5.0),
    ]
    for idx, (nx, nz, sw, rot_y) in enumerate(sticky_specs):
        note_parts.append(
            fk.beveled_box(
                f"GEO_Sticky_{idx}",
                size=(0.12, 0.01, 0.12),
                bevel=0.0,
                segments=0,
                swatch=sw,
                location=(nx, 0.0, nz),
                rotation=(0.0, math.radians(rot_y), 0.0),
            )
        )
    fk.join_kit_meshes("GEO_F1_Whiteboard_Notes", note_parts, parent=notes_piv)

    fk.add_anchor(root, "HIT_F1_Whiteboard_Rolling", (0.0, 0.0, 0.95))
    fk.add_anchor(root, "SOCKET_UI_TOP", (0.0, 0.0, 2.02))
    fk.add_anchor(root, "SFX_MarkerWrite", (0.0, -0.04, 1.34))

    return fk.finalize_model(root)


def build_clutter_tier1() -> dict:
    root = fk.create_model_root("F1_Clutter_Tier1_Scrappy")
    parts = [
        fk.stylized_cylinder(
            "GEO_Mug",
            radius_bot=0.038,
            radius_top=0.044,
            height=0.10,
            sides=8,
            bevel=0.005,
            swatch="CLUTTER_CERAMIC",
            location=(-0.07, -0.02, 0.05),
        ),
        fk.stylized_cylinder(
            "GEO_EnergyCan",
            radius_bot=0.030,
            radius_top=0.028,
            height=0.14,
            sides=8,
            bevel=0.005,
            swatch="F1_ESPRESSO_RED",
            location=(0.08, 0.03, 0.07),
        ),
        fk.beveled_box(
            "GEO_StickyStack",
            size=(0.09, 0.09, 0.028),
            bevel=0.004,
            swatch="STICKY_YELLOW",
            location=(0.01, -0.05, 0.014),
            rotation=(0.0, 0.0, math.radians(14.0)),
        ),
    ]
    fk.join_kit_meshes("GEO_F1_Clutter_T1", parts, parent=root)
    return fk.finalize_model(root)


def build_clutter_tier2() -> dict:
    root = fk.create_model_root("F1_Clutter_Tier2_SeriesA")
    parts = [
        fk.stylized_cylinder(
            "GEO_PlanterPot",
            radius_bot=0.046,
            radius_top=0.062,
            height=0.11,
            sides=8,
            bevel=0.006,
            swatch="CLUTTER_CERAMIC",
            location=(-0.05, 0.01, 0.055),
        ),
        fk.beveled_box(
            "GEO_LeafA",
            size=(0.11, 0.016, 0.13),
            bevel=0.006,
            swatch="F1_MONSTERA_LEAF",
            location=(-0.08, 0.02, 0.15),
            rotation=(math.radians(24.0), math.radians(-22.0), math.radians(18.0)),
            taper_top=(0.45, 0.8),
        ),
        fk.beveled_box(
            "GEO_LeafB",
            size=(0.10, 0.016, 0.12),
            bevel=0.006,
            swatch="F1_MONSTERA_LEAF",
            location=(-0.02, -0.02, 0.145),
            rotation=(math.radians(-22.0), math.radians(26.0), math.radians(-25.0)),
            taper_top=(0.45, 0.8),
        ),
        fk.beveled_box(
            "GEO_SeriesANotebook",
            size=(0.14, 0.18, 0.032),
            bevel=0.005,
            swatch="CHAR_HOODIE_BLUE",
            location=(0.08, 0.0, 0.016),
            rotation=(0.0, 0.0, math.radians(-8.0)),
        ),
    ]
    fk.join_kit_meshes("GEO_F1_Clutter_T2", parts, parent=root)
    return fk.finalize_model(root)


def build_clutter_tier3() -> dict:
    root = fk.create_model_root("F1_Clutter_Tier3_Unicorn")
    parts = [
        fk.beveled_box(
            "GEO_TrophyPlinth",
            size=(0.12, 0.12, 0.05),
            bevel=0.008,
            swatch="F2_WALNUT_DARK",
            location=(-0.06, 0.0, 0.025),
        ),
        fk.stylized_torus_ring(
            "GEO_TrophyHalo",
            major_radius=0.075,
            minor_radius=0.016,
            major_segs=12,
            minor_segs=5,
            swatch="F2_BRASS_SATIN",
            location=(-0.06, 0.0, 0.15),
            rotation=(math.radians(90.0), 0.0, math.radians(20.0)),
        ),
        fk.beveled_box(
            "GEO_TrophyCore",
            size=(0.055, 0.055, 0.055),
            bevel=0.008,
            swatch="EMIS_CYAN",
            mat="MAT_EMISSIVE",
            location=(-0.06, 0.0, 0.15),
            rotation=(math.radians(35.0), math.radians(45.0), 0.0),
        ),
        fk.beveled_box(
            "GEO_MiniGpuBlock",
            size=(0.13, 0.09, 0.075),
            bevel=0.008,
            swatch="B1_RACK_CHASSIS",
            location=(0.09, 0.0, 0.038),
        ),
    ]
    fk.join_kit_meshes("GEO_F1_Clutter_T3", parts, parent=root)
    return fk.finalize_model(root)


def main() -> None:
    argv = sys.argv
    out_file = (
        Path(argv[argv.index("--") + 1])
        if "--" in argv and len(argv) > argv.index("--") + 1
        else KIT_DIR / "exports/raw/floor1_office.glb"
    )

    fk.clear_scene()
    models = [
        build_desk_standing_dual(),
        build_espresso_station(),
        build_warroom_huddle_pod(),
        build_whiteboard_rolling(),
        build_clutter_tier1(),
        build_clutter_tier2(),
        build_clutter_tier3(),
    ]
    for m in models:
        print(f"  [floor1_office] {m['modelId']}: {m['tris']}/{m['maxTris']} tris | h={m['height']}m | varR={m['rVariance']}")

    fk.export_glb(out_file, [m["modelId"] for m in models])


if __name__ == "__main__":
    main()
