"""Reading of the plant's JES workbooks (Excel, one per station: sheets JES1..JESn + Chronologie).

The sheets follow the plant template (reference KE-P21-HC1-17R-JES 1): header (number, operation
codes, title, working heights), vehicle / times row, EPI check boxes (linked cells AN5:AP7), the
phases / key points table, the illustrations band (photos with circles, arrows and pictograms drawn
in Excel), signatures and revision history.

Illustrations are rebuilt box by box from the drawing layer: the pictures of a box (photo and
pictograms) are composited at the photo's own resolution, circles and arrows become editable
annotations of the application.  This module does not touch the database (see jes_import).
"""
from __future__ import annotations

import hashlib
import io
import math
import posixpath
import re
import warnings
import zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from datetime import date, datetime

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "xdr": "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}
R_EMBED = "{%s}embed" % NS["r"]
R_ID = "{%s}id" % NS["r"]
EMU_PX = 9525
EMU_PT = 12700
MDW = 7  # maximum digit width of the default font (Calibri / Arial), in pixels
OP_CODE = re.compile(r"[A-Z]\*\*[A-Z0-9]{6}")  # M**Z9S4TH, E**Z9S0IH, D**…, Q**…
STATION_CODE = re.compile(r"\b(\d[A-Z]{2}\d[A-Z]\d{2}[A-Z])\b")
MAX_PX = 1280


# ------------------------------------------------------------------------------------ helpers
def clean(value) -> str:
    if value is None:
        return ""
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    text = str(value).replace(" ", " ").replace("_x000D_", "")
    text = re.sub(r"[ \t]+", " ", text)
    text = "\n".join(line.strip() for line in text.strip().splitlines())
    return "" if text in ("-", "--", "—", "_", "/") or re.fullmatch(r"_+", text) else text


def number(value) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    m = re.search(r"-?\d+(?:[.,]\d+)?", str(value))
    return float(m.group(0).replace(",", ".")) if m else None


def as_bool(value) -> bool:
    return value is True or str(value).strip().lower() in ("true", "vrai", "1", "x")


