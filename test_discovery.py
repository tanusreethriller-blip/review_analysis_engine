import json
import subprocess
import sys
import unittest
from types import ModuleType
from pathlib import Path
from unittest.mock import patch

import server


class RuntimeDetectionTests(unittest.TestCase):
    def test_streamlit_script_runner_is_detected(self):
        with patch.dict(sys.modules, {"streamlit.runtime.scriptrunner": object()}):
            self.assertTrue(server._is_streamlit_runtime())

    def test_streamlit_component_initializes_after_the_document_body(self):
        captured = {}

        class Uploaded:
            name = "feedback.csv"

            def getvalue(self):
                return b"Review,Rating\nGreat service,5\n"

        streamlit = ModuleType("streamlit")
        streamlit.session_state = {}
        streamlit.set_page_config = lambda **kwargs: None
        streamlit.markdown = lambda markdown, **kwargs: captured.update(
            markdown=markdown
        )
        streamlit.file_uploader = lambda *args, **kwargs: captured.update(
            uploader_kwargs=kwargs
        ) or [Uploaded()]
        streamlit.error = lambda *args, **kwargs: None
        components = ModuleType("streamlit.components.v1")
        components.html = lambda document, **kwargs: captured.update(
            document=document,
            component_kwargs=kwargs,
        )

        modules = {
            "streamlit": streamlit,
            "streamlit.components": ModuleType("streamlit.components"),
            "streamlit.components.v1": components,
        }
        with patch.dict(sys.modules, modules):
            server._streamlit_app()

        document = captured["document"]
        self.assertIn("FIELDNOTES_INITIAL_CSVS", document)
        self.assertIn("feedback.csv", document)
        self.assertIn('[data-testid="stFileUploader"]:has([data-testid="stFileChips"])', captured["markdown"])
        self.assertIn('[data-testid="stFileChip"]', captured["markdown"])
        self.assertIn('button[aria-label="Add files"]', captured["markdown"])
        self.assertNotIn('<script defer>', document)
        self.assertLess(document.index("window.FIELDNOTES_STREAMLIT_COMPONENT"), document.index("</body>"))
        self.assertTrue(captured["uploader_kwargs"]["accept_multiple_files"])
        self.assertTrue(captured["component_kwargs"]["scrolling"])

    def test_streamlit_default_csv_loads_once_per_session(self):
        captured = {}

        class Uploaded:
            name = "new.csv"

            def getvalue(self):
                return b"Review,Rating\nNew review,5\n"

        streamlit = ModuleType("streamlit")
        streamlit.session_state = {}
        streamlit.set_page_config = lambda **kwargs: None
        streamlit.markdown = lambda *args, **kwargs: None
        streamlit.file_uploader = lambda *args, **kwargs: []
        streamlit.error = lambda *args, **kwargs: None
        components = ModuleType("streamlit.components.v1")
        components.html = lambda document, **kwargs: captured.update(document=document)

        modules = {
            "streamlit": streamlit,
            "streamlit.components": ModuleType("streamlit.components"),
            "streamlit.components.v1": components,
        }
        with patch.dict(sys.modules, modules):
            server._streamlit_app()
            initial_document = captured["document"]
            server._streamlit_app()
            removed_document = captured["document"]
            streamlit.file_uploader = lambda *args, **kwargs: [Uploaded()]
            server._streamlit_app()
            uploaded_document = captured["document"]

        decoder = json.JSONDecoder()
        initial_marker = "window.FIELDNOTES_INITIAL_CSVS = "
        initial_pos = initial_document.index(initial_marker) + len(initial_marker)
        removed_pos = removed_document.index(initial_marker) + len(initial_marker)
        uploaded_pos = uploaded_document.index(initial_marker) + len(initial_marker)
        initial_csvs = decoder.raw_decode(initial_document, initial_pos)[0]
        removed_csvs = decoder.raw_decode(removed_document, removed_pos)[0]
        uploaded_csvs = decoder.raw_decode(uploaded_document, uploaded_pos)[0]
        self.assertEqual(
            initial_csvs[0]["name"],
            "urban_company_reviews.csv",
        )
        self.assertEqual(removed_csvs, [])
        self.assertEqual([item["name"] for item in uploaded_csvs], ["new.csv"])


def record(record_id, text, rating, source="Google Play reviews", survey_answers=None):
    return {
        "id": record_id,
        "text": text,
        "rating": rating,
        "source": source,
        "date": "2026-12-01",
        "service": "Cleaning",
        "surveyAnswers": survey_answers or {},
    }


