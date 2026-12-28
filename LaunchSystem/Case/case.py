"""LaunchSystem case (body + snap-fit lid). Units mm.

Coordinates: x = KiCad x - 126.5, y = 125.5 - KiCad y (board is x 0..125, y 0..50.5),
batteries lie in front of the board (negative y), z = 0 is the outside of the floor.
Needs: pip install numpy trimesh manifold3d shapely matplotlib
Run:   python case.py [output_dir]
"""
import sys
import numpy as np
import trimesh
from manifold3d import Manifold, CrossSection
from matplotlib.textpath import TextPath
from matplotlib.font_manager import FontProperties

# ---------------- parameters ----------------
WALL, FLOOR, LID = 2.4, 2.4, 2.4
INNER_H = 28.0                      # floor to underside of lid
X0, X1 = -7.5, 128.5                # inner width
BOARD_L, BOARD_W, BOARD_T = 125.0, 50.5, 1.6
STANDOFF = 4.0                      # air under the board
STOP_X = 125.5                      # fixed stop, right board edge
Y1 = 51.0                           # inner back wall = fixed stop, back board edge
DIV_Y1, DIV_T = -7.5, 2.0           # wall between board and batteries
BAT_W, BAT_H, BAT_L = 26.5, 17.5, 48.5   # 9 V block
BAY_W, BAY_L = 27.5, 64.0           # bay includes room for the snap connector
Y0 = DIV_Y1 - DIV_T - BAY_L         # inner front wall
BAYS = [0.0, 29.5, 93.0]            # left edge of each bay: ignition, ignition, ESP
CABLES = [66.0, 78.0]               # ignition lead exits (front wall)
CABLE_D = 6.5
R_OUT = 5.0
R_IN = 2.0                          # small, so square board corners fit
ZT = FLOOR + INNER_H                # top of the body walls
ZB = FLOOR + STANDOFF               # underside of the board
HOOK_W, HOOK_T, HOOK_DROP, HOOK_BITE = 10.0, 1.8, 16.0, 1.0
FIT = 0.3                           # lid lip clearance per side
# snap hooks: (wall, position along that wall)
HOOKS = [("left", -42.0), ("right", -42.0), ("back", 24.0), ("back", 76.0)]


# ---------------- helpers ----------------
def box(x0, x1, y0, y1, z0, z1):
    return Manifold.cube((x1 - x0, y1 - y0, z1 - z0)).translate((x0, y0, z0))


def cyl(x, y, z0, z1, d, d2=None):
    return Manifold.cylinder(z1 - z0, d / 2, (d2 or d) / 2, 64).translate((x, y, z0))


def union(parts):
    out = parts[0]
    for p in parts[1:]:
        out += p
    return out


def rrect(x0, x1, y0, y1, r, z0, z1):
    pts = [cyl(x, y, z0, z1, 2 * r) for x in (x0 + r, x1 - r) for y in (y0 + r, y1 - r)]
    return Manifold.batch_hull(pts)


def shell_outline(z0, z1, bottom=0.0, top=0.0):
    """rounded outer block with optional 45 degree chamfers"""
    def slab(z, inset):
        return rrect(X0 - WALL + inset, X1 + WALL - inset, Y0 - WALL + inset,
                     Y1 + WALL - inset, R_OUT - inset, z, z + 0.01)
    s = [slab(z0, bottom), slab(z0 + bottom, 0), slab(z1 - top - 0.01, 0), slab(z1 - 0.01, top)]
    return Manifold.batch_hull(s)


def text(s, size, depth):
    """flat text centred on the origin in the xy plane, extruded in +z"""
    path = TextPath((0, 0), s, size=size, prop=FontProperties(family="DejaVu Sans", weight="bold"))
    polys = [np.asarray(p) for p in path.to_polygons() if len(p) > 2]
    # TrueType outlines run clockwise, the kernel wants outer contours counter-clockwise
    cs = CrossSection([p[::-1] for p in polys])
    bx0, by0, bx1, by1 = cs.bounds()
    return cs.translate((-(bx0 + bx1) / 2, -(by0 + by1) / 2)).extrude(depth)


def ccw(pts):
    x, y = np.asarray(pts, float).T
    return pts if np.dot(x, np.roll(y, -1)) > np.dot(y, np.roll(x, -1)) else pts[::-1]