def norm_label(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").replace(" ", " ")).strip().upper()


def op_codes_in(text: str) -> list:
    out = []
    for code in OP_CODE.findall((text or "").upper()):
        if code not in out:
            out.append(code)
    return out


def color_of(el) -> str | None:
    if el is None:
        return None
    c = el.find("a:srgbClr", NS)
    if c is not None:
        return c.get("val", "").lower()
    c = el.find("a:prstClr", NS)
    if c is not None:
        return {"red": "ff0000", "green": "00b050", "yellow": "ffff00", "blue": "0070c0", "black": "000000",
                "white": "ffffff"}.get(c.get("val"), None)
    c = el.find("a:schemeClr", NS)
    if c is not None:
        return {"accent1": "4472c4", "accent2": "ed7d31", "accent6": "70ad47", "tx1": "000000", "bg1": "ffffff",
                "dk1": "000000", "lt1": "ffffff"}.get(c.get("val"), "4472c4")
    return None


def is_red(hex_color: str | None) -> bool:
    if not hex_color or len(hex_color) != 6:
        return False
    r, g, b = (int(hex_color[i:i + 2], 16) for i in (0, 2, 4))
    return r >= 170 and g < 120 and b < 120


# ------------------------------------------------------------------------------------ geometry
def col_index(letters: str) -> int:
    n = 0
    for ch in letters.upper():
        n = n * 26 + (ord(ch) - 64)
    return n - 1


def parse_range(text: str):
    """'JES1'!$A$1:$Z$44 -> (col0, row0, col1, row1), 0-based inclusive; None for whole rows / columns."""
    ref = text.rsplit("!", 1)[-1].replace("$", "")
    m = re.fullmatch(r"([A-Za-z]{1,3})(\d+):([A-Za-z]{1,3})(\d+)", ref.strip())
    if not m:
        return None
    return col_index(m.group(1)), int(m.group(2)) - 1, col_index(m.group(3)), int(m.group(4)) - 1


def col_px(width: float) -> int:
    return int(((256 * width + int(128 / MDW)) / 256) * MDW)


class Grid:
    """Cell edges of a worksheet in EMU (column widths and row heights)."""

    def __init__(self, sheet_xml: bytes):
        root = ET.fromstring(sheet_xml)
        fmt = root.find("m:sheetFormatPr", NS)
        base = float(fmt.get("baseColWidth", 8)) if fmt is not None else 8.0
        dflt = fmt.get("defaultColWidth") if fmt is not None else None
        self.default_col = col_px(float(dflt)) if dflt else int(math.ceil((base * MDW + 5) / 8.0) * 8)
        self.default_row = float(fmt.get("defaultRowHeight", 15)) if fmt is not None else 15.0
        self.cols: dict = {}
        for c in root.findall("m:cols/m:col", NS):
            lo, hi = int(c.get("min")), int(c.get("max"))
            px = 0 if c.get("hidden") in ("1", "true") else col_px(float(c.get("width", 0)))
            for i in range(lo, min(hi, 300) + 1):
                self.cols[i - 1] = px
        self.rows: dict = {}
        data = root.find("m:sheetData", NS)
        if data is not None:
            for r in data.findall("m:row", NS):
                idx = int(r.get("r")) - 1
                if r.get("hidden") in ("1", "true"):
                    self.rows[idx] = 0.0
                elif r.get("ht"):
                    self.rows[idx] = float(r.get("ht"))
        self._xc: list = [0]
        self._yc: list = [0]

    def x(self, col: int, off: int = 0) -> int:
        while len(self._xc) <= col:
            i = len(self._xc) - 1
            self._xc.append(self._xc[-1] + self.cols.get(i, self.default_col) * EMU_PX)
        return self._xc[col] + off

    def y(self, row: int, off: int = 0) -> int:
        while len(self._yc) <= row:
            i = len(self._yc) - 1
            self._yc.append(self._yc[-1] + int(self.rows.get(i, self.default_row) * EMU_PT))
        return self._yc[row] + off

    def row_at(self, y: float) -> int:
        r = 0
        while self.y(r + 1) <= y and r < 2000:
            r += 1
        return r


@dataclass
class Element:
    kind: str                     # pic | shape
    name: str
    box: tuple                    # x0, y0, x1, y1 (EMU)
    z: int
    geom: str | None = None
    image: str | None = None      # media path in the package
    crop: tuple | None = None     # l, t, r, b (fractions)
    line: str | None = None       # rrggbb
    no_line: bool = False
    fill: str | None = None
    no_fill: bool = False
    width: int = 0                # line width (EMU)
    head: str | None = None
    tail: str | None = None
    flip_h: bool = False
    flip_v: bool = False
    rot: float = 0.0              # degrees
    text: str = ""

    @property
    def cx(self):
        return (self.box[0] + self.box[2]) / 2

    @property
    def cy(self):
        return (self.box[1] + self.box[3]) / 2

    @property
    def w(self):
        return self.box[2] - self.box[0]

    @property
    def h(self):
        return self.box[3] - self.box[1]

    @property
    def area(self):
        return max(0, self.w) * max(0, self.h)


def _overlap(a: tuple, b: tuple) -> float:
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    return w * h if w > 0 and h > 0 else 0.0


# ------------------------------------------------------------------------------------ package
class Package:
    def __init__(self, path_or_bytes):
        self.zip = zipfile.ZipFile(path_or_bytes if not isinstance(path_or_bytes, bytes) else io.BytesIO(path_or_bytes))
        self.names = set(self.zip.namelist())
        wb = ET.fromstring(self.zip.read("xl/workbook.xml"))
        rels = self.rels("xl/workbook.xml")
        self.sheets = {}
        order = []
        for s in wb.find("m:sheets", NS):
            order.append(s.get("name"))
            target = rels.get(s.get(R_ID))
            if target:
                self.sheets[s.get("name")] = target
        # print areas: drawings left outside the printed page (spare photos, old arrows) are ignored
        self.print_areas: dict = {}
        names = wb.find("m:definedNames", NS)
        for dn in (names if names is not None else []):
            if dn.get("name") != "_xlnm.Print_Area" or dn.get("localSheetId") is None or not dn.text:
                continue
            idx = int(dn.get("localSheetId"))
            area = parse_range(dn.text.split(",")[0])
            if area and 0 <= idx < len(order):
                self.print_areas[order[idx]] = area
        self._media: dict = {}

    def rels(self, part: str) -> dict:
        d, f = posixpath.split(part)
        rp = posixpath.join(d, "_rels", f + ".rels")
        if rp not in self.names:
            return {}
        out = {}
        for r in ET.fromstring(self.zip.read(rp)):
            tgt = r.get("Target") or ""
            if r.get("TargetMode") == "External":
                continue
            out[r.get("Id")] = posixpath.normpath(tgt.lstrip("/") if tgt.startswith("/") else posixpath.join(d, tgt))
        return out

    def read(self, part: str) -> bytes:
        return self.zip.read(part)

    def media(self, part: str) -> bytes | None:
        if part not in self._media:
            self._media[part] = self.zip.read(part) if part in self.names else None
        return self._media[part]

    def drawing_of(self, sheet_part: str) -> str | None:
        for tgt in self.rels(sheet_part).values():
            if "/drawings/drawing" in tgt and tgt.endswith(".xml"):
                return tgt
        return None

    def elements(self, sheet_part: str, grid: Grid) -> list:
        """Pictures and shapes of the sheet drawing with absolute boxes, in z-order."""
        dpath = self.drawing_of(sheet_part)
        if not dpath:
            return []
        drels = self.rels(dpath)
        root = ET.fromstring(self.read(dpath))
        out: list = []

        def anchor_box(a):
            kind = a.tag.split("}")[1]
            if kind == "absoluteAnchor":
                pos, ext = a.find("xdr:pos", NS), a.find("xdr:ext", NS)
                x, y = int(pos.get("x")), int(pos.get("y"))
                return (x, y, x + int(ext.get("cx")), y + int(ext.get("cy")))
            fr = a.find("xdr:from", NS)
            x0 = grid.x(int(fr.find("xdr:col", NS).text), int(fr.find("xdr:colOff", NS).text))
            y0 = grid.y(int(fr.find("xdr:row", NS).text), int(fr.find("xdr:rowOff", NS).text))
            if kind == "oneCellAnchor":
                ext = a.find("xdr:ext", NS)
                return (x0, y0, x0 + int(ext.get("cx")), y0 + int(ext.get("cy")))
            to = a.find("xdr:to", NS)
            x1 = grid.x(int(to.find("xdr:col", NS).text), int(to.find("xdr:colOff", NS).text))
            y1 = grid.y(int(to.find("xdr:row", NS).text), int(to.find("xdr:rowOff", NS).text))
            return (x0, y0, max(x1, x0 + 1), max(y1, y0 + 1))

        def xfrm_of(el, path):
            x = el.find(path, NS)
            if x is None:
                return None
            off, ext = x.find("a:off", NS), x.find("a:ext", NS)
            if off is None or ext is None:
                return None
            info = {"x": int(off.get("x")), "y": int(off.get("y")), "cx": int(ext.get("cx")), "cy": int(ext.get("cy")),
                    "flipH": x.get("flipH") in ("1", "true"), "flipV": x.get("flipV") in ("1", "true"),
                    "rot": int(x.get("rot", 0)) / 60000.0}
            choff, chext = x.find("a:chOff", NS), x.find("a:chExt", NS)
            if choff is not None and chext is not None:
                info.update(chx=int(choff.get("x")), chy=int(choff.get("y")), chcx=int(chext.get("cx")), chcy=int(chext.get("cy")))
            return info

        def mapper(box, xf):
            """Child coordinates of a group -> absolute EMU."""
            if not xf or not xf.get("chcx") or not xf.get("chcy"):
                ox, oy = (xf["chx"], xf["chy"]) if xf and "chx" in xf else (box[0], box[1])
                return lambda x, y: (box[0] + (x - ox), box[1] + (y - oy))
            sx = (box[2] - box[0]) / xf["chcx"]
            sy = (box[3] - box[1]) / xf["chcy"]
            return lambda x, y: (box[0] + (x - xf["chx"]) * sx, box[1] + (y - xf["chy"]) * sy)

        def visit(el, box, flip_h=False, flip_v=False, rot=0.0):
            tag = el.tag.split("}")[1]
            if tag == "grpSp":
                xf = xfrm_of(el, "xdr:grpSpPr/a:xfrm")
                m = mapper(box, xf)
                for ch in el:
                    t = ch.tag.split("}")[1]
                    if t not in ("pic", "sp", "cxnSp", "grpSp"):
                        continue
                    cxf = xfrm_of(ch, "xdr:grpSpPr/a:xfrm" if t == "grpSp" else "xdr:spPr/a:xfrm")
                    if cxf is None:
                        continue
                    x0, y0 = m(cxf["x"], cxf["y"])
                    x1, y1 = m(cxf["x"] + cxf["cx"], cxf["y"] + cxf["cy"])
                    visit(ch, (x0, y0, x1, y1), cxf["flipH"], cxf["flipV"], cxf["rot"])
                return
            if tag == "pic":
                blip = el.find(".//a:blip", NS)
                if blip is None or blip.get(R_EMBED) not in drels:
                    return
                xf = xfrm_of(el, "xdr:spPr/a:xfrm") or {}
                crop = None
                src = el.find("xdr:blipFill/a:srcRect", NS)
                if src is not None and any(src.get(k) for k in "ltrb"):
                    crop = tuple(int(src.get(k, 0)) / 100000.0 for k in "ltrb")
                nv = el.find("xdr:nvPicPr/xdr:cNvPr", NS)
                if nv is not None and nv.get("hidden") in ("1", "true"):
                    return
                out.append(Element("pic", nv.get("name", "") if nv is not None else "", box, len(out),
                                   image=drels[blip.get(R_EMBED)], crop=crop,
                                   flip_h=xf.get("flipH", flip_h), flip_v=xf.get("flipV", flip_v), rot=xf.get("rot", rot)))
                return
            if tag in ("sp", "cxnSp"):
                nv = el.find(".//xdr:cNvPr", NS)
                if nv is not None and nv.get("hidden") in ("1", "true"):
                    return
                sppr = el.find("xdr:spPr", NS)
                geom = sppr.find("a:prstGeom", NS) if sppr is not None else None
                ln = sppr.find("a:ln", NS) if sppr is not None else None
                e = Element("shape", nv.get("name", "") if nv is not None else "", box, len(out),
                            geom=geom.get("prst") if geom is not None else ("custom" if sppr is not None and sppr.find("a:custGeom", NS) is not None else None))
                if sppr is not None:
                    e.no_fill = sppr.find("a:noFill", NS) is not None
                    e.fill = color_of(sppr.find("a:solidFill", NS))
                    xf = sppr.find("a:xfrm", NS)
                    if xf is not None:
                        e.flip_h = xf.get("flipH") in ("1", "true") or flip_h
                        e.flip_v = xf.get("flipV") in ("1", "true") or flip_v
                        e.rot = int(xf.get("rot", 0)) / 60000.0 or rot
                    else:
                        e.flip_h, e.flip_v, e.rot = flip_h, flip_v, rot
                if ln is not None:
                    e.no_line = ln.find("a:noFill", NS) is not None
                    e.line = color_of(ln.find("a:solidFill", NS))
                    e.width = int(ln.get("w", 9525))
                    he, te = ln.find("a:headEnd", NS), ln.find("a:tailEnd", NS)
                    e.head = he.get("type") if he is not None and he.get("type") not in (None, "none") else None
                    e.tail = te.get("type") if te is not None and te.get("type") not in (None, "none") else None
                style = el.find("xdr:style", NS)
                if style is not None:  # theme style when the shape has no explicit colours
                    if e.line is None and not e.no_line:
                        e.line = color_of(style.find("a:lnRef", NS)) or "2f528f"
                    if e.fill is None and not e.no_fill and tag == "sp":
                        e.fill = color_of(style.find("a:fillRef", NS))
                e.text = clean(" ".join(t.text or "" for t in el.findall(".//a:t", NS)))
                out.append(e)

        for a in root:
            tag = a.tag.split("}")[1]
            anchors = [a]
            if tag == "AlternateContent":
                choice = a.find("mc:Choice", NS)
                anchors = [ch for ch in (choice if choice is not None else []) if ch.tag.split("}")[1].endswith("Anchor")]
            for anc in anchors:
                if not anc.tag.split("}")[1].endswith("Anchor"):
                    continue
                try:
                    box = anchor_box(anc)
                except (AttributeError, TypeError, ValueError):
                    continue
                for ch in anc:
                    if ch.tag.split("}")[1] in ("pic", "sp", "cxnSp", "grpSp"):
                        visit(ch, box)
        for i, e in enumerate(out):
            e.z = i
        return out


# ------------------------------------------------------------------------------------ cells
class Cells:
    """Values of a worksheet, 0-based (row, col) -> value (read-only openpyxl)."""

    def __init__(self, ws):
        self.v: dict = {}
        for row in ws.iter_rows():
            for c in row:
                val = getattr(c, "value", None)
                if val is not None and (not isinstance(val, str) or val.strip()):
                    self.v[(c.row - 1, c.column - 1)] = val
        self.max_row = max((r for r, _ in self.v), default=0)

    def get(self, r: int, c: int):
        return self.v.get((r, c))

    def text(self, r: int, c: int) -> str:
        return clean(self.v.get((r, c)))

    def find(self, pattern: str, rows=None, cols=None):
        rx = re.compile(pattern, re.I)
        for (r, c), val in sorted(self.v.items()):
            if rows and not (rows[0] <= r <= rows[1]):
                continue
            if cols and not (cols[0] <= c <= cols[1]):
                continue
            if isinstance(val, str) and rx.search(val):
                return r, c
        return None

    def row_cells(self, r: int) -> list:
        return sorted((c, val) for (rr, c), val in self.v.items() if rr == r)


# ------------------------------------------------------------------------------------ rendering
def _load_image(pkg: Package, part: str):
    from PIL import Image

    data = pkg.media(part)
    if not data:
        return None
    try:
        im = Image.open(io.BytesIO(data))
        im.load()
    except Exception:  # noqa: BLE001 - wmf/emf/wdp or damaged pictures are skipped
        return None
    return im


def _prepared(pkg: Package, e: Element, size: tuple):
    from PIL import Image

    im = _load_image(pkg, e.image)
    if im is None:
        return None
    im = im.convert("RGBA")
    if e.crop:
        l, t, r, b = e.crop
        W, H = im.size
        x0, y0, x1, y1 = l * W, t * H, W - r * W, H - b * H
        if x1 - x0 >= 2 and y1 - y0 >= 2:
            if x0 < 0 or y0 < 0 or x1 > W or y1 > H:  # negative crop = padding
                canvas = Image.new("RGBA", (int(x1 - x0), int(y1 - y0)), (255, 255, 255, 0))
                canvas.paste(im, (int(-x0), int(-y0)))
                im = canvas
            else:
                im = im.crop((int(x0), int(y0), int(x1), int(y1)))
    if e.flip_h:
        im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if e.flip_v:
        im = im.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    im = im.resize((max(1, size[0]), max(1, size[1])), Image.Resampling.LANCZOS)
    if e.rot:
        im = im.rotate(-e.rot, expand=True, resample=Image.Resampling.BICUBIC)
    return im


def _segment(e: Element) -> tuple:
    """End points of a line / connector / block arrow (absolute EMU), head at the second point."""
    x0, y0, x1, y1 = e.box
    g = (e.geom or "").lower()
    cx, cy = e.cx, e.cy
    if g in ("rightarrow", "leftarrow", "uparrow", "downarrow", "notchedrightarrow", "stripedrightarrow"):
        if g in ("uparrow", "downarrow"):
            p, q = (cx, y1), (cx, y0)
            if g == "downarrow":
                p, q = q, p
        else:
            p, q = (x0, cy), (x1, cy)
            if g == "leftarrow":
                p, q = q, p
    else:
        p, q = (x0, y0), (x1, y1)
        if e.flip_h:
            p, q = (x1, p[1]), (x0, q[1])
        if e.flip_v:
            p, q = (p[0], y1), (q[0], y0)
        if e.head and not e.tail:  # arrow head drawn at the start of the line
            p, q = q, p
    if e.rot:
        a = math.radians(e.rot)
        ca, sa = math.cos(a), math.sin(a)
        rot = lambda pt: (cx + (pt[0] - cx) * ca - (pt[1] - cy) * sa, cy + (pt[0] - cx) * sa + (pt[1] - cy) * ca)  # noqa: E731
        p, q = rot(p), rot(q)
    return p, q


LINE_GEOMS = {"line", "straightconnector1", "bentconnector2", "bentconnector3", "curvedconnector3"}
BLOCK_ARROWS = {"rightarrow", "leftarrow", "uparrow", "downarrow", "notchedrightarrow", "stripedrightarrow"}


def render_region(pkg: Package, elements: list, region: tuple, skip: set | None = None, max_px: int = MAX_PX):
    """Composite the pictures of a region; circles / arrows are returned as annotations.

    Returns (PIL image, annotations) or (None, []) when nothing visible lies in the region."""
    from PIL import Image, ImageDraw

    rw, rh = region[2] - region[0], region[3] - region[1]
    if rw <= 0 or rh <= 0:
        return None, []
    inside = [e for e in elements if (skip is None or e.z not in skip) and _overlap(e.box, region) > 0]
    pics = [e for e in inside if e.kind == "pic"]
    if not pics:
        return None, []
    # resolution: keep the native resolution of the main photo(s)
    scale = 1.0 / EMU_PX
    for e in pics:
        if e.area >= 0.1 * rw * rh:
            im = _load_image(pkg, e.image)
            if im is not None and e.w > 0:
                frac = 1.0 - ((e.crop[0] + e.crop[2]) if e.crop else 0.0)
                scale = max(scale, im.size[0] * max(frac, 0.05) / e.w)
    scale = min(scale, max_px / rw, max_px / rh)
    W, H = max(1, int(round(rw * scale))), max(1, int(round(rh * scale)))
    canvas = Image.new("RGB", (W, H), (255, 255, 255))
    draw = ImageDraw.Draw(canvas)

    def px(x, y):
        return ((x - region[0]) * scale, (y - region[1]) * scale)

    annotations = []
    for e in sorted(inside, key=lambda e: e.z):
        x0, y0 = px(e.box[0], e.box[1])
        x1, y1 = px(e.box[2], e.box[3])
        if e.kind == "pic":
            im = _prepared(pkg, e, (int(round(x1 - x0)), int(round(y1 - y0))))
            if im is None:
                continue
            ox = int(round((x0 + x1) / 2 - im.size[0] / 2))
            oy = int(round((y0 + y1) / 2 - im.size[1] / 2))
            canvas.paste(im, (ox, oy), im)
            continue
        g = (e.geom or "").lower()
        color = e.line or e.fill
        kind = "nok" if is_red(color) else "ok"
        if g in ("ellipse", "flowchartconnector") and (e.no_fill or not e.fill) and not e.no_line:
            annotations.append({"type": f"circle-{kind}", "x": round((x0 + x1) / 2 / W, 4), "y": round((y0 + y1) / 2 / H, 4),
                                "r": round(abs(x1 - x0) / 2 / W, 4), "ry": round(abs(y1 - y0) / 2 / W, 4)})
            continue
        if (g in LINE_GEOMS and (e.head or e.tail)) or g in BLOCK_ARROWS:
            p, q = _segment(e)
            (ax, ay), (bx, by) = px(*p), px(*q)
            if math.hypot(bx - ax, by - ay) >= 4:
                annotations.append({"type": f"arrow-{kind}", "x": round(ax / W, 4), "y": round(ay / H, 4),
                                    "x2": round(bx / W, 4), "y2": round(by / H, 4)})
            continue
        # anything else is drawn as is (frames, plain lines, filled marks, texts)
        lw = max(1, int(round(e.width * scale))) if e.width else 2
        outline = None if e.no_line or not e.line else "#" + e.line
        fill = None if e.no_fill or not e.fill else "#" + e.fill
        box = [min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)]
        if g in LINE_GEOMS:
            p, q = _segment(e)
            draw.line([px(*p), px(*q)], fill=outline or "#22c51f", width=lw)
        elif g in ("ellipse", "flowchartconnector"):
            draw.ellipse(box, fill=fill, outline=outline, width=lw)
        elif g in ("rect", "roundrect", "flowchartprocess", "snip1rect", None, "custom") and (fill or outline):
            if g == "roundrect":
                draw.rounded_rectangle(box, radius=min(box[2] - box[0], box[3] - box[1]) * 0.15, fill=fill, outline=outline, width=lw)
            else:
                draw.rectangle(box, fill=fill, outline=outline, width=lw)
        elif fill or outline:
            draw.rectangle(box, fill=fill, outline=outline, width=lw)
        if e.text:
            try:
                draw.multiline_text(((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), e.text[:60], fill="#111111",
                                    anchor="mm", align="center")
            except (ValueError, TypeError):
                pass
    return canvas, annotations


def to_jpeg(im, quality: int = 86) -> bytes:
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "JPEG", quality=quality, optimize=True)
    return buf.getvalue()


