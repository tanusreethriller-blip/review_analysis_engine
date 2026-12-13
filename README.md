# Fieldnotes Discovery Engine

Local customer-feedback analysis for Google Play review CSVs and Google Forms CSV exports.

## Run locally

```bash
python3 server.py
```

Open <http://127.0.0.1:8000/>. The dashboard starts empty; upload only the CSV sources you want to analyze, or select **Fetch fresh Play reviews** to run `scraper.py`. Refreshing replaces the currently loaded Google Play source while preserving other sources. Google Forms exports can be added as CSVs.

## Run on Streamlit Cloud

The repository is configured with `server.py` as the Streamlit entrypoint. Deploy the repository to Streamlit Community Cloud. No API key or secret is required.

The cloud app embeds the same frontend used by the local dashboard, including CSV mapping, filters, metrics, themes, questions, segments, voices, and discovery. Streamlit's native file uploader supplies CSVs to the component, and discovery runs deterministic local keyword analysis in the browser. Uploaded data stays in the Streamlit component session and no API key is required.

To run the same MVP locally with Streamlit:

```bash
python3 -m pip install -r requirements.txt
python3 -m streamlit run server.py
```

## Run a discovery cycle

1. Upload or add CSV sources and use the dashboard filters to choose the records for this run.
2. Check the consent box and select **Run discovery**. This is the workflow trigger; uploading a file never starts analysis.
3. The local server cleans the selected records, removes exact long-text duplicates, and selects up to 60 records stratified by rating.
4. Local keyword themes identify recurring pain points, needs, opportunities, experiments, metrics, and supporting record IDs.
5. Opportunities are ranked by an explicit sample-frequency/low-rating heuristic.
6. Review the structured report or download it as JSON.
7. The browser validates the report structure and evidence IDs, and builds excerpts from the source records.

No API key is required. Optionally set `PORT` (defaults to `8000`). The app does not persist uploaded data or generated reports. Discovery analyzes up to 60 stratified feedback records with local keyword themes; direct email addresses and Indian mobile numbers are masked first. Avoid uploading sensitive feedback.

AI counts apply to the analyzed sample, not the full population. The priority score is a triage aid, not a causal estimate of repeat-booking impact. Validate themes and proposed experiments with customer research and linked booking outcomes.

## Evaluator tests

```bash
python3 -m unittest -v test_discovery
node --check app.js
```
