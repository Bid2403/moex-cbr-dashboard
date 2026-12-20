#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Сборщик истории MOEX/ЦБ РФ для GitHub Pages.

Назначение: получать исходные записи официальных API, хранить их без переименования
полей в data/market_data.json и выполнять безопасное инкрементальное слияние.
Связи: запускается .github/workflows/update_data.yml; JSON читается js/app.js.
При ошибке отдельного источника его предыдущая ветка data остаётся нетронутой.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import sys
import time
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Callable, Iterable
from zoneinfo import ZoneInfo

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parents[1]
DB_PATH = ROOT / "data" / "market_data.json"
START_DATE = date(1992, 1, 1)
CALENDAR_START_YEAR = 2004
MOSCOW = ZoneInfo("Europe/Moscow")

SESSION = requests.Session()
SESSION.headers.update({
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/xml, text/html, */*",
})

# Таймауты: (на установку соединения, на чтение ответа)
PROXY_TIMEOUT = (8, 45)
DIRECT_TIMEOUT = (6, 30)
RETRIES = 2
PAGE_SIZE = 100
MOEX = "https://" + ".".join(["iss", "moex", "com"])
CBR = "https://" + ".".join(["www", "cbr", "ru"])
CALENDAR_API = "https://" + ".".join(["isdayoff", "ru"]) + "/api/getdata"

CURRENCIES = {"USD": "R01235", "EUR": "R01239", "GBP": "R01035", "CNY": "R01375", "JPY": "R01820"}
TICKERS = ("SBER", "AFLT", "DOMRF", "VTBR")

WORKER_PROXY_URL = "https://" + ".".join(["cbr-proxy", "bid2403", "workers", "dev"]) + "/"
GAS_EXEC_URL = (
    "https://" + ".".join(["script", "google", "com"]) +
    "/macros/s/AKfycbxmWccLARsRUCMB8LGch2WYXEO6DQo2pCV3jowxGqQAJodRlZMBcOKFjaEWlNWmjPgvHA/exec"
)


def _build_worker_proxy(target_url: str) -> str:
    return f"{WORKER_PROXY_URL}?url={urllib.parse.quote(target_url, safe='')}"


def _build_gas_proxy(target_url: str) -> str:
    return f"{GAS_EXEC_URL}?url={urllib.parse.quote(target_url, safe='')}"


PROXIES: list[tuple[str, Callable[[str], str]]] = [
    ("Cloudflare Worker", _build_worker_proxy),
    ("Google Script", _build_gas_proxy),
]

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
LOG = logging.getLogger("fetch_data")


def iso_today() -> date:
    """Возвращает текущую календарную дату в часовом поясе МСК."""
    return datetime.now(MOSCOW).date()


def _build_full_url(url: str, params: dict | None = None) -> str:
    """Собирает полный URL с query-параметрами для корректной передачи в прокси."""
    if not params:
        return url
    parsed = urllib.parse.urlsplit(url)
    existing_q = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True)
    new_q = [(str(k), str(v)) for k, v in params.items() if v is not None]
    query_str = urllib.parse.urlencode(existing_q + new_q)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, query_str, parsed.fragment))


def _validate_response_body(full_url: str, text: str) -> None:
    """Проверяет, что прокси вернул реальные данные API, а не HTML-заглушку с ошибкой."""
    stripped = text.strip()
    if not stripped:
        raise ValueError("Получен пустой ответ от сервера")
    if "Proxy Error" in stripped or "https://google.com" in stripped:
        raise ValueError(f"Ответ содержит страницу ошибки прокси: {stripped[:80]}")
    if "/hd_base/" not in full_url and stripped.lower().startswith("<!doctype"):
        raise ValueError(f"Ожидался JSON/XML, но получен HTML: {stripped[:80]}")


def request(url: str, *, params: dict | None = None) -> requests.Response:
    """Выполняет HTTP GET через прокси-шлюзы (с fallback на прямой запрос)."""
    full_url = _build_full_url(url, params)
    is_ru_finance = ("iss.moex.com" in full_url) or ("cbr.ru" in full_url)
    proxy_target = re.sub(r"^https://iss\.moex\.com", "http://" + ".".join(["iss", "moex", "com"]), full_url, flags=re.IGNORECASE)

    routes: list[tuple[str, str, tuple[int, int]]] = []
    if is_ru_finance:
        for proxy_name, builder in PROXIES:
            routes.append((proxy_name, builder(proxy_target), PROXY_TIMEOUT))
        routes.append(("Direct", full_url, DIRECT_TIMEOUT))
    else:
        routes.append(("Direct", full_url, DIRECT_TIMEOUT))
        for proxy_name, builder in PROXIES:
            routes.append((proxy_name, builder(full_url), PROXY_TIMEOUT))

    last_error: Exception | None = None
    for attempt in range(1, RETRIES + 1):
        for route_name, target_url, timeout in routes:
            try:
                response = SESSION.get(target_url, timeout=timeout)
                response.raise_for_status()
                if "/scripts/XML_" in full_url:
                    decoded = response.content.decode("windows-1251", errors="replace")
                else:
                    decoded = response.text
                _validate_response_body(full_url, decoded)
                return response
            except Exception as exc:
                last_error = exc
                LOG.warning("Запрос %s [%s, попытка %s/%s]: %s", url, route_name, attempt, RETRIES, exc)
        if attempt < RETRIES:
            time.sleep(attempt * 2)

    raise RuntimeError(f"Не удалось получить {url}: {last_error}")
def parse_xml_records(xml_text: str, record_tag: str = "Record") -> list[dict[str, Any]]:
    """Разбирает XML в список словарей, сохраняя исходные имена атрибутов и тегов."""
    root = ET.fromstring(xml_text.lstrip("\ufeff"))
    nodes = root.findall(f".//{record_tag}")
    if not nodes:
        nodes = [n for n in root.iter() if n is not root and (n.attrib or list(n))]
    result = []
    for node in nodes:
        row: dict[str, Any] = dict(node.attrib)
        for child in list(node):
            value = (child.text or "").strip()
            row[child.tag] = value
        if row:
            result.append(row)
    return result


def _parse_moex_json(raw_text: str) -> dict[str, Any]:
    """Безопасно разбирает JSON от MOEX ISS, заменяя невалидные NaN/Infinity на null."""
    cleaned = re.sub(r"\b(?:NaN|-?Infinity)\b", "null", raw_text)
    obj = json.loads(cleaned)
    if not isinstance(obj, dict) or "history" not in obj:
        raise ValueError("Ответ MOEX не содержит блок history")
    return obj

def moex_history(path: str, start: date, end: date, *, board: str | None = None) -> list[dict[str, Any]]:
    """Загружает все страницы MOEX ISS history и возвращает полные торговые строки."""
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        params = {
            "from": start.isoformat(), "till": end.isoformat(),
            "start": offset, "limit": PAGE_SIZE, "iss.meta": "off", "iss.only": "history",
        }
        if board:
            params["boardid"] = board
        payload = None
        last_json_err: Exception | None = None
        for json_attempt in range(1, 4):
            try:
                raw_text = request(f"{MOEX}{path}", params=params).text
                payload = _parse_moex_json(raw_text)
                break
            except Exception as exc:
                last_json_err = exc
                LOG.warning("Битый JSON MOEX %s (offset=%s, попытка %s/3): %s", path, offset, json_attempt, exc)
                time.sleep(json_attempt * 1.5)
        if payload is None:
            raise RuntimeError(f"Не удалось разобрать JSON {path} (offset={offset}): {last_json_err}")

        block = payload.get("history", {})
        columns = block.get("columns", [])
        data = block.get("data", [])
        page = [dict(zip(columns, values)) for values in data]
        rows.extend(page)
        if len(data) < PAGE_SIZE:
            break
        offset += PAGE_SIZE
    return rows



def collect_moex(start: date, end: date) -> dict[str, Any]:
    """Собирает акции TQBR и индекс RUSFARCN1W с полной пагинацией ISS."""
    stocks: dict[str, list[dict[str, Any]]] = {}
    for ticker in TICKERS:
        path = f"/iss/history/engines/stock/markets/shares/boards/TQBR/securities/{ticker}.json"
        stocks[ticker] = moex_history(path, start, end, board="TQBR")
        LOG.info("MOEX %s: %s строк", ticker, len(stocks[ticker]))
    index_path = "/iss/history/engines/stock/markets/index/securities/RUSFARCN1W.json"
    rusfar = moex_history(index_path, start, end)
    LOG.info("MOEX RUSFARCN1W: %s строк", len(rusfar))
    return {"stocks": stocks, "rusfarcn1w": rusfar}


def collect_currencies(start: date, end: date) -> dict[str, list[dict[str, Any]]]:
    """Получает XML_dynamic.asp для пяти валют с исходными Date/Nominal/Value/VunitRate."""
    result = {}
    for code, valute_id in CURRENCIES.items():
        xml = request(f"{CBR}/scripts/XML_dynamic.asp", params={
            "date_req1": start.strftime("%d/%m/%Y"), "date_req2": end.strftime("%d/%m/%Y"),
            "VAL_NM_RQ": valute_id,
        }).content.decode("windows-1251", errors="replace")
        result[code] = parse_xml_records(xml)
        LOG.info("ЦБ валюты %s: %s строк", code, len(result[code]))
    return result


def collect_gold(start: date, end: date) -> list[dict[str, Any]]:
    """Получает записи золота XML_metall.asp Code=1, сохраняя исходные поля."""
    xml = request(f"{CBR}/scripts/XML_metall.asp", params={
        "date_req1": start.strftime("%d/%m/%Y"), "date_req2": end.strftime("%d/%m/%Y"), "code": "1",
    }).content.decode("windows-1251", errors="replace")
    records = parse_xml_records(xml)
    return [r for r in records if str(r.get("Code", "1")) == "1"]


def table_rows(url: str, start: date, end: date) -> tuple[list[dict[str, Any]], str]:
    """Извлекает строки таблиц HTML ЦБ, сохраняя заголовки колонок как имена полей."""
    html = request(url, params={
        "UniDbQuery.Posted": "True", "UniDbQuery.From": start.strftime("%d.%m.%Y"),
        "UniDbQuery.To": end.strftime("%d.%m.%Y"),
    }).text
    soup = BeautifulSoup(html, "lxml")
    rows: list[dict[str, Any]] = []
    for table in soup.find_all("table"):
        headers = [re.sub(r"\s+", " ", th.get_text(" ", strip=True)) for th in table.find_all("th")]
        for tr in table.find_all("tr"):
            cells = tr.find_all(["td", "th"])
            if not cells or cells[0].name == "th":
                continue
            values = [re.sub(r"\s+", " ", td.get_text(" ", strip=True)) for td in cells]
            if len(values) >= 2:
                keys = headers if len(headers) == len(values) else [f"column_{i+1}" for i in range(len(values))]
                rows.append(dict(zip(keys, values)))
    return rows, html


def collect_ruonia(start: date, end: date) -> list[dict[str, Any]]:
    """Получает все девять колонок RUONIA; при недоступности HTML использует XML."""
    try:
        rows, _ = table_rows(f"{CBR}/hd_base/ruonia/dynamics/", start, end)
        if rows:
            aliases = ("ruoniaDate", "ruoniaRate", "ruoniaVolume", "ruoniaTrades",
                       "ruoniaMin", "ruoniaMax", "ruoniaP25", "ruoniaP75", "ruoniaPubDate")
            for row in rows:
                for index, value in enumerate(list(row.values())[:len(aliases)]):
                    row.setdefault(aliases[index], value)
            return rows
        raise RuntimeError("На странице RUONIA не найдена таблица с данными")
    except Exception as html_error:
        LOG.warning("RUONIA HTML недоступна (%s), пробуем XML", html_error)
        xml = request(f"{CBR}/scripts/XML_ruonia.asp", params={
            "date_req1": start.strftime("%d/%m/%Y"), "date_req2": end.strftime("%d/%m/%Y"),
        }).content.decode("windows-1251", errors="replace")
        return parse_xml_records(xml)


def collect_key_rate(start: date, end: date) -> list[dict[str, Any]]:
    """Получает историю ключевой ставки из HTML, с резервом XML_key_rate.asp."""
    try:
        rows, _ = table_rows(f"{CBR}/hd_base/KeyRate/", start, end)
        if rows:
            for row in rows:
                values = list(row.values())
                if len(values) >= 2:
                    row.setdefault("EffectiveDate", values[0])
                    row.setdefault("KeyRate", values[1])
            return rows
        raise RuntimeError("На странице ключевой ставки не найдена таблица")
    except Exception as html_error:
        LOG.warning("KeyRate HTML недоступна (%s), пробуем XML", html_error)
        xml = request(f"{CBR}/scripts/XML_key_rate.asp", params={
            "date_req1": start.strftime("%d/%m/%Y"), "date_req2": end.strftime("%d/%m/%Y"),
        }).content.decode("windows-1251", errors="replace")
        return parse_xml_records(xml)


def collect_calendar(years: Iterable[int]) -> dict[str, list[str]]:
    """Получает календарь нерабочих дней isdayoff.ru для каждого указанного года."""
    result = {}
    for year in years:
        body = request(CALENDAR_API, params={"year": year, "country": "ru", "pre": "0"}).text.strip()
        if not re.fullmatch(r"[0123]+", body):
            raise ValueError(f"Неожиданный формат календаря isdayoff.ru за {year}: {body[:40]}")
        first = date(year, 1, 1)
        result[str(year)] = [(first + timedelta(days=i)).isoformat() for i, flag in enumerate(body) if flag == "1"]
    return result


def date_key(row: dict[str, Any], candidates: tuple[str, ...]) -> str:
    """Возвращает строковый ключ даты из одного из возможных исходных полей записи."""
    for key in candidates:
        if row.get(key):
            value = str(row[key]).strip()
            m = re.match(r"^(\d{2})\.(\d{2})\.(\d{4})", value)
            if m:
                return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
            if re.match(r"^\d{4}-\d{2}-\d{2}", value):
                return value[:10]
    return ""


def merge_rows(old: list[dict[str, Any]], new: list[dict[str, Any]], date_fields: tuple[str, ...]) -> list[dict[str, Any]]:
    """Сливает историю по дате: новые значения заменяют запись той же даты целиком."""
    merged = {}
    for row in old + new:
        key = date_key(row, date_fields)
        if not key:
            key = "raw:" + hashlib.sha256(json.dumps(row, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        merged[key] = row
    return [merged[k] for k in sorted(merged)]


def merge_branch(old_branch: dict[str, Any], new_data: dict[str, Any], source: str) -> dict[str, Any]:
    """Сливает обновлённые данные одного источника с прежней веткой JSON."""
    data = dict(old_branch.get("data") or {})
    if source == "moex":
        old_stocks = data.get("stocks", {})
        new_stocks = new_data.get("stocks", {})
        stocks = {ticker: merge_rows(old_stocks.get(ticker, []), new_stocks.get(ticker, []), ("TRADEDATE",))
                  for ticker in set(old_stocks) | set(new_stocks)}
        data["stocks"] = stocks
        data["rusfarcn1w"] = merge_rows(data.get("rusfarcn1w", []), new_data.get("rusfarcn1w", []), ("TRADEDATE",))
    elif source == "cbr":
        if "currencies" in new_data:
            currencies = dict(data.get("currencies", {}))
            for code, rows in (new_data.get("currencies") or {}).items():
                currencies[code] = merge_rows(currencies.get(code, []), rows, ("Date",))
            data["currencies"] = currencies
        for key, fields in (("gold", ("Date",)), ("ruonia", ("ruoniaDate", "Date", "Дата")),
                            ("key_rate", ("EffectiveDate", "Date", "Дата"))):
            if key in new_data:
                data[key] = merge_rows(data.get(key, []), new_data[key], fields)
    elif source == "calendar":
        years = dict(data.get("years", {}))
        years.update(new_data.get("years", {}))
        data["years"] = years
    branch = {"status": "ok", "last_success": datetime.now(MOSCOW).isoformat(timespec="seconds"), "error": None, "data": data}
    if source == "cbr":
        components = new_data.get("_component_status", {})
        branch["components"] = components
        if any(item.get("status") == "error" for item in components.values()):
            branch["status"] = "warning"
            branch["error"] = "Один или несколько подисточников ЦБ недоступны; прежняя история сохранена"
    return branch


def canonical_hash(value: Any) -> str:
    """Вычисляет SHA-256 канонического JSON для проверки фактических изменений."""
    payload = json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), default=str)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def load_database() -> dict[str, Any]:
    """Читает существующую базу; при отсутствии/повреждении возвращает валидный шаблон."""
    if not DB_PATH.exists():
        return {"schema_version": 1, "meta": {}, "sources": {}}
    try:
        with DB_PATH.open("r", encoding="utf-8") as file:
            obj = json.load(file)
        if not isinstance(obj, dict) or not isinstance(obj.get("sources"), dict):
            raise ValueError("Некорректная структура JSON")
        return obj
    except Exception as exc:
        raise RuntimeError(f"Существующая база повреждена, отказ от перезаписи: {exc}") from exc


def _collect_all_dates(obj: Any) -> list[str]:
    """Рекурсивно собирает все ISO-даты YYYY-MM-DD из ветки источника."""
    found: list[str] = []
    if isinstance(obj, dict):
        for k, v in obj.items():
            if k in ("TRADEDATE", "Date", "EffectiveDate", "ruoniaDate") and isinstance(v, str):
                iso = date_key({k: v}, (k,))
                if iso:
                    found.append(iso)
            else:
                found.extend(_collect_all_dates(v))
    elif isinstance(obj, list):
        for item in obj:
            found.extend(_collect_all_dates(item))
    return found


def source_is_empty(branch: dict[str, Any] | None) -> bool:
    """Проверяет, пуста ли база или в ней отсутствует полный архив."""
    data = (branch or {}).get("data")
    if not data:
        return True
    if isinstance(data, dict) and "years" in data:
        return str(CALENDAR_START_YEAR) not in (data.get("years") or {})
    dates = _collect_all_dates(data)
    if not dates:
        return True
    # Если самая ранняя дата в БД новее 2008 года — запускаем полную загрузку с 1992 года
    return min(dates) > "2008-01-01"



def collect_source(name: str, start: date, end: date, years: list[int]) -> dict[str, Any]:
    """Вызывает сборщик источника и возвращает его необработанные данные."""
    if name == "moex":
        return collect_moex(start, end)
    if name == "cbr":
        data: dict[str, Any] = {}
        component_status: dict[str, Any] = {}
        collectors = {
            "currencies": lambda: collect_currencies(start, end),
            "gold": lambda: collect_gold(start, end),
            "ruonia": lambda: collect_ruonia(start, end),
            "key_rate": lambda: collect_key_rate(start, end),
        }
        for component, collector in collectors.items():
            try:
                data[component] = collector()
                component_status[component] = {"status": "ok", "error": None}
            except Exception as exc:
                LOG.exception("Сбой подисточника ЦБ %s", component)
                component_status[component] = {"status": "error", "error": str(exc)}
        if not data:
            raise RuntimeError("Все подисточники ЦБ РФ завершились ошибкой")
        data["_component_status"] = component_status
        return data
    if name == "calendar":
        return {"years": collect_calendar(years)}
    raise KeyError(name)


def main() -> int:
    """Оркестрирует первичную/инкрементальную загрузку, безопасное слияние и запись."""
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    old = load_database()
    today = iso_today()
    end = today + timedelta(days=7)
    years = list(range(CALENDAR_START_YEAR, end.year + 1))
    sources = dict(old.get("sources") or {})
    any_content_change = False
    status_change = False

    for name in ("moex", "cbr", "calendar"):
        old_branch = sources.get(name) or {}
        full = source_is_empty(old_branch)
        start = START_DATE if full else max(START_DATE, today - timedelta(days=60))
        source_years = years if full else sorted({today.year, end.year})
        LOG.info("Источник %s: %s загрузка, %s — %s", name, "полная" if full else "инкрементальная", start, end)
        try:
            fresh = collect_source(name, start, end, source_years)
            merged_branch = merge_branch(old_branch, fresh, name)
            old_data = old_branch.get("data") or {}
            new_data = merged_branch.get("data") or {}
            data_changed = canonical_hash(old_data) != canonical_hash(new_data)
            status_changed = (old_branch.get("status") != merged_branch.get("status") or
                              old_branch.get("error") != merged_branch.get("error") or
                              old_branch.get("components") != merged_branch.get("components"))
            if data_changed:
                any_content_change = True
                sources[name] = merged_branch
            elif status_changed:
                sources[name] = {**old_branch, "status": merged_branch.get("status"),
                                 "error": merged_branch.get("error"),
                                 "components": merged_branch.get("components", old_branch.get("components"))}
                status_change = True
        except Exception as exc:
            LOG.exception("Сбой источника %s", name)
            failed = {**old_branch, "status": "error", "error": str(exc)}
            if failed != old_branch:
                sources[name] = failed
                status_change = True

    if any_content_change:
        updated_at = datetime.now(MOSCOW).isoformat(timespec="seconds")
        result = {"schema_version": 1, "updated_at": updated_at,
                  "meta": {"updated_at": updated_at, "timezone": "Europe/Moscow"}, "sources": sources}
        tmp = DB_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(DB_PATH)
        LOG.info("База обновлена: %s", DB_PATH)
    elif status_change:
        result = {**old, "sources": sources}
        tmp = DB_PATH.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(DB_PATH)
        LOG.info("Обновлены только статусы источников; рыночные данные не изменились")
    else:
        LOG.info("Изменений нет: JSON не перезаписан, Git-коммит не требуется")
    return 0


if __name__ == "__main__":
    sys.exit(main())