def to_png(im) -> bytes:
    buf = io.BytesIO()
    im.save(buf, "PNG", optimize=True)
    return buf.getvalue()


# ------------------------------------------------------------------------------------ JES sheet
# signature boxes: "SV A / TL A" (older template), "SV éq A / TL éq A", "RU éq A / Mon éq A" (newer ones)
_EQ = r"\s*(?:[ée]q\.?|[ée]quipe)?\s*"
SIG_KEYS = [(rf"(?:SV|RU){_EQ}A", "sv_a"), (rf"(?:TL|Mon){_EQ}A", "tl_a"), (rf"(?:SV|RU){_EQ}B", "sv_b"),
            (rf"(?:TL|Mon){_EQ}B", "tl_b"), (rf"(?:SV|RU){_EQ}C", "sv_c"), (rf"(?:TL|Mon){_EQ}C", "tl_c"),
            (r"Eng\.?|Tech\.?|Ing\.?", "eng")]
LEGEND = [(r"s[ée]curit", "securite"), (r"qualit", "qualite"), (r"m[ée]tier", "metier"), (r"co[uû]t", "couts"),
          (r"environ", "environnement")]
GEOM_TYPES = {"plus": "securite", "mathplus": "securite", "diamond": "qualite", "flowchartdecision": "qualite",
              "triangle": "metier", "ellipse": "couts"}


