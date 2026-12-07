"""젠존제 세팅 시트(CSV)를 캐릭터별 데이터로 정리한다.

시트 구조 (2026-10 기준):
  - 0행: 1열에 시트 제목 (예: "젠레스 존 제로 이잘키 세팅 3.1V")
  - 헤더 위: 1열에 공통 안내 문구
  - 헤더 행: 0열이 "캐릭명"
  - 헤더 바로 아래: 하위 헤더 (디스크 주옵션 4, 5, 6 등)
  - 이후 블록 반복: [세팅 행 1개 이상] → 빈 행 → [진영 행] → [캐릭터 이름 행]
    시트에서는 0열의 초상화 칸(세로 병합) 아래에 이름이 있어서, CSV에서는
    이름 행이 자기 세팅 행보다 뒤에 나온다. 세팅 행을 모아 두었다가 다음에
    나오는 이름 행에 붙인다.
  - 진영 행 뒤쪽 열에 값이 있으면(포지션 추가 메모 등) 같은 블록의 마지막 세팅에 이어 붙인다.
  - 1열이 "진영"이 아닌 시트(악귀 세팅)는 진영 행 없이 1열부터 바로 세팅 값이다.
  - 마지막 이름 행 뒤에 남은 세팅 행은 주인이 없으므로 버린다.
"""

import csv
import io
import re

NAME_HEADER = "캐릭명"
FACTION_HEADER = "진영"
_IGNORED_BG = {"#ffffff", "#fff", "white", "transparent", "none"}
_STYLE_RE = re.compile(r"<style[^>]*>(.*?)</style>", re.IGNORECASE | re.DOTALL)
_CSS_RULE_RE = re.compile(r"\.([a-zA-Z0-9_-]+)\s*\{([^}]*)\}")
_BG_COLOR_RE = re.compile(r"background-color\s*:\s*([^;]+)", re.IGNORECASE)
_TR_RE = re.compile(r"<tr\b[^>]*>(.*?)</tr>", re.IGNORECASE | re.DOTALL)
_FIRST_TD_RE = re.compile(r"<td\b([^>]*)>(.*?)</td>", re.IGNORECASE | re.DOTALL)
_CLASS_ATTR_RE = re.compile(r'class\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))', re.IGNORECASE)
_BR_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")
_NUM_ENTITY_RE = re.compile(r"&#(x[0-9a-fA-F]+|\d+);")
_NAMED_ENTITIES = {
    "&amp;": "&",
    "&lt;": "<",
    "&gt;": ">",
    "&quot;": '"',
    "&#39;": "'",
    "&apos;": "'",
    "&nbsp;": " ",
}


def _clean(text: str) -> str:
    return (text or "").replace("\r\n", "\n").strip()


def _one_line(text: str) -> str:
    return re.sub(r"\s*\n\s*", " ", _clean(text))


def _unescape_html(text: str) -> str:
    for entity, ch in _NAMED_ENTITIES.items():
        if entity in text:
            text = text.replace(entity, ch)

    def _replace_num(match):
        raw = match.group(1)
        try:
            code = int(raw[1:], 16) if raw[0] in ("x", "X") else int(raw)
            return chr(code)
        except Exception:
            return match.group(0)

    return _NUM_ENTITY_RE.sub(_replace_num, text)


def extract_name_colors(html_text: str) -> dict:
    """Google Sheets htmlview HTML에서 캐릭명 → 셀 배경색(#rrggbb) 매핑을 뽑는다.
    Decky PyInstaller 환경 호환을 위해 표준 re 모듈만 사용한다.
    """
    css = "\n".join(_STYLE_RE.findall(html_text))

    bg_by_class = {}
    for match in _CSS_RULE_RE.finditer(css):
        cls_name, body = match.group(1), match.group(2)
        bg = _BG_COLOR_RE.search(body)
        if not bg:
            continue
        color = bg.group(1).strip().lower()
        if color not in _IGNORED_BG:
            bg_by_class[cls_name] = color

    colors = {}
    for tr_body in _TR_RE.findall(html_text):
        td_match = _FIRST_TD_RE.search(tr_body)
        if not td_match:
            continue
        attrs, inner = td_match.group(1), td_match.group(2)
        text = _BR_RE.sub("\n", inner)
        text = _TAG_RE.sub("", text)
        name = _one_line(_unescape_html(text))
        if not name or name == NAME_HEADER:
            continue
        cls_match = _CLASS_ATTR_RE.search(attrs)
        if not cls_match:
            continue
        cls_attr = cls_match.group(1) or cls_match.group(2) or cls_match.group(3) or ""
        for cls_name in cls_attr.split():
            if cls_name in bg_by_class:
                colors[name] = bg_by_class[cls_name]
    return colors


