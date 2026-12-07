"""sheet_parser 테스트. 실행: python3 tests/test_parser.py"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "py_modules"))

from sheet_parser import extract_name_colors, parse_sheet  # noqa: E402

# 실제 시트처럼 세팅 행이 먼저, 진영·이름 행이 블록 끝에 온다.
FACTION_SHEET = """\
,젠레스 존 제로 이잘키 세팅 3.1V,,,,
,,,,,
,1. 마을 스탯창 기준,,,,
캐릭명,진영,특성,W-엔진,디스크 주옵션,
,,,,4,5
,,이상,돌아온 날개의 시,이상 마스터리,공격력
,,,,,
,다야트 결사단,,,,
레미엘,,,,,
,,격파,진홍달의 은관,치명타 확률,관통률
,,지원,스팀 오븐,,
,,,,,
,AOD,,,추가 메모,
록시,,,,,
,,이상,주인 없는 엔진,,
"""

NO_FACTION_SHEET = """\
한정 캐릭터 악귀 세팅 (서폿 제외),,,,,
,,,,,
"기준 : 명함전용엔진, 마을 스탯",,,,,
캐릭명,4세트,2세트,주옵,치명타,기타
,,,,,
,송곳니 메탈,파에톤의 노래,공 3100,,메모
,,,,,
,,,,,
제인,,,,,
,깃털에 얽힌 맹세,블루스/카재,공 4000,,
,,,,,
레미엘,,,,,
"""


class ParserTest(unittest.TestCase):
    def test_builds_attach_to_following_name(self):
        s = parse_sheet(FACTION_SHEET)
        self.assertEqual(s["title"], "젠레스 존 제로 이잘키 세팅 3.1V")
        self.assertEqual(s["factions"], ["다야트 결사단", "AOD"])
        # 마지막 이름 뒤에 남은 세팅 행은 버린다.
        self.assertEqual([c["name"] for c in s["characters"]], ["레미엘", "록시"])
        remiel, roxy = s["characters"]
        self.assertEqual(remiel["faction"], "다야트 결사단")
        self.assertEqual(
            remiel["builds"],
            [
                {
                    "fields": [
                        {"label": "특성", "value": "이상"},
                        {"label": "W-엔진", "value": "돌아온 날개의 시"},
                        {"label": "디스크 주옵션 4", "value": "이상 마스터리"},
                        {"label": "디스크 주옵션 5", "value": "공격력"},
                    ]
                }
            ],
        )
        # 세팅 행이 여러 개면 모두 같은 캐릭터의 세팅이다.
        self.assertEqual(roxy["faction"], "AOD")
        self.assertEqual(len(roxy["builds"]), 2)
        self.assertEqual(roxy["builds"][0]["fields"][1], {"label": "W-엔진", "value": "진홍달의 은관"})

    def test_faction_row_memo_is_appended(self):
        roxy = parse_sheet(FACTION_SHEET)["characters"][1]
        self.assertEqual(
            roxy["builds"][-1]["fields"],
            [
                {"label": "특성", "value": "지원"},
                {"label": "W-엔진", "value": "스팀 오븐"},
                {"label": "디스크 주옵션 4", "value": "추가 메모"},
            ],
        )

    def test_no_faction_sheet(self):
        s = parse_sheet(NO_FACTION_SHEET)
        self.assertEqual(s["title"], "한정 캐릭터 악귀 세팅 (서폿 제외)")
        self.assertEqual(s["notes"], "기준 : 명함전용엔진, 마을 스탯")
        self.assertEqual(s["factions"], [""])
        self.assertEqual([c["name"] for c in s["characters"]], ["제인", "레미엘"])
        self.assertEqual(
            s["characters"][0]["builds"][0]["fields"],
            [
                {"label": "4세트", "value": "송곳니 메탈"},
                {"label": "2세트", "value": "파에톤의 노래"},
                {"label": "주옵", "value": "공 3100"},
                {"label": "기타", "value": "메모"},
            ],
        )

    def test_extract_name_colors_and_attach(self):
        html = """
        <html><head><style>
          .s0{background-color:#ffffff;color:#000000;}
          .s1{background-color:#FFAEAD;color:#000000;}
          .s2{background-color:#93c47d;color:#000000;}
        </style></head><body><table>
          <tr><th>1</th><td class="s0">캐릭명</td><td class="s0">진영</td></tr>
          <tr><th>2</th><td class="s1">레미엘</td><td class="s0"></td></tr>
          <tr><th>3</th><td class="s2">록시</td><td class="s0"></td></tr>
        </table></body></html>
        """
        colors = extract_name_colors(html)
        self.assertEqual(colors, {"레미엘": "#ffaead", "록시": "#93c47d"})

        s = parse_sheet(FACTION_SHEET, colors=colors)
        self.assertEqual(
            [(c["name"], c["color"]) for c in s["characters"]],
            [("레미엘", "#ffaead"), ("록시", "#93c47d")],
        )


if __name__ == "__main__":
    unittest.main()