@dataclass
class Slot:
    slot: str
    label: str
    image: bytes | None = None
    mime: str = "image/jpeg"
    width: int = 0
    height: int = 0
    annotations: list = field(default_factory=list)


@dataclass
class SheetJes:
    sheet: str
    index: int | None
    number: str
    op_codes: list
    title: str
    work_height_target: float | None = None
    work_height_real: float | None = None
    vehicle_type: str = ""
    silhouette: str = ""
    option: str = ""
    alert_posture: str = "-"
    alert_charge: str = "-"
    time_standard: float | None = None
    time_physical: float | None = None
    epi: list = field(default_factory=list)
    epi_precision: str = ""
    particular_points: str = ""
    phases: list = field(default_factory=list)
    key_points: list = field(default_factory=list)
    slots: list = field(default_factory=list)
    pictos: Slot | None = None
    signatures: dict = field(default_factory=dict)
    history: list = field(default_factory=list)
    ref: str = ""
    warnings: list = field(default_factory=list)


def _slot_id(label: str, used: set) -> str:
    """Slot id from the box title: overview, phaseN, else extraN (always unique within the JES)."""
    up = norm_label(label)
    m = re.search(r"PHASE\s*(\d+)", up)
    if re.search(r"\bVUE\b.*(ENSEMBLE|G[ÉE]N[ÉE]RALE)|^ENSEMBLE", up):
        base = "overview"
    elif m:
        base = f"phase{int(m.group(1))}"
    else:
        base = None
    if base and base not in used:
        used.add(base)
        return base
    k = 1
    while f"extra{k}" in used:
        k += 1
    used.add(f"extra{k}")
    return f"extra{k}"