def _build_columns(header: list, sub: list) -> list:
    """헤더 + 하위 헤더로 각 열의 표시 이름을 만든다. 병합 셀은 왼쪽 헤더를 이어받는다."""
    width = max(len(header), len(sub))
    header = header + [""] * (width - len(header))
    sub = sub + [""] * (width - len(sub))
    cols = []
    last = ""
    for h, s in zip(header, sub):
        h, s = _one_line(h), _one_line(s)
        if h:
            last = h
        base = h or last
        if s:
            label = f"{base} {s}" if base else s
        else:
            label = base
        cols.append(label)
    return cols


def parse_sheet(csv_text: str, colors=None) -> dict:
    color_map = colors or {}
    rows = list(csv.reader(io.StringIO(csv_text)))
    rows = [[_clean(c) for c in r] for r in rows]

    header_idx = next(
        (i for i, r in enumerate(rows) if r and _one_line(r[0]) == NAME_HEADER), None
    )
    if header_idx is None:
        raise ValueError("시트에서 '캐릭명' 헤더 행을 찾지 못했어요.")

    # 제목과 공통 안내 (헤더 위쪽에서 비어 있지 않은 셀들)
    title = ""
    notes = []
    for r in rows[:header_idx]:
        cells = [c for c in r if c]
        if not cells:
            continue
        if not title:
            title = _one_line(cells[0])
        else:
            notes.extend(cells)

    header = rows[header_idx]
    sub = rows[header_idx + 1] if header_idx + 1 < len(rows) else []
    # 하위 헤더 행은 숫자/짧은 라벨만 있는 행일 때만 인정
    sub_is_header = sub and not _one_line(sub[0]) and not any(
        len(c) > 6 for c in sub
    ) and any(sub)
    if not sub_is_header:
        sub = []
    columns = _build_columns(header, sub)
    start = header_idx + (2 if sub_is_header else 1)
    has_faction = len(header) > 1 and _one_line(header[1]) == FACTION_HEADER
    data_start = 2 if has_faction else 1

    characters = []
    faction = ""
    # 아직 이름 행을 만나지 않은 세팅들. 각 세팅은 {열 번호: 값}.
    pending = []

    def to_build(cells: dict) -> dict:
        fields = [
            {"label": columns[i] or "기타", "value": cells[i]} for i in sorted(cells)
        ]
        return {"fields": fields}

    def data_of(r: list) -> dict:
        return {i: r[i] for i in range(data_start, len(columns)) if r[i]}

    for r in rows[start:]:
        r = r + [""] * (len(columns) - len(r))
        if not any(r):
            continue
        name_cell = _one_line(r[0])
        faction_cell = _one_line(r[1]) if has_faction and len(r) > 1 else ""
        has_data = any(r[data_start:])

        if name_cell:
            # 이름 행: 모아 둔 세팅을 이 캐릭터에 붙인다.
            builds = pending + ([data_of(r)] if has_data else [])
            pending = []
            if builds:
                characters.append(
                    {
                        "id": f"{len(characters)}",
                        "name": name_cell,
                        "faction": faction,
                        "color": color_map.get(name_cell, ""),
                        "builds": [to_build(b) for b in builds],
                    }
                )
            continue
        if faction_cell and not any(r[2:4]):
            # 진영 행. 뒤쪽 열 메모는 같은 블록의 마지막 세팅에 이어 붙인다.
            faction = faction_cell
            if pending:
                last = pending[-1]
                for i, value in data_of(r).items():
                    last[i] = f"{last[i]}\n{value}" if i in last else value
            continue

        # 세팅 행
        pending.append(data_of(r))

    factions = []
    for c in characters:
        if c["faction"] not in factions:
            factions.append(c["faction"])

    return {
        "title": title,
        "notes": "\n".join(notes),
        "factions": factions,
        "characters": characters,
    }