def prism_y(pts_xz, y0, y1):
    """polygon in (x,z), extruded from y0 to y1"""
    return CrossSection([ccw(pts_xz)]).extrude(y1 - y0).rotate((90, 0, 0)).translate((0, y1, 0))


# ---------------- hook geometry ----------------
def hook_frame(wall, pos, m):
    """local frame: wall inner face at u=0, +u points into the wall (outwards), v along wall"""
    if wall == "right":
        return m.translate((X1, pos, 0))
    if wall == "left":
        return m.rotate((0, 0, 180)).translate((X0, pos, 0))
    return m.rotate((0, 0, 90)).translate((pos, Y1, 0))


def hook(wall, pos):
    zc = ZT - HOOK_DROP                        # lower end of the arm
    w = HOOK_W / 2
    g = 0.15                                   # arm to wall gap
    arm = box(-g - HOOK_T, -g, -w, w, zc, ZT + 0.01)
    # barb: flat top holds, sloped underside slides in
    barb = prism_y([(-g - 0.1, zc), (-g, zc), (HOOK_BITE, zc + 2.2),
                    (HOOK_BITE, zc + 3.0), (-g - 0.1, zc + 3.0)], -w, w)
    gusset = prism_y([(-g - HOOK_T - 1.6, ZT + 0.01), (-g - HOOK_T + 0.01, ZT - 1.6),
                      (-g - HOOK_T + 0.01, ZT + 0.01)], -w, w)
    return hook_frame(wall, pos, arm + barb + gusset)


def hook_window(wall, pos):
    zc = ZT - HOOK_DROP
    w = HOOK_W / 2 + 0.5
    slot = box(-0.5, WALL + 1, -w, w, zc + 0.15, zc + 3.35)
    return hook_frame(wall, pos, slot)