def _label_text(text: str) -> str:
    t = norm_label(text)
    t = re.sub(r"^VUE\s+D\s*[’'`´]?\s*ENSEMBLE", "VUE D'ENSEMBLE", t)
    return t[:40]


def parse_jes_sheet(pkg: Package, sheet_name: str, ws, with_images: bool = True) -> SheetJes | None:
    part = pkg.sheets.get(sheet_name)
    cells = Cells(ws)
    if not part or not cells.v:
        return None
    m = re.search(r"(\d+)", sheet_name)
    index = int(m.group(1)) if m else None
    # header -----------------------------------------------------------------------------
    lab = cells.find(r"N.?\s*de l.?op[ée]ration", rows=(0, 6))
    r0, c0 = lab if lab else (1, 1)
    hl = cells.find(r"Hauteur de travail", rows=(0, 6))
    hr = hl[0] if hl else 1
    stop = hl[1] if hl and hl[1] > c0 + 1 else c0 + 14
    # codes and title sit right of their labels; the template moved them between columns D and E
    codes_text = " ".join(cells.text(r0, c) for c in range(c0 + 1, stop) if cells.text(r0, c))
    number_text = cells.text(r0 + 1, c0)
    title = next((cells.text(r0 + 1, c) for c in range(c0 + 1, stop) if cells.text(r0 + 1, c)), "")
    codes = op_codes_in(codes_text)
    if not title and not codes:
        return None
    sj = SheetJes(sheet=sheet_name, index=index, number=re.sub(r"\s+", " ", number_text).strip()[:80],
                  op_codes=codes, title=title[:256])
    for c, val in cells.row_cells(hr):
        s = str(val)
        if re.search(r"cible", s, re.I):
            sj.work_height_target = number(s.split(":", 1)[-1]) if ":" in s else number(cells.get(hr, c + 1))
        elif re.search(r"r[ée]elle", s, re.I):
            sj.work_height_real = number(s.split(":", 1)[-1]) if ":" in s else number(cells.get(hr, c + 1))
    # vehicle / times row: labels then values two rows below (alerts) or one row below
    vl = cells.find(r"Type de v[ée]hicule", rows=(3, 9))
    if vl:
        vr = vl[0]
        cols = {}
        for c, val in cells.row_cells(vr):
            s = str(val).lower()
            if "type de v" in s:
                cols["vehicle_type"] = c
            elif "silhouette" in s:
                cols["silhouette"] = c
            elif s.strip().startswith("option"):
                cols["option"] = c
            elif "posture" in s:
                cols["alert_posture"] = c
            elif "charge" in s:
                cols["alert_charge"] = c
            elif "standard" in s:
                cols["time_standard"] = c
            elif "physique" in s:
                cols["time_physical"] = c
        for key, c in cols.items():
            val = next((cells.get(rr, c) for rr in (vr + 1, vr + 2, vr + 3) if cells.text(rr, c) or cells.get(rr, c) == "-"), None)
            if key.startswith("time"):
                setattr(sj, key, number(val))
            elif key.startswith("alert"):
                setattr(sj, key, clean(val) or "-")
            else:
                setattr(sj, key, clean(val)[:64])
    # EPI: check boxes linked to AN5:AP7 (1..7, three per row)
    epi_anchor = cells.find(r"^\s*EPI\s*$", rows=(0, 8), cols=(30, 60))
    er, ec = (epi_anchor[0] + 1, epi_anchor[1]) if epi_anchor else (4, 39)
    flags = [cells.get(er, ec), cells.get(er, ec + 1), cells.get(er, ec + 2), cells.get(er + 1, ec),
             cells.get(er + 1, ec + 1), cells.get(er + 1, ec + 2), cells.get(er + 2, ec)]
    sj.epi = [i + 1 for i, f in enumerate(flags) if as_bool(f)]
    prec = cells.find(r"Pr[ée]cision si EPI", rows=(5, 12))
    if prec:
        sj.epi_precision = clean(cells.get(prec[0], prec[1] + 3))[:160]
    pp = cells.find(r"Points particuliers", rows=(6, 14))
    if pp:
        sj.particular_points = cells.text(pp[0] + 1, pp[1])
    # phases / key points ------------------------------------------------------------------
    hdr = cells.find(r"^\s*Phase\s*$", rows=(8, 30), cols=(0, 4))
    ill = cells.find(r"^\s*Illustrations", rows=(8, 200), cols=(0, 4))
    legend_row = None
    leg = cells.find(r"S[ée]curit", rows=(6, 16), cols=(10, 30))
    if leg:
        legend_row = leg[0]
    kp_rows = []
    if hdr:
        hr, _ = hdr
        colmap = {"phase": 1, "description": 3, "savoir_faire": 9, "n": 15, "text": 16, "why": 21}
        for c, val in cells.row_cells(hr):
            s = str(val).lower()
            if s.strip().startswith("phase"):
                colmap["phase"] = c
            elif "description" in s:
                colmap["description"] = c
            elif "savoir" in s:
                colmap["savoir_faire"] = c
            elif re.fullmatch(r"\s*n\s*[°º]?\s*", s):
                colmap["n"] = c
            elif "points cl" in s:
                colmap["text"] = c
            elif "pourquoi" in s:
                colmap["why"] = c
        end = ill[0] if ill and ill[0] > hr else hr + 16
        for r in range(hr + 1, end):
            ph = {k: cells.text(r, c) for k, c in colmap.items()}
            if not any(ph.values()):
                continue
            sj.phases.append({"n": ph["phase"], "description": ph["description"], "savoir_faire": ph["savoir_faire"]})
            pnum = number(ph["phase"])
            sj.key_points.append({"n": ph["n"], "phase": int(pnum) if pnum else len(sj.phases), "type": None,
                                  "text": ph["text"], "why": ph["why"], "auto": False})
            kp_rows.append(r)
        while sj.key_points and not sj.key_points[-1]["text"] and not sj.key_points[-1]["why"]:
            sj.key_points.pop()
    # signatures / history / ref ------------------------------------------------------------
    sig = cells.find(rf"^\s*(?:SV|RU){_EQ}A\s*$", rows=(10, 300), cols=(0, 4))
    if sig:
        sr = sig[0]
        labels = {}
        for c, val in cells.row_cells(sr):
            for rx, key in SIG_KEYS:
                if key not in labels and re.fullmatch(rf"\s*{rx}\s*", str(val), re.I):
                    labels[key] = clean(val)[:16]
                    sj.signatures[key] = cells.text(sr + 1, c)
        if labels:
            sj.signatures["_labels"] = labels
        vc = next((c for c, val in cells.row_cells(sr) if re.fullmatch(r"\s*Version\s*", str(val), re.I)), None)
        mc = next((c for c, val in cells.row_cells(sr) if re.search(r"Modification", str(val), re.I)), None)
        dc = next((c for c, val in cells.row_cells(sr) if re.fullmatch(r"\s*Date\s*", str(val), re.I)), None)
        last_version = 0
        for r in range(sr + 1, sr + 8):
            ref_cell = next((val for c, val in cells.row_cells(r) if re.match(r"\s*R[ée]f\s*[.:]", str(val), re.I)), None)
            if ref_cell is not None:
                sj.ref = re.sub(r"^\s*R[ée]f\s*[.:]?\s*", "", str(ref_cell)).strip()[:64]
                break
            if mc is None:
                continue
            labelv = cells.text(r, mc)
            if not labelv:
                break  # end of the revision table (the row below holds the title and the page)
            d = cells.get(r, dc) if dc is not None else None
            ver = number(cells.get(r, vc)) if vc is not None else None
            if d is None and ver is None:
                continue
            last_version = int(ver) if ver is not None else last_version + (1 if sj.history else 0)
            sj.history.append({"version": last_version,
                               "label": "Création" if labelv.lower().startswith("cr") else labelv[:120],
                               "date": d.date().isoformat() if isinstance(d, datetime) else clean(d)[:10]})
    if not with_images:
        return sj
    # drawing: key point types, illustrations, header pictograms ---------------------------------
    grid = Grid(pkg.read(part))
    els = pkg.elements(part, grid)
    area = pkg.print_areas.get(sheet_name)
    if area:
        c0, r0, c1, r1 = area
        x0, y0, x1, y1 = grid.x(c0), grid.y(r0), grid.x(c1 + 1), grid.y(r1 + 1)
        els = [e for e in els if x0 <= e.cx <= x1 and y0 <= e.cy <= y1]
    if not els:
        return sj
    legend_sig = {}
    if legend_row is not None:
        labels = []
        for c, val in cells.row_cells(legend_row):
            for rx, typ in LEGEND:
                if re.search(rx, str(val), re.I):
                    labels.append((grid.x(c), typ))
        labels.sort()
        y0, y1 = grid.y(legend_row - 1), grid.y(legend_row + 2)
        for e in els:
            if y0 <= e.cy <= y1 and labels and e.cx >= labels[0][0]:
                typ = [t for x, t in labels if x <= e.cx][-1]
                legend_sig[_signature(pkg, e)] = typ
    for i, r in enumerate(kp_rows):
        if i >= len(sj.key_points) or not sj.key_points[i]["text"]:
            continue
        ya, yb = grid.y(r), grid.y(r + 1)
        xa, xb = grid.x(max(0, colmap["n"] - 1)), grid.x(colmap["why"])
        for e in els:
            if ya - EMU_PT * 2 <= e.cy <= yb + EMU_PT * 2 and xa <= e.cx <= xb:
                typ = legend_sig.get(_signature(pkg, e)) or GEOM_TYPES.get((e.geom or "").lower() if e.kind == "shape" else "")
                if typ:
                    sj.key_points[i]["type"] = typ
                    break
    band_top = grid.y(ill[0] + 1) if ill else None
    band_bottom = grid.y(sig[0]) if sig else None
    if band_top is not None:
        band_bottom = band_bottom or band_top + 30 * EMU_PT * 20
        sj.slots = _illustrations(pkg, els, band_top, band_bottom)
    # header pictograms (top right, above the vehicle row)
    if vl:
        top = grid.y(vl[0])
        left = grid.x(20)
        picto = [e for e in els if e.cy < top and e.cx > left]
        if picto:
            region = (min(e.box[0] for e in picto), min(e.box[1] for e in picto),
                      max(e.box[2] for e in picto), max(e.box[3] for e in picto))
            im, ann = render_region(pkg, picto, region, max_px=600)
            if im is not None:
                sj.pictos = Slot("pictos", "PICTOS", to_png(im), "image/png", im.size[0], im.size[1], ann)
    return sj


