"""
Smart Excel-to-JSON Parser for Jeju Bus Timetables (bus.jeju.go.kr).
Parses downloaded .xlsx/.xls files from /data/schedule/downScheduleExcel
into structured, mobile-friendly JSON with automatic direction/day sections,
metadata extraction, and normalized HH:MM departure times.
"""

from __future__ import annotations

import datetime
import io
import re
from typing import Any

import openpyxl

TIME_RE = re.compile(r"^\s*(\d{1,2})\s*[:;.]\s*(\d{2})(?::\d{2})?\s*$")


def _cell_to_str(val: Any) -> str:
    if val is None:
        return ""
    if isinstance(val, datetime.time):
        return f"{val.hour:02d}:{val.minute:02d}"
    if isinstance(val, datetime.datetime):
        return f"{val.hour:02d}:{val.minute:02d}"
    if isinstance(val, float):
        if val.is_integer():
            return str(int(val))
        # Excel fractional day time
        if 0 < val < 1:
            total_min = round(val * 24 * 60)
            h, m = divmod(total_min, 60)
            return f"{h:02d}:{m:02d}"
        return str(val)
    s = str(val).strip()
    m = TIME_RE.match(s)
    if m:
        h, mn = int(m.group(1)), int(m.group(2))
        if 0 <= h <= 29 and 0 <= mn <= 59:
            return f"{h:02d}:{mn:02d}"
    return re.sub(r"[ \t]+", " ", s)


def _is_time_str(s: str) -> bool:
    return bool(TIME_RE.match(s))


def _row_time_count(row: list[str]) -> int:
    return sum(1 for c in row if _is_time_str(c))


def _is_header_like(row: list[str]) -> bool:
    non_empty = [c for c in row if c]
    if len(non_empty) < 2:
        return False
    if _row_time_count(row) >= 2:
        return False
    joined = " ".join(non_empty)
    keywords = ("구분", "회차", "순번", "노선", "출발", "도착", "비고", "경유", "기점", "종점", "시간", "평일", "주말", "휴일", "방면", "차량")
    if any(k in joined for k in keywords):
        return True
    # Short stop-name headers (3+ columns, no long sentences)
    if len(non_empty) >= 3 and all(len(c) <= 22 for c in non_empty):
        return True
    return False


