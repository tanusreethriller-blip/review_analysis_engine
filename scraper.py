from google_play_scraper import Sort, reviews
import pandas as pd

app_id = "com.urbanclap.urbanclap"

result, continuation_token = reviews(
    app_id,
    lang="en",
    country="in",
    sort=Sort.NEWEST,
    count=5000,
    filter_score_with=None
)

df = pd.DataFrame(result)

# Export to CSV
df.to_csv("urban_company_reviews.csv", index=False, encoding="utf-8-sig")

# Export to Excel
df.to_excel("urban_company_reviews.xlsx", index=False)

print(f"Successfully extracted {len(df)} reviews")

print(df.head())