def _signature(pkg: Package, e: Element):
    if e.kind == "pic":
        data = pkg.media(e.image) or b""
        return ("pic", hashlib.md5(data).hexdigest())
    return ("shape", (e.geom or "").lower(), e.fill)


def _reading_order(items: list, box_of) -> list:
    """Sort boxes like the printed page: rows from top to bottom, left to right inside a row."""
    rows: list = []
    for it in sorted(items, key=lambda it: (box_of(it)[1] + box_of(it)[3]) / 2):
        b = box_of(it)
        cy = (b[1] + b[3]) / 2
        for row in rows:
            if row["top"] <= cy <= row["bottom"]:
                row["items"].append(it)
                break
        else:
            rows.append({"top": b[1], "bottom": b[3], "items": [it]})
    out = []
    for row in rows:
        out.extend(sorted(row["items"], key=lambda it: box_of(it)[0]))
    return out


def _illustrations(pkg: Package, els: list, top: float, bottom: float) -> list:
    band = [e for e in els if top - 2 * EMU_PT * 10 <= e.cy <= bottom]
    pics = [e for e in band if e.kind == "pic" and top <= e.cy]
    if not pics:
        return []
    biggest = max(e.area for e in pics)
    mains = [e for e in pics if e.area >= 0.22 * biggest]
    # a mid-sized picture lying on no main photo is a photo of its own; small stray icons are dropped
    for e in sorted(pics, key=lambda e: -e.area):
        if e not in mains and e.area >= 0.08 * biggest and not any(_overlap(e.box, m.box) > 0.25 * e.area for m in mains):
            mains.append(e)
    labels = [e for e in band if e.kind == "shape" and e.text and len(e.text) <= 40
              and not any(_overlap(e.box, m.box) > 0.5 * max(e.area, 1) for m in mains)]
    groups: dict = {}
    owner: dict = {}
    for m in sorted(mains, key=lambda e: e.box[1]):
        best, dist = None, None
        for lb in labels:
            if lb.box[3] > m.box[1] + 0.35 * m.h:
                continue  # the title is above (or on the top of) its photo
            if not (m.box[0] - 0.15 * m.w <= lb.cx <= m.box[2] + 0.15 * m.w):
                continue
            d = m.box[1] - lb.box[3]
            if d > 0.3 * m.h + 40 * EMU_PX:
                continue  # too far above: belongs to another row of photos
            if dist is None or d < dist:
                best, dist = lb, d
        key = best.z if best is not None else f"m{m.z}"
        if best is None:  # an untitled photo right below a titled one continues that box (stacked photos)
            for p in mains:
                if p is m or p.z not in owner:
                    continue
                hov = min(p.box[2], m.box[2]) - max(p.box[0], m.box[0])
                gap = m.box[1] - p.box[3]
                if hov >= 0.5 * min(p.w, m.w) and -0.25 * m.h <= gap <= 0.3 * m.h + 40 * EMU_PX:
                    key = owner[p.z]
                    break
        owner[m.z] = key
        groups.setdefault(key, (best, []))[1].append(m)
    label_z = {lb.z for lb in labels}
    entries = []
    for key, (lb, members) in groups.items():
        region = (min(m.box[0] for m in members), min(m.box[1] for m in members),
                  max(m.box[2] for m in members), max(m.box[3] for m in members))
        entries.append((region, lb, True))
    # labelled boxes without photo stay as empty boxes
    for lb in labels:
        if lb.z not in groups and re.search(r"PHASE|VUE|ENSEMBLE", norm_label(lb.text)):
            entries.append((lb.box, lb, False))

    def rank(item):  # overview(s) first, then the phases in their order, then the other boxes
        i, (region, lb, _) = item
        up = norm_label(lb.text) if lb is not None else ""
        m = re.search(r"PHASE\s*(\d+)", up)
        if re.search(r"\bVUE\b|ENSEMBLE", up):
            return (0, 0, i)
        return (1, int(m.group(1)), i) if m else (2, 0, i)

    ordered = sorted(enumerate(_reading_order(entries, lambda en: en[0])), key=rank)
    slots, used = [], set()
    for _, (region, lb, has_photo) in ordered:
        label = _label_text(lb.text) if lb is not None else "ILLUSTRATION"
        if not has_photo:
            slots.append(Slot(_slot_id(label, used), label))
            continue
        im, ann = render_region(pkg, els, region, skip=label_z)
        if im is None:
            continue
        slots.append(Slot(_slot_id(label, used), label, to_jpeg(im), "image/jpeg", im.size[0], im.size[1], ann))
    return slots