# ---------------- body ----------------
def make_body():
    body = shell_outline(0, ZT, bottom=1.2)
    body -= rrect(X0, X1, Y0, Y1, R_IN, FLOOR, ZT + 1)

    add = []
    # wall between board and batteries, with wire notches at the top
    div = box(X0, X1, DIV_Y1 - DIV_T, DIV_Y1, FLOOR - 0.1, FLOOR + 25)
    notches = [box(x + 8, x + 20, DIV_Y1 - DIV_T - 1, DIV_Y1 + 1, FLOOR + 17, ZT) for x in BAYS]
    notches.append(box(58, 82, DIV_Y1 - DIV_T - 1, DIV_Y1 + 1, FLOOR + 14, ZT))
    # gaps next to the side walls so the side hooks and vents stay free
    notches += [box(X0 - 0.1, X0 + 4, DIV_Y1 - DIV_T - 1, DIV_Y1 + 1, FLOOR + 14, ZT),
                box(X1 - 4, X1 + 0.1, DIV_Y1 - DIV_T - 1, DIV_Y1 + 1, FLOOR + 14, ZT)]
    add.append(div - union(notches))

    # battery bays
    for x in BAYS:
        for xa in (x - 2.0, x + BAY_W):
            add.append(box(xa, xa + 2.0, Y0 - 0.1, DIV_Y1 - DIV_T + 0.1, FLOOR - 0.1, FLOOR + 14))
        # low stop so the battery cannot slide towards its connector
        ys = Y0 + BAT_L + 0.6
        add.append(box(x - 0.1, x + BAY_W + 0.1, ys, ys + 1.6, FLOOR - 0.1, FLOOR + 2))

    # board supports: placed on copper free spots
    for (x, y) in SUPPORTS:
        add.append(cyl(x, y, FLOOR - 0.1, ZB, 5.0))

    # fixed stops on the right; low so an overhanging USB port passes above
    for (ya, yb) in [(6.0, 12.0), (44.0, 50.0)]:
        add.append(box(STOP_X, X1 + 0.1, ya, yb, FLOOR - 0.1, ZB + 3))

    # leaf springs: push the board against the fixed stops, take up 0..5 mm extra size
    z0, z1 = FLOOR + 0.4, ZB + 4.0

    def nub(pts):
        lo = CrossSection([ccw(pts)]).extrude(ZB + 2.0 - z0).translate((0, 0, z0))
        return lo

    def lead_in(base_pts, tip_pts):
        pts = [(x, y, ZB + 2.0) for x, y in tip_pts] + [(x, y, z1) for x, y in base_pts]
        pts += [(x, y, ZB + 2.0) for x, y in base_pts]
        return Manifold.hull_points(pts)

    # left spring (runs along y, root near the back)
    add.append(box(-1.2, 0.0, 12.0, 45.0, z0, z1))
    add.append(box(X0 - 0.1, 0.0, 45.0, 49.0, FLOOR - 0.1, z1))
    add.append(nub([(-0.1, 13), (1.8, 16), (1.8, 19), (-0.1, 22)]))
    add.append(lead_in([(-0.1, 13), (-0.1, 22)], [(1.8, 16), (1.8, 19)]))
    # two front springs (run along x)
    for root, tip, s in [(8.0, 42.0, 1), (116.0, 82.0, -1)]:
        a, b = sorted((root, tip))
        add.append(box(a, b, -1.2, 0.0, z0, z1))
        ra, rb = sorted((root, root - 4 * s))
        add.append(box(ra, rb, DIV_Y1 - 0.1, 0.0, FLOOR - 0.1, z1))
        c = tip - 6 * s
        q = sorted([c - 4.5, c + 4.5])
        add.append(nub([(q[0], -0.1), (q[1], -0.1), (q[1] - 3, 1.8), (q[0] + 3, 1.8)]))
        add.append(lead_in([(q[0], -0.1), (q[1], -0.1)], [(q[0] + 3, 1.8), (q[1] - 3, 1.8)]))

    # thin break-away ribs so the springs print without sagging; they snap off on first flex
    for y in (14.0, 22.0, 30.0, 38.0):
        add.append(box(-1.2, 0.0, y, y + 0.5, FLOOR - 0.1, z0 + 0.01))
    for x in (15.0, 23.0, 31.0, 40.0, 84.0, 93.0, 101.0, 109.0):
        add.append(box(x, x + 0.5, -1.2, 0.0, FLOOR - 0.1, z0 + 0.01))

    # zip tie bridges for strain relief behind the cable exits
    for x in CABLES:
        bridge = box(x - 4.5, x + 4.5, Y0 + 14, Y0 + 19, FLOOR - 0.1, FLOOR + 4.5)
        bridge -= box(x - 2.5, x + 2.5, Y0 + 13, Y0 + 20, FLOOR, FLOOR + 2.5)
        add.append(bridge)

    body += union(add)

    cut = [hook_window(w, p) for w, p in HOOKS]
    # ignition leads
    for x in CABLES:
        hole = Manifold.cylinder(WALL + 4, CABLE_D / 2, CABLE_D / 2, 64).rotate((90, 0, 0))
        cut.append(hole.translate((x, Y0 + 2, FLOOR + 12)))
    # power switch window in the back wall (same position as the old case)
    cut.append(box(94.8, 105.8, Y1 - 1, Y1 + WALL + 1, ZB + 8, ZB + 14.3))
    # USB port of the ESP32, right wall, generous in height
    usb = [Manifold.cylinder(WALL + 6, 2.5, 2.5, 48).rotate((0, 90, 0)).translate((X1 - 3, y, z))
           for y in (31.9 - 5.5, 31.9 + 5.5) for z in (ZB + 4.0, ZB + 16.0)]
    cut.append(Manifold.batch_hull(usb))
    # status LED window, right wall
    led = [Manifold.cylinder(WALL + 6, 2.0, 2.0, 32).rotate((0, 90, 0)).translate((X1 - 3, y, ZB + 9.5))
           for y in (2.0, 5.0)]
    cut.append(Manifold.batch_hull(led))
    # vent slots, left wall (relay side)
    for i in range(7):
        y = 8 + i * 5.5
        cut.append(box(X0 - WALL - 1, X0 + 0.5, y, y + 2.2, FLOOR + 12, FLOOR + 22))
    # vent slots, back wall
    for i in range(7):
        x = 36 + i * 4.6
        if x < 68:
            cut.append(box(x, x + 2.2, Y1 - 0.5, Y1 + WALL + 1, FLOOR + 12, FLOOR + 22))
    # fingernail / screwdriver notch to lift the lid (front)
    cut.append(box(40, 58, Y0 - WALL - 1, Y0 - WALL + 1.3, ZT - 1.8, ZT + 1))

    # engravings (0.6 deep)
    front = lambda s, size, x, z: text(s, size, 1.2).rotate((90, 0, 0)).translate((x, Y0 - WALL + 0.6, z))
    back = lambda s, size, x, z: text(s, size, 1.2).rotate((90, 0, 180)).translate((x, Y1 + WALL - 0.6, z))
    cut.append(front("IGNITION", 5.0, 72, FLOOR + 21))
    cut.append(back("OFF / ON", 3.8, 100.3, ZB + 18.5))
    cut.append(text("USB", 4.0, 1.2).rotate((90, 0, 90)).translate((X1 + WALL - 0.6, 31.9, ZB + 21.5)))
    return body - union(cut)