def parse_excel_bytes(raw_bytes: bytes) -> dict[str, Any]:
    wb = openpyxl.load_workbook(io.BytesIO(raw_bytes), data_only=True)
    sheets_out: list[dict[str, Any]] = []

    for sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
        max_r = min(ws.max_row or 0, 500)
        max_c = min(ws.max_column or 0, 40)
        if max_r == 0 or max_c == 0:
            continue

        # Build raw grid
        grid: list[list[str]] = [
            [_cell_to_str(ws.cell(r, c).value) for c in range(1, max_c + 1)]
            for r in range(1, max_r + 1)
        ]

        # Propagate short horizontal merges (header/label merges, <= 4 cols) so headers stay aligned
        for rng in ws.merged_cells.ranges:
            if rng.min_row > max_r or rng.min_col > max_c:
                continue
            top_val = grid[rng.min_row - 1][rng.min_col - 1]
            if not top_val:
                continue
            r_span = rng.max_row - rng.min_row + 1
            c_span = rng.max_col - rng.min_col + 1
            # Only fill header-like vertical merges (1 col wide) so multi-row headers stay intact
            if c_span == 1 and r_span <= 3:
                for rr in range(rng.min_row, min(rng.max_row, max_r) + 1):
                    if not grid[rr - 1][rng.min_col - 1]:
                        grid[rr - 1][rng.min_col - 1] = top_val

        # Trim completely empty leading/trailing columns
        used_cols = [
            c for c in range(max_c)
            if any(grid[r][c] for r in range(max_r))
        ]
        if not used_cols:
            continue
        grid = [[grid[r][c] for c in used_cols] for r in range(max_r)]

        # Find first data row containing >= 1 time string
        first_data_idx = -1
        for idx, row in enumerate(grid):
            if _row_time_count(row) >= 1:
                first_data_idx = idx
                break

        # Extract header/meta notes before the table
        meta_lines: list[str] = []
        route_title = ""
        direction_desc = ""
        course_stops = ""
        effective_date = ""
        summary_info = ""

        # Identify header row immediately above first_data_idx
        header_idx = -1
        if first_data_idx > 0:
            for cand in range(first_data_idx - 1, max(-1, first_data_idx - 4), -1):
                if _is_header_like(grid[cand]):
                    header_idx = cand
                    break

        meta_end = header_idx if header_idx >= 0 else (first_data_idx if first_data_idx >= 0 else len(grid))
        for r_idx in range(meta_end):
            non_empty = [c for c in grid[r_idx] if c]
            if not non_empty:
                continue
            for txt in non_empty:
                if "시행일" in txt or "기준" in txt or "개정" in txt:
                    effective_date = txt
                elif ("첫차" in txt or "막차" in txt or "배차" in txt or "064-" in txt) and len(txt) > 8:
                    summary_info = (summary_info + " · " + txt).strip(" ·")
                elif "→" in txt or "↔" in txt or "방면" in txt:
                    if not direction_desc:
                        direction_desc = txt
                    else:
                        meta_lines.append(txt)
                elif txt.count("-") >= 4 and len(txt) > 25:
                    course_stops = txt
                elif re.match(r"^\d[\d\-~,\s]*번", txt) and not route_title:
                    route_title = txt
                else:
                    if txt not in meta_lines:
                        meta_lines.append(txt)

        # Build structured sections (handles sheets with 평일 / 주말 sub-tables cleanly)
        tables: list[dict[str, Any]] = []
        if first_data_idx >= 0:
            cur_title = ""
            cur_headers: list[str] = []
            cur_rows: list[list[str]] = []

            if header_idx >= 0:
                cur_headers = [c.replace("\n", " ").strip() for c in grid[header_idx]]
                # Merge secondary header row above if some columns are empty
                if header_idx > 0 and _is_header_like(grid[header_idx - 1]):
                    prev = [c.replace("\n", " ").strip() for c in grid[header_idx - 1]]
                    if sum(1 for x in prev if x) >= 2:
                        merged_h = []
                        for a, b in zip(prev, cur_headers):
                            if a and b and a != b:
                                merged_h.append(f"{a} {b}")
                            else:
                                merged_h.append(b or a)
                        cur_headers = merged_h
            else:
                cur_headers = [f"열 {i+1}" for i in range(len(grid[0]))]

            foot_notes: list[str] = []
            for r_idx in range(first_data_idx, len(grid)):
                row = grid[r_idx]
                non_empty = [c for c in row if c]
                if not non_empty:
                    continue

                t_cnt = _row_time_count(row)
                joined = " ".join(non_empty)

                # Detect a section break (e.g. 토·일·공휴일 or second direction table)
                if t_cnt == 0:
                    if len(non_empty) == 1 and any(k in joined for k in ("평일", "주말", "토요일", "공휴일", "방학", "휴일", "방면", "→")):
                        if cur_rows:
                            tables.append(_finalize_table(cur_title, cur_headers, cur_rows))
                            cur_rows = []
                        cur_title = joined
                        continue
                    if _is_header_like(row) and cur_rows:
                        tables.append(_finalize_table(cur_title, cur_headers, cur_rows))
                        cur_rows = []
                        cur_headers = [c.replace("\n", " ").strip() for c in row]
                        continue
                    # Footer note
                    if joined.startswith("※") or joined.startswith("*") or "운행" in joined or "문의" in joined or "경유" in joined or len(non_empty) <= 2:
                        foot_notes.append(joined)
                        continue
                cur_rows.append([c.replace("\n", " ").strip() for c in row])

            if cur_rows:
                tables.append(_finalize_table(cur_title, cur_headers, cur_rows))
        else:
            foot_notes = []

        sheets_out.append({
            "sheetName": sheet_name.strip(),
            "routeTitle": route_title or sheet_name.strip(),
            "direction": direction_desc or sheet_name.strip(),
            "courseStops": course_stops,
            "summaryInfo": summary_info,
            "effectiveDate": effective_date,
            "notes": meta_lines + foot_notes,
            "tables": tables,
        })

    return {
        "sheetCount": len(sheets_out),
        "sheets": sheets_out,
    }


def _finalize_table(title: str, headers: list[str], rows: list[list[str]]) -> dict[str, Any]:
    # Drop columns that are completely empty across both headers and rows
    ncols = max(len(headers), max((len(r) for r in rows), default=0))
    padded_h = headers + [""] * (ncols - len(headers))
    padded_r = [r + [""] * (ncols - len(r)) for r in rows]

    keep = [
        c for c in range(ncols)
        if padded_h[c] or any(r[c] for r in padded_r)
    ]
    clean_h = [padded_h[c] or f"항목{i+1}" for i, c in enumerate(keep)]
    clean_r = [[r[c] for c in keep] for r in padded_r]

    # Identify which column indices contain times
    time_cols: list[int] = []
    all_times: list[str] = []
    for ci in range(len(clean_h)):
        col_times = [r[ci] for r in clean_r if _is_time_str(r[ci])]
        if col_times:
            time_cols.append(ci)
            all_times.extend(col_times)

    all_times.sort()
    return {
        "title": title,
        "headers": clean_h,
        "rows": clean_r,
        "timeCols": time_cols,
        "tripCount": len(clean_r),
        "firstTime": all_times[0] if all_times else "",
        "lastTime": all_times[-1] if all_times else "",
    }
