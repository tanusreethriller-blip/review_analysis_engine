#!/usr/bin/env python3
"""Local Fieldnotes server and deterministic discovery endpoint."""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any


ROOT = Path(__file__).resolve().parent
HOST = "127.0.0.1"
PORT = int(os.environ.get("PORT", "8000"))
DEFAULT_CSV_NAME = "urban_company_reviews.csv"
DEFAULT_CSV_SESSION_KEY = "_fieldnotes_default_csv_loaded"
MAX_REQUEST_BYTES = 30 * 1024 * 1024
MAX_RECORDS = 50_000
SAMPLE_LIMIT = 60
EMAIL_PATTERN = re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE)
INDIAN_MOBILE_PATTERN = re.compile(r"(?<!\d)(?:\+?91[\s.-]?)?[6-9]\d{9}(?!\d)")
LONG_SPACE_PATTERN = re.compile(r"\s+")

LOCAL_DISCOVERY_THEMES = (
    {
        "keywords": ("booking", "booked", "cancel", "appointment", "slot", "schedule", "reschedule", "no show", "never arrived"),
        "pain_point": "Booking and appointment reliability",
        "problem": "Customers describe booking failures, cancellations, scheduling friction, or missed appointments.",
        "underlying_need": "A dependable booking process with clear availability and status updates.",
        "opportunity": "Improve booking confirmations, scheduling controls, and proactive appointment communication.",
        "experiment": "Pilot proactive status notifications and clearer rescheduling options.",
        "success_metric": "Booking completion and missed-appointment rates.",
    },
    {
        "keywords": ("refund", "payment", "charged", "charge", "wallet", "money back", "transaction"),
        "pain_point": "Payments and refunds",
        "problem": "Customers describe payment errors, unexpected charges, or delayed refunds.",
        "underlying_need": "Clear, trustworthy payment and refund outcomes.",
        "opportunity": "Improve payment status visibility and refund progress communication.",
        "experiment": "Test a refund timeline view and proactive payment-status alerts.",
        "success_metric": "Refund-resolution time and payment-related complaints.",
    },
    {
        "keywords": ("quality", "damage", "damaged", "repair", "clean", "technician", "professional", "work"),
        "pain_point": "Service quality",
        "problem": "Customers describe inconsistent service quality or incomplete work.",
        "underlying_need": "Consistent, dependable service outcomes.",
        "opportunity": "Strengthen quality checks, service standards, and issue resolution.",
        "experiment": "Pilot a post-service quality check and structured escalation flow.",
        "success_metric": "Repeat service issues and low-rated service outcomes.",
    },
    {
        "keywords": ("support", "customer care", "customer service", "complaint", "helpline", "response", "respond", "bot"),
        "pain_point": "Customer support response",
        "problem": "Customers describe slow, unclear, or unsuccessful support interactions.",
        "underlying_need": "Timely support with clear ownership and resolution.",
        "opportunity": "Improve support routing, response expectations, and case updates.",
        "experiment": "Test status updates and a simpler escalation path.",
        "success_metric": "Support response time and unresolved-contact rate.",
    },
    {
        "keywords": ("price", "cost", "expensive", "fee", "fees", "affordable", "overpriced", "value"),
        "pain_point": "Price and value clarity",
        "problem": "Customers describe unclear or unsatisfactory pricing and value.",
        "underlying_need": "Transparent pricing that matches the delivered value.",
        "opportunity": "Clarify estimates, pricing changes, and included service scope.",
        "experiment": "Test an itemized estimate and final-price confirmation.",
        "success_metric": "Price-related complaints and estimate-to-final-price variance.",
    },
    {
        "keywords": ("app", "login", "otp", "crash", "update", "error", "bug", "interface", "loading"),
        "pain_point": "App experience",
        "problem": "Customers describe app errors, login problems, or confusing navigation.",
        "underlying_need": "A reliable, understandable digital experience.",
        "opportunity": "Improve error recovery, login flows, and navigation clarity.",
        "experiment": "Pilot clearer error messages and a simplified booking flow.",
        "success_metric": "App error reports and booking-flow completion.",
    },
)