class DiscoveryWorkflowTests(unittest.TestCase):
    def test_clean_records_drops_empty_and_exact_long_duplicates(self):
        long_text = "The booking was cancelled and the refund was not processed. " * 2
        cleaned = server.clean_records([
            record("a", f"  {long_text}  ", 1),
            record("b", long_text, 1),
            {**record("c", long_text, 1), "date": "2026-12-02"},
            record("d", "", None),
        ])
        self.assertEqual(cleaned["inputCount"], 4)
        self.assertEqual(cleaned["cleanCount"], 2)
        self.assertEqual(cleaned["duplicateCount"], 1)
        self.assertEqual(cleaned["droppedEmptyCount"], 1)
        self.assertEqual(cleaned["records"][0]["text"], long_text.strip())

    def test_sample_is_bounded_and_stratified_across_rating_groups(self):
        records = (
            [record(f"low-{i}", f"Low review {i}", 1) for i in range(100)]
            + [record(f"high-{i}", f"High review {i}", 5) for i in range(100)]
            + [record(f"other-{i}", f"Other review {i}", 3) for i in range(100)]
        )
        sample = server.select_sample(records)
        self.assertEqual(len(sample), server.SAMPLE_LIMIT)
        self.assertEqual(sum(item["rating"] <= 2 for item in sample), 30)
        self.assertEqual(sum(item["rating"] >= 4 for item in sample), 20)
        self.assertEqual(sum(item["rating"] == 3 for item in sample), 10)

    def test_report_quotes_are_built_from_masked_source_records(self):
        source = record(
            "1",
            "Booking failed; contact me at sam@example.com or 9876543210.",
            1,
        )
        cleaned = server.clean_records([source])
        sample = server.select_sample(cleaned["records"])
        report = server.run_discovery({"reviews": [source]})
        self.assertEqual(report["data"]["contactDetailsMasked"], 2)
        self.assertIn("[email masked]", report["opportunities"][0]["evidence"][0]["quote"])
        self.assertTrue(report["validation"]["allChecksPassed"])
        self.assertEqual(report["opportunities"][0]["sampleSize"], 1)

    def test_report_rejects_citations_outside_the_analyzed_sample(self):
        cleaned = server.clean_records([record("1", "A booking failed.", 1)])
        sample = server.select_sample(cleaned["records"])
        invalid_report = {
            "summary": "A problem was found.",
            "opportunities": [{
                "pain_point": "Booking failure",
                "mention_ids": ["not-in-sample"],
                "evidence_ids": ["not-in-sample"],
            }],
        }
        with self.assertRaisesRegex(server.DiscoveryError, "outside the analyzed sample"):
            server.validate_and_build_report(invalid_report, cleaned["records"], sample, cleaned, 0)

    def test_run_discovery_uses_local_analysis_without_an_api_key(self):
        rows = [
            record("1", "The professional never arrived and the booking was cancelled.", 1),
            record("2", "Excellent service and easy booking.", 5),
        ]
        with patch.dict(server.os.environ, {}, clear=True):
            report = server.run_discovery({"reviews": rows})
        self.assertEqual(report["opportunities"][0]["painPoint"], "Service quality")
        self.assertEqual(report["opportunities"][0]["priorityRank"], 1)
        self.assertTrue(report["validation"]["allChecksPassed"])

    def test_google_play_collection_uses_the_project_scraper(self):
        csv_bytes = b"content,score\nFresh review,5\n"
        with patch.object(server.subprocess, "run") as run_scraper:
            with patch.object(Path, "read_bytes", return_value=csv_bytes):
                result = server.collect_google_play_csv()
        self.assertEqual(result, csv_bytes)
        args, kwargs = run_scraper.call_args
        self.assertEqual(args[0][0], str(server.ROOT / "venv" / "bin" / "python"))
        self.assertEqual(args[0][1], str(server.ROOT / "scraper.py"))
        self.assertEqual(kwargs["timeout"], 240)
        self.assertTrue(kwargs["check"])

    def test_google_play_collection_surfaces_scraper_failures(self):
        failure = subprocess.CalledProcessError(1, ["scraper"], stderr="network unavailable")
        with patch.object(server.subprocess, "run", side_effect=failure):
            with self.assertRaisesRegex(server.DiscoveryError, "network unavailable"):
                server.collect_google_play_csv()


if __name__ == "__main__":
    unittest.main()
