import asyncio
import json
import os
import ssl
import time
import urllib.request

# The decky plugin module is located at decky-loader/plugin
import decky

from sheet_parser import extract_name_colors, parse_sheet

SHEET_ID = "1C3ZpKCTQJXFwUBgZKZRdLOvGqDGlVijb"
TABS = [
    {"key": "izalki", "gid": "2007866856", "label": "이잘키 세팅", "shortLabel": "이잘키"},
    {"key": "kinder", "gid": "1582322697", "label": "유치원생 세팅", "shortLabel": "유치원생"},
    {"key": "akgwi", "gid": "1506691160", "label": "악귀 세팅", "shortLabel": "악귀"},
]
CACHE_FILE = os.path.join(decky.DECKY_PLUGIN_RUNTIME_DIR, "sheets.json")
# 파서 결과 형식이 바뀌면 올린다. 다른 버전으로 저장된 시트는 버리고 다시 받는다.
PARSER_VERSION = 3


def _ssl_context() -> ssl.SSLContext:
    # Decky의 내장 파이썬은 시스템 인증서를 못 찾는 경우가 있어 직접 지정한다.
    try:
        import certifi

        return ssl.create_default_context(cafile=certifi.where())
    except Exception:
        pass
    for path in ("/etc/ssl/certs/ca-certificates.crt", "/etc/ssl/cert.pem"):
        if os.path.exists(path):
            return ssl.create_default_context(cafile=path)
    return ssl.create_default_context()


def _download_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (decky zzz-setting-sheet)"})
    with urllib.request.urlopen(req, timeout=20, context=_ssl_context()) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _download_csv(gid: str) -> str:
    return _download_text(
        f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/export?format=csv&gid={gid}"
    )


def _download_html(gid: str) -> str:
    return _download_text(
        f"https://docs.google.com/spreadsheets/d/{SHEET_ID}/htmlview/sheet?headers=false&gid={gid}"
    )


class Plugin:
    def _read_cache(self) -> dict:
        try:
            with open(CACHE_FILE, encoding="utf-8") as f:
                cache = json.load(f)
            return {k: v for k, v in cache.items() if v.get("parser_version") == PARSER_VERSION}
        except FileNotFoundError:
            return {}
        except Exception as e:
            decky.logger.error(f"캐시 읽기 실패: {e}")
            return {}

    def _write_cache(self, data: dict) -> None:
        os.makedirs(os.path.dirname(CACHE_FILE), exist_ok=True)
        tmp = CACHE_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False)
        os.replace(tmp, CACHE_FILE)

    # 저장된 데이터를 돌려준다. 한 번도 새로고침하지 않았다면 빈 값.
    async def get_data(self) -> dict:
        return {"tabs": TABS, "sheets": self._read_cache(), "errors": []}

    # 시트를 다시 받아 저장한다. 실패한 탭은 이전 데이터를 유지한다.
    async def refresh(self) -> dict:
        loop = asyncio.get_event_loop()
        cache = self._read_cache()
        errors = []

        async def fetch_tab(tab: dict):
            csv_task = loop.run_in_executor(None, _download_csv, tab["gid"])
            html_task = loop.run_in_executor(None, _download_html, tab["gid"])
            csv_text = await csv_task
            colors = {}
            try:
                html_text = await html_task
                colors = extract_name_colors(html_text)
            except Exception as e:
                decky.logger.warning(f"{tab['label']} 색상 추출 실패 (기본 표시로 진행): {e}")
            sheet = parse_sheet(csv_text, colors=colors)
            sheet["updated_at"] = int(time.time())
            sheet["parser_version"] = PARSER_VERSION
            return tab, sheet

        results = await asyncio.gather(*(fetch_tab(tab) for tab in TABS), return_exceptions=True)
        for tab, result in zip(TABS, results):
            if isinstance(result, Exception):
                decky.logger.error(f"{tab['label']} 새로고침 실패: {result}")
                errors.append(f"{tab['label']}: {result}")
            else:
                _, sheet = result
                cache[tab["key"]] = sheet
        if len(errors) < len(TABS):
            self._write_cache(cache)
        return {"tabs": TABS, "sheets": cache, "errors": errors}

    async def _main(self):
        decky.logger.info("ZZZ Setting Sheet loaded")

    async def _unload(self):
        pass

    async def _uninstall(self):
        pass