class DiscoveryError(Exception):
    """An expected, user-displayable workflow error."""


def _clean_string(value: Any, limit: int = 500) -> str:
    if value is None:
        return ""
    if not isinstance(value, (str, int, float)):
        return ""
    return str(value).strip()[:limit]


def _mask_contact_details(text: str) -> tuple[str, int]:
    masked, emails = EMAIL_PATTERN.subn("[email masked]", text)
    masked, phones = INDIAN_MOBILE_PATTERN.subn("[phone masked]", masked)
    return masked, emails + phones


def _rating(value: Any) -> int | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if not number.is_integer() or not 1 <= number <= 5:
        return None
    return int(number)


def clean_records(records: Any) -> dict[str, Any]:
    if not isinstance(records, list):
        raise DiscoveryError("The request must include a reviews array.")
    if not records or len(records) > MAX_RECORDS:
        raise DiscoveryError(f"Provide between 1 and {MAX_RECORDS:,} review records.")

    cleaned: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    seen_long_reviews: set[tuple[str, int | None, str, str, str]] = set()
    dropped_empty = 0
    duplicate_count = 0
    truncated_count = 0

    for index, record in enumerate(records):
        if not isinstance(record, dict):
            raise DiscoveryError(f"Record {index + 1} must be an object.")
        record_id = _clean_string(record.get("id"), 100) or str(index + 1)
        if record_id in seen_ids:
            raise DiscoveryError(f"Record IDs must be unique; duplicate ID: {record_id}.")
        seen_ids.add(record_id)

        text = LONG_SPACE_PATTERN.sub(" ", _clean_string(record.get("text"), 10_000)).strip()
        answers = record.get("surveyAnswers", {})
        if not isinstance(answers, dict):
            answers = {}
        survey_answers = {
            _clean_string(key, 120): LONG_SPACE_PATTERN.sub(" ", _clean_string(value, 500))
            for key, value in answers.items()
            if _clean_string(key, 120) and _clean_string(value, 500)
        }
        if not text and not survey_answers:
            dropped_empty += 1
            continue

        source = _clean_string(record.get("source"), 120) or "Unspecified source"
        rating = _rating(record.get("rating"))
        date = _clean_string(record.get("date"), 80)
        service = _clean_string(record.get("service"), 160)
        normalized_text = text.casefold()
        if len(normalized_text) >= 80 and not survey_answers:
            duplicate_key = (source.casefold(), rating, date, service.casefold(), normalized_text)
            if duplicate_key in seen_long_reviews:
                duplicate_count += 1
                continue
            seen_long_reviews.add(duplicate_key)

        if len(text) > 2_000:
            text = text[:2_000]
            truncated_count += 1

        cleaned.append({
            "id": record_id,
            "text": text,
            "rating": rating,
            "source": source,
            "date": date,
            "service": service,
            "city": _clean_string(record.get("city"), 120),
            "household": _clean_string(record.get("household"), 120),
            "acquisition": _clean_string(record.get("acquisition"), 160),
            "surveyAnswers": survey_answers,
        })

    if not cleaned:
        raise DiscoveryError("No non-empty review text or survey answers remain after cleaning.")
    return {
        "records": cleaned,
        "inputCount": len(records),
        "cleanCount": len(cleaned),
        "droppedEmptyCount": dropped_empty,
        "duplicateCount": duplicate_count,
        "truncatedCount": truncated_count,
    }