# ------------------------------------------------------------------------------------ workbook
@dataclass
class ChronoRow:
    jes: int
    label: str
    vehicle: str = ""
    option: str = ""


@dataclass
class WorkbookJes:
    file: str
    station_code: str | None
    line_code: str | None
    hypothese: str = ""
    chrono: list = field(default_factory=list)
    sheets: list = field(default_factory=list)
    warnings: list = field(default_factory=list)
    jes_sheets: int = 0               # sheets named JESn found in the workbook


def _station_from(cells: Cells) -> str | None:
    for val in cells.v.values():
        if isinstance(val, str):
            m = STATION_CODE.search(val.upper())
            if m:
                return m.group(1)
    return None


def read_workbook(path_or_bytes, filename: str, with_images: bool = True, progress=None) -> WorkbookJes:
    import openpyxl

    pkg = Package(path_or_bytes)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        wb = openpyxl.load_workbook(path_or_bytes if not isinstance(path_or_bytes, bytes) else io.BytesIO(path_or_bytes),
                                    read_only=True, data_only=True)
    try:
        out = WorkbookJes(file=filename, station_code=None, line_code=None)
        names = wb.sheetnames
        extr = next((n for n in names if re.search(r"EXTRACTION", n, re.I)), None)
        if extr:
            cells = Cells(wb[extr])
            out.station_code = _station_from(cells)
            hyp = cells.find(r"^\s*Hypoth")
            if hyp:
                out.hypothese = clean(cells.get(hyp[0], hyp[1] + 1) or cells.get(hyp[0], hyp[1] + 2))
        chrono = next((n for n in names if re.search(r"chronolog", n, re.I)), None)
        if chrono:
            cells = Cells(wb[chrono])
            out.station_code = out.station_code or _station_from(cells)
            hdr = cells.find(r"N.?\s*JES", rows=(0, 15), cols=(0, 4))
            if hdr:
                hr, jc = hdr
                op_col = next((c for c, v in cells.row_cells(hr) if re.fullmatch(r"\s*OP[ÉE]RATION\s*", str(v), re.I)), jc + 2)
                veh_col = next((c for c, v in cells.row_cells(hr) if re.search(r"Type\s*VH", str(v), re.I)), None)
                opt_col = next((c for c, v in cells.row_cells(hr) if re.fullmatch(r"\s*Option\s*", str(v), re.I)), None)
                for r in range(hr + 1, cells.max_row + 1):
                    j = re.search(r"JES\s*(\d+)", cells.text(r, jc), re.I)
                    label = cells.text(r, op_col)
                    if j and label:
                        out.chrono.append(ChronoRow(int(j.group(1)), label,
                                                    cells.text(r, veh_col) if veh_col is not None else "",
                                                    cells.text(r, opt_col) if opt_col is not None else ""))
        if out.station_code:
            m = re.match(r"\d([A-Z]{2}\d)", out.station_code)
            out.line_code = m.group(1) if m else None
        jes_sheets = [n for n in names if re.match(r"\s*JES\s*\d+\s*$", n, re.I)]
        jes_sheets.sort(key=lambda n: int(re.search(r"\d+", n).group(0)))
        out.jes_sheets = len(jes_sheets)
        if not jes_sheets:
            return out
        for k, name in enumerate(jes_sheets):
            try:
                sj = parse_jes_sheet(pkg, name, wb[name], with_images=with_images)
            except Exception as exc:  # noqa: BLE001 - one damaged sheet must not stop the import
                out.warnings.append(f"{name} : lecture impossible ({type(exc).__name__}: {exc})")
                continue
            if sj is not None:
                out.sheets.append(sj)
            if progress:
                progress(k + 1, len(jes_sheets))
        return out
    finally:
        wb.close()


def today() -> str:
    return date.today().isoformat()
