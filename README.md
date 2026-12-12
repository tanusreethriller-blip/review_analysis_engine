# Fieldnotes Discovery Engine

Local customer-feedback analysis for Google Play review CSVs and Google Forms CSV exports.

## Run locally

```bash
python3 server.py
```

Open <http://127.0.0.1:8000/>. The dashboard starts empty; upload only the CSV sources you want to analyze, or select **Fetch fresh Play reviews** to run `scraper.py`. Refreshing replaces the currently loaded Google Play source while preserving other sources. Google Forms exports can be added as CSVs.

## Run an AI discovery cycle

1. Upload or add CSV sources and use the dashboard filters to choose the records for this run.
2. Confirm the local OpenAI configuration shown in the discovery panel.
3. Check the consent box and select **Run discovery**. This is the workflow trigger; uploading a file never calls the AI.
4. The local server cleans the selected records, removes exact long-text duplicates, and selects up to 60 records stratified by rating.
5. The prompt asks OpenAI for recurring pain points, needs, opportunities, experiments, metrics, and supporting record IDs.
6. Opportunities are ranked by an explicit sample-frequency/low-rating heuristic.
7. Review the structured report or download it as JSON.
8. The server validates the report structure and evidence IDs, and builds excerpts from the source records. The browser independently checks citations and denominators.

Configure the OpenAI API key in the server process environment before starting the app:

```bash
export OPENAI_API_KEY="your-key"
python3 server.py
```

Optionally set `OPENAI_MODEL` (defaults to `gpt-4.1-mini`) or `PORT` (defaults to `8000`). Never commit API keys or paste them into the dashboard. The app does not persist uploaded data or generated reports. A run sends up to 60 stratified feedback records to OpenAI; direct email addresses and Indian mobile numbers are masked first. Avoid uploading sensitive feedback.

AI counts apply to the analyzed sample, not the full population. The priority score is a triage aid, not a causal estimate of repeat-booking impact. Validate themes and proposed experiments with customer research and linked booking outcomes.

## Evaluator tests

```bash
python3 -m unittest -v test_discovery
node --check app.js
```