def _spread_sample(records: list[dict[str, Any]], count: int) -> list[dict[str, Any]]:
    ordered = sorted(records, key=lambda item: (item["source"].casefold(), item["date"], item["id"]))
    if count >= len(ordered):
        return ordered
    if count <= 0:
        return []
    if count == 1:
        return [ordered[len(ordered) // 2]]
    indexes = {round(i * (len(ordered) - 1) / (count - 1)) for i in range(count)}
    return [ordered[index] for index in sorted(indexes)]


def select_sample(records: list[dict[str, Any]], limit: int = SAMPLE_LIMIT) -> list[dict[str, Any]]:
    buckets = {
        "low": [record for record in records if record["rating"] is not None and record["rating"] <= 2],
        "high": [record for record in records if record["rating"] is not None and record["rating"] >= 4],
        "other": [record for record in records if record["rating"] is None or record["rating"] == 3],
    }
    desired = {"low": round(limit * 0.5), "high": round(limit * 0.33), "other": limit - round(limit * 0.5) - round(limit * 0.33)}
    quotas = {name: min(desired[name], len(bucket)) for name, bucket in buckets.items()}
    remaining = min(limit, len(records)) - sum(quotas.values())
    while remaining:
        progressed = False
        for name, bucket in buckets.items():
            if quotas[name] < len(bucket):
                quotas[name] += 1
                remaining -= 1
                progressed = True
                if remaining == 0:
                    break
        if not progressed:
            break
    return [
        record
        for name, bucket in buckets.items()
        for record in _spread_sample(bucket, quotas[name])
    ]


def _rating_counts(records: list[dict[str, Any]]) -> dict[str, int]:
    return {
        "1-2": sum(1 for record in records if record["rating"] is not None and record["rating"] <= 2),
        "3": sum(1 for record in records if record["rating"] == 3),
        "4-5": sum(1 for record in records if record["rating"] is not None and record["rating"] >= 4),
        "unrated": sum(1 for record in records if record["rating"] is None),
    }


def _source_counts(records: list[dict[str, Any]]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for record in records:
        counts[record["source"]] = counts.get(record["source"], 0) + 1
    return dict(sorted(counts.items()))


def _local_model_report(sample: list[dict[str, Any]]) -> dict[str, Any]:
    opportunities: list[dict[str, Any]] = []
    for theme in LOCAL_DISCOVERY_THEMES:
        mention_ids = []
        for record in sample:
            searchable = " ".join([
                record["text"],
                *record["surveyAnswers"].values(),
            ]).casefold()
            if any(keyword in searchable for keyword in theme["keywords"]):
                mention_ids.append(record["id"])
        if not mention_ids:
            continue
        opportunities.append({
            **theme,
            "confidence": "medium",
            "mention_ids": mention_ids,
            "evidence_ids": mention_ids[:3],
        })

    if not opportunities:
        mention_ids = [record["id"] for record in sample]
        opportunities.append({
            "pain_point": "General customer feedback",
            "problem": "The supplied feedback does not match the local keyword themes.",
            "underlying_need": "A clearer understanding of the recurring customer problem.",
            "opportunity": "Review the source records and add more specific feedback categories.",
            "experiment": "Collect targeted follow-up feedback for the most frequent customer scenarios.",
            "success_metric": "The proportion of feedback assigned to a specific theme.",
            "confidence": "low",
            "mention_ids": mention_ids,
            "evidence_ids": mention_ids[:3],
        })

    return {
        "summary": (
            "Local keyword analysis identified recurring themes in the selected feedback. "
            "These are descriptive signals, not confirmed customer-impact estimates."
        ),
        "opportunities": opportunities,
    }


def validate_and_build_report(
    model_report: dict[str, Any],
    records: list[dict[str, Any]],
    sample: list[dict[str, Any]],
    clean_stats: dict[str, Any],
    masked_contact_count: int,
) -> dict[str, Any]:
    summary = _clean_string(model_report.get("summary"), 1_500)
    opportunities = model_report.get("opportunities")
    if not summary or not isinstance(opportunities, list) or not opportunities or len(opportunities) > 6:
        raise DiscoveryError("The local report is missing a summary or contains an invalid number of opportunity areas.")

    sample_by_id = {record["id"]: record for record in sample}
    safe_opportunities: list[dict[str, Any]] = []
    checked_references = 0
    for index, item in enumerate(opportunities):
        if not isinstance(item, dict):
            raise DiscoveryError(f"Opportunity {index + 1} is not a valid structured item.")
        mention_ids = item.get("mention_ids")
        evidence_ids = item.get("evidence_ids")
        if not isinstance(mention_ids, list) or not isinstance(evidence_ids, list):
            raise DiscoveryError(f"Opportunity {index + 1} must include mention_ids and evidence_ids.")
        mention_ids = list(dict.fromkeys(_clean_string(value, 100) for value in mention_ids if _clean_string(value, 100)))
        evidence_ids = list(dict.fromkeys(_clean_string(value, 100) for value in evidence_ids if _clean_string(value, 100)))
        if not mention_ids or not evidence_ids or len(evidence_ids) > 3:
            raise DiscoveryError(f"Opportunity {index + 1} must cite at least one mention and up to 3 evidence records.")
        if any(record_id not in sample_by_id for record_id in mention_ids + evidence_ids):
            raise DiscoveryError(f"Opportunity {index + 1} references a record outside the analyzed sample.")
        if any(record_id not in mention_ids for record_id in evidence_ids):
            raise DiscoveryError(f"Opportunity {index + 1} has evidence IDs that are not in its mention_ids.")

        evidence = []
        for record_id in evidence_ids:
            source_record = sample_by_id[record_id]
            evidence_text = source_record["text"] or " | ".join(
                f"{key}: {value}" for key, value in source_record["surveyAnswers"].items()
            )
            safe_text, _ = _mask_contact_details(evidence_text[:2_000])
            evidence.append({
                "recordId": record_id,
                "source": source_record["source"],
                "rating": source_record["rating"],
                "service": source_record["service"],
                "date": source_record["date"],
                "quote": safe_text[:360],
                "surveyAnswers": {
                    key: _mask_contact_details(value)[0]
                    for key, value in source_record["surveyAnswers"].items()
                },
            })
            checked_references += 1

        mentioned = [sample_by_id[record_id] for record_id in mention_ids]
        low_group = [record for record in sample if record["rating"] is not None and record["rating"] <= 2]
        high_group = [record for record in sample if record["rating"] is not None and record["rating"] >= 4]
        low_share = sum(1 for record in mentioned if record["rating"] is not None and record["rating"] <= 2) / len(low_group) if low_group else 0
        high_share = sum(1 for record in mentioned if record["rating"] is not None and record["rating"] >= 4) / len(high_group) if high_group else 0
        sample_share = len(mentioned) / len(sample)
        gap_pp = round((low_share - high_share) * 100) if low_group and high_group else None
        score = round(60 * sample_share * 100 + 40 * max(0, low_share - high_share) * 100)
        safe_opportunities.append({
            "painPoint": _clean_string(item.get("pain_point"), 200) or "Unspecified problem",
            "problem": _clean_string(item.get("problem"), 900),
            "underlyingNeed": _clean_string(item.get("underlying_need"), 500),
            "opportunity": _clean_string(item.get("opportunity"), 700),
            "experiment": _clean_string(item.get("experiment"), 700),
            "successMetric": _clean_string(item.get("success_metric"), 300),
            "confidence": _clean_string(item.get("confidence"), 30).lower()
            if _clean_string(item.get("confidence"), 30).lower() in {"high", "medium", "low"}
            else "medium",
            "mentionCount": len(mentioned),
            "sampleSize": len(sample),
            "sampleSharePercent": round(sample_share * 100),
            "lowRatedMentions": sum(1 for record in mentioned if record["rating"] is not None and record["rating"] <= 2),
            "lowRatedSampleSize": len(low_group),
            "lowRatedSharePercent": round(low_share * 100),
            "highRatedMentions": sum(1 for record in mentioned if record["rating"] is not None and record["rating"] >= 4),
            "highRatedSampleSize": len(high_group),
            "highRatedSharePercent": round(high_share * 100),
            "lowVsHighGapPercentagePoints": gap_pp,
            "priorityScore": score,
            "evidence": evidence,
        })

    safe_opportunities.sort(
        key=lambda item: (item["priorityScore"], item["mentionCount"], item["lowVsHighGapPercentagePoints"] or 0),
        reverse=True,
    )
    for rank, opportunity in enumerate(safe_opportunities, start=1):
        opportunity["priorityRank"] = rank

    return {
        "reportVersion": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summary,
        "data": {
            "inputRecords": clean_stats["inputCount"],
            "cleanRecords": clean_stats["cleanCount"],
            "sampledRecords": len(sample),
            "droppedEmptyRecords": clean_stats["droppedEmptyCount"],
            "exactLongTextDuplicatesRemoved": clean_stats["duplicateCount"],
            "recordsWithTextTruncated": clean_stats["truncatedCount"],
            "contactDetailsMasked": masked_contact_count,
            "sources": _source_counts(records),
            "ratingCounts": _rating_counts(records),
            "sampleRatingCounts": _rating_counts(sample),
            "samplingMethod": "Stratified across low (1–2), high (4–5), neutral (3), and unrated feedback; evenly spread within each group.",
        },
        "prioritizationMethod": "Priority score = 60% of the locally tagged sample share + 40% of the positive low-vs-high rating-share gap (floored at zero). This is a triage heuristic, not a business-impact estimate.",
        "opportunities": safe_opportunities,
        "validation": {
            "allChecksPassed": True,
            "reportSchemaValid": True,
            "allMentionIdsInAnalyzedSample": True,
            "allEvidenceIdsInAnalyzedSample": True,
            "evidenceReferencesChecked": checked_references,
            "quotesGeneratedFromMaskedSourceRecords": True,
            "quantificationUsesAnalyzedSampleDenominators": True,
            "note": "The application validates structure and citation integrity. Human review is still required to validate interpretation and proposed experiments.",
        },
    }


def run_discovery(request_body: Any) -> dict[str, Any]:
    if not isinstance(request_body, dict):
        raise DiscoveryError("The request body must be a JSON object.")
    cleaned = clean_records(request_body.get("reviews"))
    records = cleaned["records"]
    sample = select_sample(records)
    masked_contact_count = sum(
        _mask_contact_details(record["text"])[1]
        + sum(_mask_contact_details(value)[1] for value in record["surveyAnswers"].values())
        for record in sample
    )
    return validate_and_build_report(
        _local_model_report(sample),
        records,
        sample,
        cleaned,
        masked_contact_count,
    )


def collect_google_play_csv() -> bytes:
    python_path = ROOT / "venv" / "bin" / "python"
    scraper_path = ROOT / "scraper.py"
    csv_path = ROOT / "urban_company_reviews.csv"
    if not python_path.is_file() or not scraper_path.is_file():
        raise DiscoveryError("The local scraper or its virtual-environment Python was not found.")
    try:
        subprocess.run(
            [str(python_path), str(scraper_path)],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
            timeout=240,
        )
    except subprocess.TimeoutExpired as error:
        raise DiscoveryError("Google Play review collection timed out. Try again later.") from error
    except subprocess.CalledProcessError as error:
        message = _clean_string(error.stderr, 300) or "Check the scraper dependencies and network connection."
        raise DiscoveryError(f"Google Play review collection failed: {message}") from error
    try:
        csv_bytes = csv_path.read_bytes()
    except OSError as error:
        raise DiscoveryError("The scraper completed but its CSV export could not be read.") from error
    if not csv_bytes or len(csv_bytes) > 25 * 1024 * 1024:
        raise DiscoveryError("The fetched CSV is empty or exceeds the 25 MB upload limit.")
    return csv_bytes


class LocalHandler(BaseHTTPRequestHandler):
    server_version = "FieldnotesLocal/1.0"

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/api/health":
            self._send_json(200, {
                "status": "ok",
                "provider": "Local keyword analysis",
                "analysisMode": "deterministic",
            })
            return
        if self.path.startswith("/api/"):
            self._send_json(404, {"error": "API route not found."})
            return
        relative = self.path.split("?", 1)[0].lstrip("/") or "index.html"
        requested = (ROOT / relative).resolve()
        if requested not in {ROOT / "index.html", ROOT / "app.js", ROOT / "styles.css"} or not requested.is_file():
            self.send_error(404)
            return
        content_type = "text/plain; charset=utf-8"
        if requested.suffix == ".html":
            content_type = "text/html; charset=utf-8"
        elif requested.suffix == ".css":
            content_type = "text/css; charset=utf-8"
        elif requested.suffix == ".js":
            content_type = "text/javascript; charset=utf-8"
        elif requested.suffix == ".json":
            content_type = "application/json; charset=utf-8"
        body = requested.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        allowed_hosts = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}
        allowed_origins = {f"http://{host}" for host in allowed_hosts}
        if self.headers.get("Host", "") not in allowed_hosts:
            self._send_json(403, {"error": "Requests must use the local Fieldnotes address."})
            return
        origin = self.headers.get("Origin")
        if origin and origin not in allowed_origins:
            self._send_json(403, {"error": "Cross-origin requests are not allowed."})
            return
        if self.path == "/api/collect/google-play":
            try:
                csv_bytes = collect_google_play_csv()
            except DiscoveryError as error:
                self._send_json(502, {"error": str(error)})
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/csv; charset=utf-8")
            self.send_header("Content-Length", str(len(csv_bytes)))
            self.send_header("Content-Disposition", 'attachment; filename="urban_company_reviews.csv"')
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(csv_bytes)
            return
        if self.path != "/api/analyze":
            self._send_json(404, {"error": "API route not found."})
            return
        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Invalid Content-Length header."})
            return
        if content_length <= 0 or content_length > MAX_REQUEST_BYTES:
            self._send_json(413, {"error": "Request must be between 1 byte and 30 MB."})
            return
        try:
            body = json.loads(self.rfile.read(content_length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Request body must be valid UTF-8 JSON."})
            return
        try:
            report = run_discovery(body)
        except DiscoveryError as error:
            message = str(error)
            status = 503 if "not configured" in message else 400
            self._send_json(status, {"error": message})
            return
        except (OSError, ValueError) as error:
            print(f"Discovery processing failed: {error}", file=sys.stderr)
            self._send_json(500, {"error": "Discovery processing failed. Check the local server output and try again."})
            return
        self._send_json(200, report)

    def log_message(self, format_string: str, *args: Any) -> None:
        print(f"{self.address_string()} - {format_string % args}")


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), LocalHandler)
    print(f"Fieldnotes is available at http://{HOST}:{PORT}/")
    print("Local keyword discovery is enabled; no API key is required.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Fieldnotes.")
    finally:
        server.server_close()


def _is_streamlit_runtime() -> bool:
    return sys.modules.get("streamlit.runtime.scriptrunner") is not None


def _streamlit_app() -> None:
    import streamlit as st
    from streamlit.components.v1 import html

    st.set_page_config(page_title="Review Analysis engine", page_icon="✳", layout="wide")
    st.markdown(
        """
        <style>
        [data-testid="stHeader"], [data-testid="stToolbar"] { display: none !important; }
        [data-testid="stMainBlockContainer"],
        [data-testid="stAppViewBlockContainer"] {
          max-width: none !important;
          padding: 0 !important;
        }
        [data-testid="stAppViewContainer"] { background: #f6f7f3 !important; }
        iframe[title*="streamlit_components"] {
          width: 100vw !important;
          max-width: none !important;
          position: relative !important;
          left: 50% !important;
          transform: translateX(-50%) !important;
        }
        [data-testid="stFileUploader"] {
          position: fixed !important;
          top: 118px !important;
          left: calc(100vw - 115px) !important;
          right: auto !important;
          width: 160px !important;
          height: 35px !important;
          z-index: 2147483647 !important;
        }
        [data-testid="stFileUploader"]:has([data-testid="stFileChips"]) {
          top: 231px !important;
          left: calc(100vw - 36px) !important;
          width: 35px !important;
        }
        [data-testid="stFileUploaderDropzone"] {
          min-height: 35px !important;
          height: 35px !important;
          padding: 0 !important;
          border: 0 !important;
          background: #273932 !important;
          border-radius: 7px !important;
        }
        [data-testid="stFileUploader"]:has([data-testid="stFileChips"])
        [data-testid="stFileUploaderDropzone"] {
          width: 35px !important;
        }
        [data-testid="stFileUploaderDropzoneInstructions"] {
          display: none !important;
        }
        [data-testid="stFileChips"] {
          display: flex !important;
          align-items: center !important;
          width: 35px !important;
          height: 35px !important;
        }
        [data-testid="stFileChip"] {
          display: none !important;
        }
        [data-testid="stFileUploaderDropzone"] button {
          width: 160px !important;
          height: 35px !important;
          border: 0 !important;
          background: #273932 !important;
          color: #fff !important;
          font-size: 10px !important;
          font-weight: 600 !important;
        }
        button[aria-label="Add files"] {
          position: relative !important;
          top: -8px !important;
          width: 35px !important;
          height: 35px !important;
          min-height: 35px !important;
          margin: 0 !important;
          padding: 0 !important;
          border: 0 !important;
          background: #273932 !important;
          color: #fff !important;
          font-size: 10px !important;
          font-weight: 600 !important;
        }
        button[aria-label="Add files"] > * {
          display: none !important;
        }
        button[aria-label="Add files"]::after {
          content: "+" !important;
          font-size: 18px !important;
        }
        </style>
        """,
        unsafe_allow_html=True,
    )

    uploaded_files = st.file_uploader(
        "Upload CSV files",
        type=["csv"],
        accept_multiple_files=True,
        label_visibility="collapsed",
    )
    session_state = getattr(st, "session_state", {})
    if uploaded_files:
        session_state[DEFAULT_CSV_SESSION_KEY] = True
        source_files = uploaded_files
    elif not session_state.get(DEFAULT_CSV_SESSION_KEY):
        default_csv = (ROOT / DEFAULT_CSV_NAME).read_bytes()
        session_state[DEFAULT_CSV_SESSION_KEY] = True
        source_files = [{
            "name": DEFAULT_CSV_NAME,
            "content": default_csv.decode("utf-8-sig"),
        }]
    else:
        source_files = []

    initial_csvs = []
    for source_file in source_files:
        try:
            if isinstance(source_file, dict):
                initial_csvs.append(source_file)
            else:
                initial_csvs.append({
                    "name": source_file.name,
                    "content": source_file.getvalue().decode("utf-8-sig"),
                })
        except UnicodeDecodeError:
            st.error(f"{source_file.name} is not valid UTF-8 CSV.")

    html_document = (ROOT / "index.html").read_text(encoding="utf-8")
    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    javascript = (ROOT / "app.js").read_text(encoding="utf-8")
    html_document = html_document.replace(
        '<link rel="stylesheet" href="styles.css">',
        f"<style>{css}</style>",
    )
    html_document = html_document.replace(
        '<script src="app.js" defer></script>',
        "",
    )
    html_document = html_document.replace(
        "</body>",
        (
            "<script>"
            f"window.FIELDNOTES_STREAMLIT_COMPONENT = true;"
            f"window.FIELDNOTES_INITIAL_CSVS = {json.dumps(initial_csvs).replace('<', r'\\u003c')};"
            f"{javascript}"
            "</script></body>"
        ),
    )
    html_document = html_document.replace(
        "<style>",
        (
            "<style>"
            ".page-heading #upload-button, #replace-file, #add-source, "
            "#empty-upload, #fetch-play-reviews { display: none !important; }"
        ),
        1,
    )
    html(html_document, height=2200, scrolling=True)


if __name__ == "__main__":
    if _is_streamlit_runtime():
        _streamlit_app()
    else:
        main()