# ---------------- lid ----------------
def make_lid():
    lid = shell_outline(ZT, ZT + LID, top=1.4)
    lip = rrect(X0 + FIT, X1 - FIT, Y0 + FIT, Y1 - FIT, R_IN - FIT, ZT - 3, ZT + 0.01)
    lip -= rrect(X0 + FIT + 1.6, X1 - FIT - 1.6, Y0 + FIT + 1.6, Y1 - FIT - 1.6,
                 max(R_IN - FIT - 1.0, 0.3), ZT - 4, ZT + 1)
    # free the lip around every hook so the arm can bend
    for wall, pos in HOOKS:
        lip -= hook_frame(wall, pos, box(-6, 1, -HOOK_W / 2 - 1.2, HOOK_W / 2 + 1.2, ZT - 4, ZT))
    lid += lip
    lid += union([hook(w, p) for w, p in HOOKS])

    # press the batteries down (0.5 mm air, add foam tape if they rattle)
    for x in BAYS:
        for y in (Y0 + 10, Y0 + 36):
            lid += box(x + 4, x + BAY_W - 4, y, y + 2, FLOOR + BAT_H + 0.5, ZT + 0.01)
    # keep the board down
    for (x, y) in HOLDDOWNS:
        z = ZB + BOARD_T + 1.0
        lid += cyl(x, y, z, ZT + 0.01, 4.0) + cyl(x, y, ZT - 5, ZT + 0.01, 4.0, 8.0)

    cut = []
    # buzzer grille
    bx, by = 66.0, 26.0
    for i in range(-3, 4):
        for j in range(-3, 4):
            px, py = bx + i * 3.4 + (j % 2) * 1.7, by + j * 3.0
            if (px - bx) ** 2 + (py - by) ** 2 <= 90:
                cut.append(cyl(px, py, ZT - 1, ZT + LID + 1, 2.0))
    # light hole above the status LED
    cut.append(cyl(121.0, 3.5, ZT - 1, ZT + LID + 1, 4.0))
    # engravings
    zt = ZT + LID - 0.6
    cx = (X0 + X1) / 2
    cut.append(text("LaunchSystem", 13.0, 1.2).translate((cx, -36, zt)))
    cut.append(text("NeoLabs Rockets", 6.0, 1.2).translate((cx, -50, zt)))
    cut.append(box(cx - 48, cx + 48, -25.5, -24.3, zt, zt + 2))
    return lid - union(cut)


SUPPORTS = [(3.5, 3.5), (3.5, 47.0), (70.0, 47.5), (70.0, 14.0), (122.0, 47.0), (88.0, 9.0)]
HOLDDOWNS = [(3.5, 45.0), (3.5, 14.0), (78.0, 46.5), (73.0, 10.0)]


def to_trimesh(m):
    mesh = m.to_mesh()
    return trimesh.Trimesh(mesh.vert_properties[:, :3], mesh.tri_verts, process=True)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "."
    body, lid = make_body(), make_lid()
    to_trimesh(body).export(f"{out}/LaunchSystem-Body.stl")
    # lid is exported upside down, ready to print
    flipped = lid.rotate((180, 0, 0))
    flipped = flipped.translate((0, 0, -flipped.bounding_box()[2]))
    to_trimesh(flipped).export(f"{out}/LaunchSystem-Lid.stl")
