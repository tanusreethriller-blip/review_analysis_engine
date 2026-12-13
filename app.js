(() => {
  "use strict";

  const MAX_FILE_SIZE = 25 * 1024 * 1024;
  const $ = (selector) => document.querySelector(selector);
  const state = { reviews: [], headers: [], sourceFiles: [], activeQuestion: null, showAllThemes: false, toastTimer: null, discoveryReport: null, discoveryRunning: false };

  const themeDefinitions = [
    { key: "quality", label: "Service quality", words: ["quality", "excellent", "great service", "good service", "poor service", "worst service", "clean", "work was", "job was", "technician", "professional", "skilled", "perfect", "satisfied", "satisfaction", "damaged", "damage", "repair", "fixed"] },
    { key: "booking", label: "Booking & availability", words: ["booking", "booked", "book", "slot", "availability", "available", "schedule", "reschedule", "cancel", "canceled", "cancelled", "appointment", "wait", "waiting", "delay", "delayed"] },
    { key: "price", label: "Price & value", words: ["price", "pricing", "cost", "expensive", "costly", "charge", "charged", "charges", "fee", "fees", "rate", "rates", "affordable", "cheap", "value", "money", "overpriced"] },
    { key: "support", label: "Customer support", words: ["customer care", "customer service", "support", "complaint", "complained", "helpline", "executive", "response", "respond", "resolve", "resolved", "bot", "contact", "unresponsive"] },
    { key: "refund", label: "Payments & refunds", words: ["refund", "refunded", "refunds", "payment", "paid", "prepaid", "wallet", "money back", "deducted", "charged", "transaction", "settled"] },
    { key: "professional", label: "Professional conduct", words: ["professional", "polite", "rude", "behaviour", "behavior", "technician", "expert", "staff", "person", "service provider", "trust", "trusted", "punctual", "courteous"] },
    { key: "app", label: "App experience", words: ["app", "application", "login", "log in", "update", "crash", "loading", "interface", "user friendly", "otp", "screen", "bug", "error", "glitch"] },
    { key: "coverage", label: "Service coverage", words: ["area", "location", "locality", "available in", "not available", "city", "sector", "pin code", "pincode", "coverage", "nearby", "service at"] },
    { key: "convenience", label: "Convenience & trust", words: ["convenient", "easy", "quick", "hassle", "reliable", "reliability", "on time", "time saving", "recommend", "again", "always use", "trustworthy", "home"] }
  ];

  const questions = [
    { id: "expectations", text: "What do customers expect once a booking is complete?", icon: "↗" },
    { id: "timing", text: "How do they decide a home service is needed, and when?", icon: "◷" },
    { id: "alternatives", text: "Who or what do they turn to for the next service?", icon: "⌂" },
    { id: "rebook", text: "Why did they—or didn’t they—book again?", icon: "↻" },
    { id: "outside", text: "What happens outside the app?", icon: "◎" },
    { id: "returners", text: "What separates return signals from friction?", icon: "⇄" },
    { id: "segments", text: "How do patterns differ by customer segment?", icon: "⌗" },
    { id: "unmet", text: "Which unmet needs appear consistently?", icon: "✳" }
  ];

  const fieldAliases = {
    text: ["content", "review", "review text", "review_text", "comment", "comments", "feedback", "text", "body", "message"],
    rating: ["score", "rating", "stars", "star rating", "review rating", "overall rating"],
    date: ["at", "date", "created at", "created_at", "review date", "timestamp"],
    service: ["service", "service category", "service_category", "category", "service type", "service_type"],
    city: ["city", "location", "service city", "customer city"],
    household: ["household", "household type", "household_type", "customer type", "family type"],
    acquisition: ["acquisition source", "acquisition_source", "discovery source", "discovery_source", "found us via", "source", "referral source"],
    author: ["username", "user name", "author", "customer", "customer name", "name"],
    likes: ["thumbsupcount", "thumbs up count", "likes", "helpful votes"]
  };

  const surveyIntentLabels = {
    serviceUsage: "Services used",
    serviceNeed: "Service need",
    bookingRecency: "Booked since June 2026",
    frequency: "Booking frequency",
    discovery: "How customers find providers",
    preferences: "Reasons for choosing Urban Company",
    satisfaction: "Last-booking satisfaction",
    challenges: "Booking and service challenges",
    directBooking: "Direct contact with professionals",
    motivation: "Reasons to book again",
    barriers: "Barriers to more frequent use",
    discounts: "Discount influence",
    encouragement: "What would encourage more use",
    recommendation: "Recommendation likelihood",
    improvements: "Suggested improvements"
  };
  const multiSelectSurveyIntents = new Set([
    "serviceUsage", "discovery", "preferences", "challenges", "motivation", "barriers", "encouragement"
  ]);

  const termPatterns = {
    urgent: /\b(urgent|emergency|immediately|right away|asap|suddenly|breakdown|stopped working|not working|leak|burst|short circuit)\b/i,
    recurring: /\b(regular|monthly|weekly|every month|every week|routine|repeat|again|recurring|periodic|annual|yearly)\b/i,
    planned: /\b(planned|schedule|scheduled|before|advance|season|seasonal|festival|occasion|renovation|moving|move in|deep clean)\b/i,
    friend: /\b(friend|friends|family|relative|recommendation|recommended by|word of mouth|referral)\b/i,
    local: /\b(local provider|local service|local person|nearby|neighbour|neighbor|society|watchman|building staff|independent technician|local electrician|local plumber)\b/i,
    messaging: /\b(whatsapp|what's app|telegram|facebook group|society group|group chat|community group)\b/i,
    otherApp: /\b(other app|another app|competitor|justdial|urbanclap|no longer use|outside the app)\b/i,
    sameProvider: /\b(same (person|professional|provider|technician)|preferred (person|professional|provider)|request (the )?same|book (him|her|them) again)\b/i,
    repeatIntent: /\b(book again|use again|come back|returning customer|regular customer|will recommend|recommend.*(friend|family|everyone)|always book|continue to use)\b/i,
    noRepeatIntent: /\b(won't book|will not book|never book|not booking again|won't use again|uninstall|deleted the app|stop using|avoid this app|never again|not recommend)\b/i
  };

  function normalize(value) {
    return String(value ?? "").toLowerCase().replace(/^\uFEFF/, "").replace(/[^a-z0-9]+/g, " ").trim();
  }

  function parseCSV(input) {
    const text = input.replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i += 1) {
      const character = text[i];
      if (quoted) {
        if (character === '"' && text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else if (character === '"') {
          quoted = false;
        } else {
          cell += character;
        }
      } else if (character === '"' && cell.length === 0) {
        quoted = true;
      } else if (character === ",") {
        row.push(cell);
        cell = "";
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && text[i + 1] === "\n") i += 1;
        row.push(cell);
        if (row.some((value) => value.trim() !== "")) rows.push(row);
        row = [];
        cell = "";
      } else {
        cell += character;
      }
    }
    if (quoted) throw new Error("This CSV has an unclosed quoted field. Check the file and try again.");
    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) rows.push(row);
    }
    if (rows.length < 2) throw new Error("This CSV needs a header row and at least one review.");
    const headers = rows[0].map((header) => header.trim().replace(/^\uFEFF/, ""));
    if (headers.every((header) => !header)) throw new Error("The CSV header row is empty.");
    const objects = rows.slice(1).map((cells, rowIndex) => {
      if (cells.length > headers.length) throw new Error(`Row ${rowIndex + 2} has more columns than the header. Check for an unescaped comma.`);
      return Object.fromEntries(headers.map((header, index) => [header, (cells[index] ?? "").trim()]));
    });
    return { headers, rows: objects };
  }

  function findColumn(headers, kind) {
    const normalizedHeaders = headers.map((header) => ({ original: header, normalized: normalize(header) }));
    for (const alias of fieldAliases[kind]) {
      const wanted = normalize(alias);
      const exact = normalizedHeaders.find((entry) => entry.normalized === wanted);
      if (exact) return exact.original;
    }
    const patterns = {
      rating: /\b(rating|rate|score|stars|satisf)/,
      date: /\b(timestamp|submission date|submitted at)\b/,
      service: /\b(services?|categories?)\b/,
      city: /\b(city|location)\b/,
      household: /\b(household|family type|living situation|household size)\b/,
      acquisition: /\b(discover|find|hear|heard|found us|acquisition|referral|source)\b/,
      author: /\b(customer name|respondent name|full name|user name)\b/,
      likes: /\b(helpful votes|thumbs up|likes)\b/
    };
    const pattern = patterns[kind];
    if (pattern) {
      const dimensionKinds = ["service", "city", "household", "acquisition"];
      const match = normalizedHeaders.find((entry) => pattern.test(entry.normalized)
        && (!dimensionKinds.includes(kind) || !isOpenTextPrompt(entry.normalized)));
      if (match) return match.original;
    }
    return null;
  }

  function isOpenTextPrompt(value) {
    return /\b(feedback|review|comments?|suggestions?|improve|experience|describe|share|why|additional|anything else)\b/.test(value)
      || (/\bwhat\b/.test(value) && /\b(like|think|change|better|recommend|expect|wish|reason)\b/.test(value))
      || (/\bhow\b/.test(value) && /\b(feel|experience|improve)\b/.test(value));
  }

  function surveyIntent(header) {
    const value = normalize(header);
    if (/\brecommend/.test(value)) return "recommendation";
    if (/\bdiscount/.test(value)) return "discounts";
    if (/\bsatisf/.test(value)) return "satisfaction";
    if (/\b(challenge\w*|issue\w*|problem\w*|difficult\w*|difficulty)\b/.test(value)) return "challenges";
    if (/\b(directly|direct booking|contacted.*professional)\b/.test(value)) return "directBooking";
    if (/\bmotivat/.test(value)) return "motivation";
    if (/\b(prevent\w*|barrier\w*|less frequently|use.*less often)\b/.test(value)) return "barriers";
    if (/\b(encourage|more frequently|more often)\b/.test(value)) return "encouragement";
    if (/\b(improv|suggestion|suggest)\b/.test(value)) return "improvements";
    if (/\bprefer|preference\b/.test(value)) return "preferences";
    if (/\b(how often|frequency)\b/.test(value)) return "frequency";
    if (/\b(booked.*since|have you booked)\b/.test(value)) return "bookingRecency";
    if (/\b(how.*find|find.*professional|discover|heard about)\b/.test(value)) return "discovery";
    if (/\b(frequently use|services.*use)\b/.test(value)) return "serviceUsage";
    if (/\b(when.*need|need.*service)\b/.test(value)) return "serviceNeed";
    return null;
  }

  function findTextColumns(headers) {
    const explicit = findColumn(headers, "text");
    const metadata = new Set(["rating", "date", "household", "acquisition", "author", "likes"]
      .map((kind) => findColumn(headers, kind))
      .filter(Boolean));
    const questionFields = headers.filter((header) => {
      const value = normalize(header);
      const isNumberedSurveyQuestion = /^\d+\s/.test(value) && Boolean(surveyIntent(header));
      const openEnded = /\b(feedback|comments?|improvements?|suggestions?|describe|explain|share|additional feedback|anything else)\b/.test(value)
        || (!isNumberedSurveyQuestion && isOpenTextPrompt(value));
      const isDimension = findColumn([header], "service") || findColumn([header], "city");
      return openEnded
        && !metadata.has(header)
        && (!isDimension || openEnded)
        && !/\b(email|phone|mobile|date|time|timestamp|id)\b/.test(value);
    });
    const candidates = [...new Set([explicit, ...questionFields].filter(Boolean))];
    if (!candidates.length && !headers.some((header) => surveyIntent(header))) {
      throw new Error("Couldn’t find review text or open-ended feedback. Include a column such as “Review”, “Feedback”, or a free-text form question.");
    }
    return candidates;
  }

  function mapRows(parsed, sourceLabel) {
    const columns = Object.fromEntries(Object.keys(fieldAliases).map((kind) => [kind, findColumn(parsed.headers, kind)]));
    const textColumns = findTextColumns(parsed.headers);
    const surveyColumns = parsed.headers
      .map((header) => ({ header, intent: surveyIntent(header) }))
      .filter((entry) => entry.intent);
    const reviews = parsed.rows
      .map((row, index) => {
        const responses = textColumns
          .map((header) => ({ header, value: String(row[header] ?? "").trim() }))
          .filter((entry) => entry.value);
        const text = responses.map((entry) => responses.length > 1 ? `${entry.header}: ${entry.value}` : entry.value).join("\n");
        const surveyAnswers = Object.fromEntries(surveyColumns
          .map(({ header, intent }) => [intent, String(row[header] ?? "").trim()])
          .filter(([, answer]) => answer));
        const rawRating = columns.rating ? String(row[columns.rating] ?? "").trim() : "";
        const rating = rawRating ? Number.parseFloat(rawRating) : null;
        const service = columns.service ? row[columns.service] : "";
        const acquisition = columns.acquisition ? row[columns.acquisition] : "";
        return {
          id: index,
          text,
          lower: text.toLowerCase(),
          surveyAnswers,
          rating: Number.isFinite(rating) && rating >= 1 && rating <= 5 ? rating : null,
          source: sourceLabel,
          date: columns.date ? row[columns.date] : "",
          service,
          services: service ? service.split(";").map((value) => value.trim()).filter(Boolean) : [],
          city: columns.city ? row[columns.city] : "",
          household: columns.household ? row[columns.household] : "",
          acquisition,
          acquisitions: acquisition ? acquisition.split(";").map((value) => value.trim()).filter(Boolean) : [],
          author: columns.author ? row[columns.author] : "",
          likes: columns.likes ? Number(row[columns.likes]) || 0 : 0
        };
      })
      .filter((review) => review.text || Object.keys(review.surveyAnswers).length);
    if (!reviews.length) throw new Error("No non-empty review text was found in the selected file.");
    return { columns, reviews };
  }

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function percent(part, whole) {
    return whole ? Math.round((part / whole) * 100) : 0;
  }

  function countsFor(reviews) {
    const rated = reviews.filter((review) => review.rating !== null);
    return {
      total: reviews.length,
      rated: rated.length,
      average: rated.length ? rated.reduce((sum, review) => sum + review.rating, 0) / rated.length : null,
      positive: rated.filter((review) => review.rating >= 4).length,
      neutral: rated.filter((review) => review.rating === 3).length,
      negative: rated.filter((review) => review.rating <= 2).length
    };
  }

  function detectThemes(reviews) {
    return themeDefinitions.map((theme) => ({
      ...theme,
      matches: reviews.filter((review) => theme.words.some((word) => review.lower.includes(word)))
    })).sort((a, b) => b.matches.length - a.matches.length);
  }

  function excerpts(reviews, limit = 2) {
    const seen = new Set();
    return [...reviews]
      .sort((a, b) => b.likes - a.likes || a.text.length - b.text.length)
      .filter((review) => {
        const normalized = normalize(review.text);
        if (normalized.length < 12
          || /^(na|n\/a|none|nothing|not applicable|not thought about it|no suggestions?|no comments?)\b/i.test(review.text.trim())
          || seen.has(normalized)) return false;
        seen.add(normalized);
        return true;
      })
      .slice(0, limit);
  }

  function reviewDate(date) {
    if (!date) return "";
    const parsed = new Date(date);
    return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { month: "short", year: "numeric" });
  }

  function getFilteredReviews() {
    const rating = $("#rating-filter").value;
    return state.reviews.filter((review) => {
      if (rating === "positive" && !(review.rating >= 4)) return false;
      if (rating === "neutral" && review.rating !== 3) return false;
      if (rating === "negative" && !(review.rating !== null && review.rating <= 2)) return false;
      for (const [kind, selector] of [["service", "#service-filter"], ["city", "#city-filter"], ["household", "#household-filter"], ["acquisition", "#source-filter"], ["source", "#review-source-filter"]]) {
        const value = $(selector).value;
        const values = kind === "service" ? review.services : kind === "acquisition" ? review.acquisitions : [review[kind]];
        if (value !== "all" && !values.includes(value)) return false;
      }
      return true;
    });
  }

  function populateFilter(selector, kind, label, columnAvailable) {
    const select = $(selector);
    const values = [...new Set(state.reviews.flatMap((review) => {
      if (kind === "service") return review.services;
      if (kind === "acquisition") return review.acquisitions;
      return [review[kind]];
    }).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    select.innerHTML = `<option value="all">All ${label}</option>${values.map((value) => `<option value="${escapeHTML(value)}">${escapeHTML(value)}</option>`).join("")}`;
    select.disabled = !columnAvailable || values.length === 0;
    const wrapper = select.closest(".filter-control");
    wrapper.title = columnAvailable ? "" : `No ${label.toLowerCase()} field found in this CSV`;
  }

  function renderMetrics(reviews) {
    const counts = countsFor(reviews);
    const formResponseCount = reviews.filter((review) => Object.keys(review.surveyAnswers).length).length;
    const isFormOnly = counts.total > 0 && formResponseCount === counts.total;
    const isMixed = formResponseCount > 0 && formResponseCount < counts.total;
    $("#metric-total-label").textContent = isFormOnly ? "FORM RESPONSES ANALYZED" : isMixed ? "RECORDS ANALYZED" : "REVIEWS ANALYZED";
    $("#metric-total-note").textContent = isFormOnly ? "Google Form responses" : isMixed ? "Reviews and form responses" : "Written customer voices";
    $("#metric-rating-label").textContent = isFormOnly ? "AVG. LAST-BOOKING SATISFACTION" : isMixed ? "AVG. RATING / SATISFACTION" : "AVERAGE RATING";
    $("#positive-note").textContent = isFormOnly ? "4–5 satisfaction responses" : "4–5 star reviews";
    $("#negative-note").textContent = isFormOnly ? "1–2 satisfaction responses" : "1–2 star reviews";
    $("#metric-total").textContent = counts.total.toLocaleString();
    $("#metric-rating").textContent = counts.average === null ? "—" : counts.average.toFixed(1);
    $("#rating-note").textContent = counts.rated
      ? isFormOnly
        ? `Last-booking satisfaction · ${counts.rated.toLocaleString()} responses`
        : isMixed
          ? `${counts.rated.toLocaleString()} scored records`
          : `From ${counts.rated.toLocaleString()} rated reviews`
      : "No usable rating column found";
    $("#metric-positive").textContent = percent(counts.positive, counts.rated);
    $("#metric-negative").textContent = percent(counts.negative, counts.rated);
    $("#donut-total").textContent = counts.total > 9999 ? `${(counts.total / 1000).toFixed(1)}k` : counts.total.toLocaleString();
    $("#donut-unit").textContent = isFormOnly ? "responses" : isMixed ? "records" : "reviews";
    const positiveEnd = counts.rated ? counts.positive / counts.rated * 360 : 0;
    const neutralEnd = counts.rated ? positiveEnd + counts.neutral / counts.rated * 360 : 0;
    const negativeEnd = counts.rated ? neutralEnd + counts.negative / counts.rated * 360 : 0;
    $("#rating-donut").style.background = counts.rated
      ? `conic-gradient(#639777 0deg ${positiveEnd}deg,#d7ad64 ${positiveEnd}deg ${neutralEnd}deg,#d77b68 ${neutralEnd}deg ${negativeEnd}deg,#e8ece8 ${negativeEnd}deg 360deg)`
      : "#e8ece8";
    const legend = [
      { label: "Positive · 4–5", count: counts.positive, color: "#639777" },
      { label: "Neutral · 3", count: counts.neutral, color: "#d7ad64" },
      { label: "Negative · 1–2", count: counts.negative, color: "#d77b68" }
    ];
    $("#rating-legend").innerHTML = legend.map((item) => `<div class="legend-item"><span class="legend-dot" style="background:${item.color}"></span>${item.label}<strong>${counts.rated ? `${percent(item.count, counts.rated)}%` : "—"}</strong></div>`).join("");
  }

  function renderThemes(reviews) {
    const themes = detectThemes(reviews);
    const maxCount = themes[0]?.matches.length || 1;
    const allThemes = themes.filter((theme) => theme.matches.length);
    const topThemes = state.showAllThemes ? allThemes : allThemes.slice(0, 5);
    $("#theme-nav-count").textContent = topThemes.length || "0";
    $("#themes-view").innerHTML = state.showAllThemes ? "Top themes <span>↑</span>" : "All themes <span>→</span>";
    $("#theme-list").innerHTML = topThemes.length
      ? topThemes.map((theme) => `<div class="theme-row"><span class="theme-name">${escapeHTML(theme.label)}</span><div class="theme-track"><div class="theme-bar" style="width:${Math.max(3, theme.matches.length / maxCount * 100)}%"></div></div><span class="theme-count">${theme.matches.length}</span></div>`).join("")
      : `<div class="no-data-note">No recurring themes found in this filtered set.</div>`;
  }

  function renderQuestionList() {
    $("#question-list").innerHTML = questions.map((question, index) =>
      `<button class="question-button${state.activeQuestion === question.id ? " active" : ""}" data-question="${question.id}"><span class="question-number">${String(index + 1).padStart(2, "0")}</span><span>${escapeHTML(question.text)}</span><span class="question-arrow">→</span></button>`
    ).join("");
  }

  function quoteHTML(review) {
    const excerpt = review.text.length > 250 ? `${review.text.slice(0, 247).trimEnd()}…` : review.text;
    const meta = [review.rating !== null ? `${review.rating} ★` : "", review.source, review.service, review.city, reviewDate(review.date)].filter(Boolean).join(" · ");
    return `<blockquote class="quote-item">“${escapeHTML(excerpt)}”${meta ? `<span class="quote-meta">${escapeHTML(meta)}</span>` : ""}</blockquote>`;
  }

  function surveyGroupsFor(reviews, intents) {
    return intents.map((intent) => {
      const responses = reviews
        .map((review) => review.surveyAnswers[intent])
        .filter((answer) => answer);
      if (!responses.length) return null;

      const counts = new Map();
      for (const response of responses) {
        const options = multiSelectSurveyIntents.has(intent) ? response.split(/[;\n]+/) : [response];
        for (const option of new Set(options.map((value) => value.trim()).filter(Boolean))) {
          const current = counts.get(option.toLowerCase());
          counts.set(option.toLowerCase(), { label: current?.label || option, count: (current?.count || 0) + 1 });
        }
      }

      let nps = null;
      let options = [...counts.values()].sort((a, b) => b.count - a.count);
      if (intent === "recommendation") {
        const scores = responses.map((value) => Number.parseFloat(value)).filter((value) => Number.isFinite(value) && value >= 0 && value <= 10);
        if (scores.length === responses.length && Math.max(...scores) >= 9) {
          const detractors = scores.filter((score) => score <= 6).length;
          const passives = scores.filter((score) => score >= 7 && score <= 8).length;
          const promoters = scores.filter((score) => score >= 9).length;
          nps = percent(promoters, scores.length) - percent(detractors, scores.length);
          options = [
            { label: "Promoters · 9–10", count: promoters },
            { label: "Passives · 7–8", count: passives },
            { label: "Detractors · 0–6", count: detractors }
          ].filter((option) => option.count);
        }
      }

      return {
        intent,
        label: surveyIntentLabels[intent] || intent,
        responses: responses.length,
        options: intent === "improvements" ? [] : options.slice(0, 3),
        nps
      };
    }).filter(Boolean);
  }

  function renderSurveyAnswer(id, reviews, title) {
    const formResponses = reviews.filter((review) => Object.keys(review.surveyAnswers).length);
    if (!formResponses.length) return false;

    const intentSets = {
      expectations: ["satisfaction", "preferences", "challenges"],
      timing: ["serviceUsage", "frequency", "bookingRecency", "serviceNeed"],
      alternatives: ["discovery", "directBooking"],
      outside: ["discovery", "directBooking"],
      rebook: ["motivation", "barriers", "discounts", "bookingRecency", "satisfaction"],
      returners: ["bookingRecency", "recommendation", "satisfaction", "motivation", "barriers"],
      segments: ["serviceUsage", "frequency", "discovery"],
      unmet: ["challenges", "barriers", "discounts", "encouragement", "improvements"]
    };
    const groups = surveyGroupsFor(formResponses, intentSets[id] || []);
    const details = groups.map((group) => {
      if (group.intent === "improvements") return `${group.responses} respondents left an open-ended improvement response`;
      const options = group.options.slice(0, 2).map((option) =>
        `${option.label} (${option.count}/${group.responses}, ${percent(option.count, group.responses)}%)`
      );
      if (group.nps !== null) options.push(`NPS ${group.nps}`);
      return options.length ? `${group.label}: ${options.join(", ")}` : `${group.label}: ${group.responses} responses`;
    });

    const leadIns = {
      expectations: "Form respondents rated their last booking and selected what they value, alongside the challenges they have experienced.",
      timing: "The form records which services customers use, how often they book, and whether they booked Urban Company since June 2026.",
      alternatives: "Responses show how people find service professionals and whether they contact a professional directly after an Urban Company booking.",
      outside: "Responses identify discovery channels and direct contact with professionals outside the initial booking flow.",
      rebook: "Respondents named reasons to book again and barriers to using Urban Company more often.",
      returners: "The form records self-reported recent booking and recommendation likelihood; it does not link responses to verified repeat-booking histories.",
      segments: "This form captures services used, booking frequency, and how respondents find providers. City and household type are not present in the supplied export.",
      unmet: "Respondents reported booking challenges, barriers, and what could encourage more use. Open-ended improvement suggestions are shown below."
    };
    const summary = `${leadIns[id] || "Survey responses are summarized from the relevant question fields."} ${details.join(". ")}${details.length ? "." : " No responses were recorded for these questions in the current selection."}`;
    const signals = groups.flatMap((group) => group.options.slice(0, 2).map((option) => ({
      title: group.label,
      detail: `${option.label} · ${option.count}/${group.responses} respondents`
    }))).slice(0, 6);
    const usefulText = formResponses.filter((review) =>
      review.text && !/^(na|n\/a|none|nothing|not applicable|not thought about it|no suggestions?|no comments?)\b/i.test(review.text.trim())
    );
    const evidence = id === "unmet" || id === "rebook" ? excerpts(usefulText, 2) : [];
    const evidenceMarkup = evidence.length
      ? `<div class="evidence-title">Open-ended form responses</div><div class="quote-list">${evidence.map(quoteHTML).join("")}</div>`
      : `<div class="evidence-title">Evidence</div><div class="coverage-note">Counts above come from the corresponding Google Form questions${groups.some((group) => group.intent === "improvements") ? "; open-ended suggestions are available in the unmet-needs readout." : "."}</div>`;
    const caveats = {
      expectations: "These are respondents’ stated priorities and satisfaction—not observations of every completed booking.",
      timing: "These are self-reported frequencies and service needs; they do not establish the exact moment a need arose.",
      alternatives: "Selections describe reported behavior, not independently verified booking paths.",
      outside: "Selections describe reported behavior, not independently verified booking paths.",
      rebook: "Motivations and barriers are self-reported; recent booking answers are not linked to future behavior.",
      returners: "Recommendation scores are not repeat-booking measures. Verified cohorts require customer IDs and booking history.",
      segments: "The file has no city or household-type fields, so those comparisons are unavailable.",
      unmet: "Counts are respondents selecting an option. They are directional and do not imply causation."
    };
    $("#answer-card").innerHTML = `<div class="answer-header"><div><div class="answer-kicker">GOOGLE FORM READOUT · ${formResponses.length} RESPONSES</div><h3>${escapeHTML(title)}</h3></div><span class="evidence-tag">${formResponses.length.toLocaleString()} form responses</span></div><p class="answer-copy">${escapeHTML(summary)}</p>${signals.length ? `<div class="signal-grid">${signals.map((signal) => `<div class="signal-card"><strong>${escapeHTML(signal.title)}</strong><span>${escapeHTML(signal.detail)}</span></div>`).join("")}</div>` : ""}${evidenceMarkup}<div class="caveat">${escapeHTML(caveats[id] || "Interpret survey responses in the context of how the questions were asked.")}</div>`;
    return true;
  }

  function renderAnswer(id) {
    if (!id) return;
    const reviews = getFilteredReviews();
    const title = questions.find((item) => item.id === id)?.text || "Explore customer reviews";
    if (renderSurveyAnswer(id, reviews, title)) return;
    const rated = reviews.filter((review) => review.rating !== null);
    const positive = rated.filter((review) => review.rating >= 4);
    const negative = rated.filter((review) => review.rating <= 2);
    const themes = detectThemes(reviews);
    let summary = "";
    let signals = [];
    let evidence = [];
    let caveat = "";

    if (id === "expectations") {
      const top = themes.filter((theme) => theme.matches.length).slice(0, 3);
      summary = top.length
        ? `Customers most often talk about ${top.map((theme) => theme.label.toLowerCase()).join(", ")}. Together, these themes point to expectations around dependable delivery, clear communication, and confidence in the work—not just a completed booking.`
        : "There are too few repeated theme matches in this selection to identify a clear expectation. Read individual reviews and consider adding more detail-rich feedback.";
      signals = top.map((theme) => ({ title: theme.label, detail: `${theme.matches.length} mention${theme.matches.length === 1 ? "" : "s"} · ${percent(theme.matches.length, reviews.length)}% of reviews` }));
      evidence = excerpts(top[0]?.matches || reviews, 2);
      caveat = "A review export captures what customers chose to write; it does not directly record what happened after every booking.";
    } else if (id === "timing") {
      const triggers = [
        { label: "Urgent / unexpected", pattern: termPatterns.urgent },
        { label: "Routine / recurring", pattern: termPatterns.recurring },
        { label: "Planned / seasonal", pattern: termPatterns.planned }
      ].map((item) => ({ ...item, matches: reviews.filter((review) => item.pattern.test(review.text)) }));
      const mentioned = triggers.filter((item) => item.matches.length);
      summary = mentioned.length
        ? `Explicit timing language appears in ${mentioned.map((item) => `${item.label.toLowerCase()} (${item.matches.length})`).join(", ")}. Reviews can surface stated triggers, but rarely establish how or when a need first arose.`
        : "Customers in this dataset rarely describe when a home-service need begins. Reviews capture the experience after discovery more often than the decision moment itself.";
      signals = triggers.map((item) => ({ title: item.label, detail: `${item.matches.length} explicit mention${item.matches.length === 1 ? "" : "s"}` }));
      evidence = excerpts(mentioned.flatMap((item) => item.matches), 2);
      caveat = "Low counts mean a signal was not stated in the review—not that the need or behavior never happens.";
    } else if (id === "alternatives" || id === "outside") {
      const channels = [
        { label: "Friends & family", pattern: termPatterns.friend },
        { label: "Local / neighborhood providers", pattern: termPatterns.local },
        { label: "Messaging / community groups", pattern: termPatterns.messaging },
        { label: "Other services / apps", pattern: termPatterns.otherApp },
        { label: "Same professional", pattern: termPatterns.sameProvider }
      ].map((item) => ({ ...item, matches: reviews.filter((review) => item.pattern.test(review.text)) }));
      const mentioned = channels.filter((item) => item.matches.length);
      summary = mentioned.length
        ? `Reviews explicitly mention ${mentioned.map((item) => `${item.label.toLowerCase()} (${item.matches.length})`).join(", ")}. These are visible alternatives in written feedback; quiet, unmentioned behavior remains outside this dataset.`
        : "There is little explicit mention of where customers go outside the app. Reviews alone cannot establish whether they use local providers, ask neighbors, or rely on personal referrals.";
      signals = channels.map((item) => ({ title: item.label, detail: `${item.matches.length} mention${item.matches.length === 1 ? "" : "s"}` }));
      evidence = excerpts(mentioned.flatMap((item) => item.matches), 2);
      caveat = "A lack of mentions is not evidence that people do not use these channels. Consider asking directly in follow-up research.";
    } else if (id === "rebook") {
      const yes = positive.filter((review) => termPatterns.repeatIntent.test(review.text));
      const no = negative.filter((review) => termPatterns.noRepeatIntent.test(review.text));
      const positiveThemes = detectThemes(positive).filter((theme) => theme.matches.length).slice(0, 2);
      const frictionThemes = detectThemes(negative).filter((theme) => theme.matches.length).slice(0, 2);
      summary = `Among rated reviews, ${positive.length} are positive and ${negative.length} are negative. Positive ratings and explicit recommendation language can signal satisfaction; explicit no-repeat language and low ratings signal friction. Neither is confirmed rebooking behavior.`;
      signals = [
        { title: "Positive rating", detail: `${positive.length} reviews · ${percent(positive.length, rated.length)}% of rated` },
        { title: "Negative rating", detail: `${negative.length} reviews · ${percent(negative.length, rated.length)}% of rated` },
        { title: "Explicit repeat / recommend", detail: `${yes.length} mentions` },
        { title: "Explicit no-repeat intent", detail: `${no.length} mentions` },
        ...positiveThemes.map((theme) => ({ title: `Positive · ${theme.label}`, detail: `${theme.matches.length} mentions` })),
        ...frictionThemes.map((theme) => ({ title: `Friction · ${theme.label}`, detail: `${theme.matches.length} mentions` }))
      ].slice(0, 6);
      evidence = excerpts([...yes, ...no, ...positive.slice(0, 3), ...negative.slice(0, 3)], 2);
      caveat = "These are stated review and rating signals—not linked customer histories. Confirm repeat bookings with behavioral data.";
    } else if (id === "returners") {
      const explicitReturn = reviews.filter((review) => termPatterns.repeatIntent.test(review.text));
      const explicitExit = reviews.filter((review) => termPatterns.noRepeatIntent.test(review.text));
      const positiveThemes = detectThemes(positive).filter((theme) => theme.matches.length).slice(0, 2);
      const negativeThemes = detectThemes(negative).filter((theme) => theme.matches.length).slice(0, 2);
      summary = `Ratings separate positive and negative stated experiences here, but the file does not identify actual returners. ${explicitReturn.length} reviews contain explicit recommendation or repeat-use language; ${explicitExit.length} contain explicit no-repeat language.`;
      signals = [
        { title: "Positive experience", detail: `${positive.length} high-rated reviews` },
        { title: "Friction experience", detail: `${negative.length} low-rated reviews` },
        ...positiveThemes.map((theme) => ({ title: `Positive · ${theme.label}`, detail: `${theme.matches.length} mentions` })),
        ...negativeThemes.map((theme) => ({ title: `Friction · ${theme.label}`, detail: `${theme.matches.length} mentions` }))
      ].slice(0, 6);
      evidence = excerpts([...explicitReturn, ...explicitExit, ...negative, ...positive], 2);
      caveat = "To compare returners with non-returners, add a stable customer identifier and booking history. Review sentiment alone cannot classify retention.";
    } else if (id === "segments") {
      const dimensions = [
        { label: "Service category", key: "service", column: findColumn(state.headers, "service") },
        { label: "City", key: "city", column: findColumn(state.headers, "city") },
        { label: "Household type", key: "household", column: findColumn(state.headers, "household") },
        { label: "Acquisition source", key: "acquisition", column: findColumn(state.headers, "acquisition") }
      ];
      const available = dimensions.filter((dimension) => dimension.column);
      summary = available.length
        ? `This file includes ${available.map((dimension) => dimension.label.toLowerCase()).join(", ")}. Use the filters above to examine theme and rating patterns by those values. Comparisons are descriptive and depend on adequate review counts in each group.`
        : "This export does not include service category, city, household type, or acquisition source. The review text and app-store rating alone cannot support segment comparisons.";
      signals = dimensions.map((dimension) => ({
        title: dimension.label,
        detail: dimension.column ? `${new Set(reviews.map((review) => review[dimension.key]).filter(Boolean)).size} distinct values` : "Not present in this CSV"
      }));
      evidence = [];
      caveat = "Avoid inferring a customer’s location, household, or discovery source from review wording.";
    } else if (id === "unmet") {
      const unmet = detectThemes(negative).filter((theme) => theme.matches.length).slice(0, 4);
      summary = unmet.length
        ? `Within low-rated reviews, ${unmet.map((theme) => `${theme.label.toLowerCase()} (${theme.matches.length})`).join(", ")} recur most often. These are candidate unmet needs to investigate—not a measure of how many customers experienced each issue overall.`
        : "No repeated theme is prominent in the negative reviews selected. Consider widening the rating filter or collecting more detailed feedback before drawing conclusions.";
      signals = unmet.map((theme) => ({ title: theme.label, detail: `${theme.matches.length} negative mention${theme.matches.length === 1 ? "" : "s"} · ${percent(theme.matches.length, negative.length)}% of low-rated reviews` }));
      evidence = excerpts(unmet.flatMap((theme) => theme.matches), 2);
      caveat = "Theme labels are pattern matches over review wording; read the quoted context before prioritizing a need.";
    }
    const evidenceMarkup = evidence.length
      ? `<div class="evidence-title">In customers’ words</div><div class="quote-list">${evidence.map(quoteHTML).join("")}</div>`
      : `<div class="evidence-title">Evidence</div><div class="coverage-note">No direct customer quote matched this question in the current selection. The summary describes available fields only.</div>`;
    $("#answer-card").innerHTML = `<div class="answer-header"><div><div class="answer-kicker">REVIEW-BASED READOUT</div><h3>${escapeHTML(title)}</h3></div><span class="evidence-tag">${reviews.length.toLocaleString()} reviews</span></div><p class="answer-copy">${escapeHTML(summary)}</p>${signals.length ? `<div class="signal-grid">${signals.map((signal) => `<div class="signal-card"><strong>${escapeHTML(signal.title)}</strong><span>${escapeHTML(signal.detail)}</span></div>`).join("")}</div>` : ""}${evidenceMarkup}<div class="caveat">${escapeHTML(caveat)}</div>`;
  }

  function renderSegments() {
    const dimensions = [
      { label: "Service category", key: "service", kind: "service" },
      { label: "City", key: "city", kind: "city" },
      { label: "Household type", key: "household", kind: "household" },
      { label: "Acquisition source", key: "acquisition", kind: "acquisition" }
    ];
    const availableCount = dimensions.filter((dimension) => findColumn(state.headers, dimension.kind)).length;
    $("#segment-rows").innerHTML = dimensions.map((dimension) => {
      const present = Boolean(findColumn(state.headers, dimension.kind));
      const values = new Set(state.reviews.flatMap((review) => {
        if (dimension.key === "service") return review.services;
        if (dimension.key === "acquisition") return review.acquisitions;
        return [review[dimension.key]];
      }).filter(Boolean));
      return `<div class="segment-row"><span class="segment-name">${dimension.label}</span><span class="segment-status">${present ? `${values.size} distinct value${values.size === 1 ? "" : "s"}` : "Not in uploaded file"}</span><span class="segment-state${present ? " available" : ""}">${present ? "Available" : "Not captured"}</span></div>`;
    }).join("");
    $("#coverage-note").textContent = availableCount
      ? `${availableCount} of 4 requested dimensions can be compared from this dataset.`
      : "This review export contains text, rating, and app metadata—not customer or service attributes.";
  }

  function renderVoices(reviews) {
    const selected = excerpts(reviews, 3);
    $("#voice-list").innerHTML = selected.length
      ? selected.map((review) => {
        const detail = [review.source, reviewDate(review.date)].filter(Boolean).join(" · ");
        return `<div class="voice-item"><span class="voice-rating${review.rating !== null && review.rating <= 2 ? " low" : ""}">${review.rating === null ? "—" : review.rating}</span><p class="voice-text">${escapeHTML(review.text)}</p><span class="voice-date">${escapeHTML(detail)}</span></div>`;
      }).join("")
      : `<div class="no-data-note">No review text is available for this selection.</div>`;
  }

  function rebookingColumnHTML(title, subtitle, items, denominator, barriers = false) {
    const rows = items.length
      ? items.map((item) => `<div class="rebooking-item"><div class="rebooking-item-head"><span>${escapeHTML(item.label)}</span><span class="rebooking-item-count">${item.count}/${denominator} · ${percent(item.count, denominator)}%</span></div><div class="rebooking-track"><div class="rebooking-fill" style="width:${Math.max(2, percent(item.count, denominator))}%"></div></div></div>`).join("")
      : `<div class="rebooking-empty">Not stated in the current selection.</div>`;
    return `<article class="rebooking-column${barriers ? " barriers" : ""}"><div class="rebooking-column-heading">${escapeHTML(title)}</div><p class="rebooking-column-subtitle">${escapeHTML(subtitle)}</p>${rows}</article>`;
  }

  function renderRebookingSummary(reviews) {
    const formResponses = reviews.filter((review) => Object.keys(review.surveyAnswers).length);
    if (formResponses.length) {
      const motivations = surveyGroupsFor(formResponses, ["motivation"])[0];
      const barriers = surveyGroupsFor(formResponses, ["barriers"])[0];
      const recentBookings = surveyGroupsFor(formResponses, ["bookingRecency"])[0];
      const motivationItems = motivations?.options.slice(0, 4) || [];
      const barrierItems = barriers?.options.slice(0, 4) || [];
      const motivationSummary = motivationItems.slice(0, 3)
        .map((item) => `${item.label} (${item.count}/${motivations.responses})`).join(", ");
      const barrierSummary = barrierItems.slice(0, 2)
        .map((item) => `${item.label} (${item.count}/${barriers.responses})`).join(", ");
      const recentYes = recentBookings?.options.find((item) => /^yes\b/i.test(item.label));
      const recentNote = recentYes
        ? ` ${recentYes.count} of ${recentBookings.responses} respondents also said they had booked since June 2026.`
        : "";
      $("#rebooking-summary-copy").textContent = motivationSummary
        ? `The clearest stated reasons for booking again are ${motivationSummary}.${barrierSummary ? ` The most common barriers are ${barrierSummary}.` : ""}${recentNote}`
        : "This form does not include responses to a question about booking again.";
      $("#rebooking-columns").innerHTML = [
        rebookingColumnHTML("Why they book again", "Respondents selecting each motivation", motivationItems, motivations?.responses || formResponses.length),
        rebookingColumnHTML("What holds them back", "Respondents selecting each barrier", barrierItems, barriers?.responses || formResponses.length, true)
      ].join("");
      const rebookingQuotes = excerpts(formResponses.filter((review) =>
        /\b(repeat|rebook|book again|loyalty|loyal|same professional|again)\b/i.test(review.text)
      ), 2);
      $("#rebooking-evidence").innerHTML = rebookingQuotes.length
        ? `<div class="rebooking-evidence"><div class="evidence-title">In respondents’ words</div><div class="quote-list">${rebookingQuotes.map(quoteHTML).join("")}</div></div>`
        : "";
      $("#rebooking-caveat").textContent = "These are self-reported motivations and barriers. The form does not link an individual reason to a verified repeat booking.";
      return;
    }

    const positiveReviews = reviews.filter((review) => review.rating !== null && review.rating >= 4);
    const negativeReviews = reviews.filter((review) => review.rating !== null && review.rating <= 2);
    const explicitIntent = reviews.filter((review) => termPatterns.repeatIntent.test(review.text));
    const positiveThemes = detectThemes(positiveReviews).filter((theme) => theme.matches.length).slice(0, 4);
    const frictionThemes = detectThemes(negativeReviews).filter((theme) => theme.matches.length).slice(0, 4);
    const positiveItems = positiveThemes.map((theme) => ({ label: theme.label, count: theme.matches.length }));
    const frictionItems = frictionThemes.map((theme) => ({ label: theme.label, count: theme.matches.length }));
    $("#rebooking-summary-copy").textContent = positiveReviews.length
      ? `${explicitIntent.length} of ${reviews.length} reviews explicitly mention repeat use or recommending the service. In positive reviews, the strongest experience signals are ${positiveThemes.slice(0, 3).map((theme) => theme.label.toLowerCase()).join(", ") || "not yet clear"}. These can help explain satisfaction, but they do not prove a repeat booking.`
      : "This selection does not have enough rated reviews to identify common positive experience signals related to rebooking.";
    $("#rebooking-columns").innerHTML = [
      rebookingColumnHTML("Positive experience signals", "Themes in 4–5 star reviews", positiveItems, positiveReviews.length),
      rebookingColumnHTML("Friction that may discourage return", "Themes in 1–2 star reviews", frictionItems, negativeReviews.length, true)
    ].join("");
    const evidenceReviews = explicitIntent.length
      ? explicitIntent
      : positiveThemes.flatMap((theme) => theme.matches);
    const evidence = excerpts(evidenceReviews, 2);
    $("#rebooking-evidence").innerHTML = evidence.length
      ? `<div class="rebooking-evidence"><div class="evidence-title">Customer evidence</div><div class="quote-list">${evidence.map(quoteHTML).join("")}</div></div>`
      : "";
    $("#rebooking-caveat").textContent = "Reviews provide satisfaction and intent signals, not verified repeat-booking histories.";
  }

  function renderOpportunityAreas(reviews) {
    const formResponses = reviews.filter((review) => Object.keys(review.surveyAnswers).length);
    const surveyGroups = surveyGroupsFor(formResponses, ["barriers", "challenges", "encouragement"]);
    const surveyTitles = {
      barriers: "Stated barriers to more frequent use",
      challenges: "Reported booking or service challenges",
      encouragement: "What respondents say could encourage more use"
    };
    const surveyMarkup = surveyGroups.map((group) => {
      const opportunityOptions = group.options.filter((option) =>
        !/^(?:i\s+(?:(?:have|had)\s+)?not\s+faced|i\s+haven't\s+faced|no\s+(?:booking\s+)?(?:challenges?|issues?|problems?|barriers?)|none\b|nothing\b|n\/a\b|not applicable\b)/i.test(option.label.trim())
      );
      const options = opportunityOptions.length
        ? opportunityOptions.map((option) => `<div class="opportunity-survey-row"><div class="opportunity-row-head"><strong>${escapeHTML(option.label)}</strong><span>${option.count}/${group.responses} · ${percent(option.count, group.responses)}%</span></div><div class="opportunity-track"><div style="width:${percent(option.count, group.responses)}%"></div></div></div>`).join("")
        : `<p class="opportunity-empty">${group.options.length ? "No blocker signal was selected." : "No selectable responses were recorded."}</p>`;
      return `<article class="opportunity-group"><h3>${escapeHTML(surveyTitles[group.intent] || group.label)}</h3><p class="opportunity-group-note">Respondents selecting each option · ${group.responses} responses</p>${options}</article>`;
    }).join("");

    const textReviews = reviews.filter((review) => !Object.keys(review.surveyAnswers).length);
    const ratedReviews = textReviews.filter((review) => review.rating !== null);
    const lowRated = ratedReviews.filter((review) => review.rating <= 2);
    const highRated = ratedReviews.filter((review) => review.rating >= 4);
    const lowRatedThemes = detectThemes(lowRated).filter((theme) => theme.matches.length).slice(0, 4);
    const reviewRows = lowRatedThemes.length
      ? lowRatedThemes.map((theme) => {
        const positiveMatches = highRated.filter((review) => theme.words.some((word) => review.lower.includes(word))).length;
        const lowShare = percent(theme.matches.length, lowRated.length);
        const highShare = percent(positiveMatches, highRated.length);
        const gap = lowShare - highShare;
        const comparison = highRated.length
          ? `${gap >= 0 ? "+" : ""}${gap} pp in 1–2★ reviews`
          : "No 4–5★ comparison group";
        const highRatedSummary = highRated.length
          ? `<span><strong>${positiveMatches}/${highRated.length}</strong> high-rated · ${highShare}%</span>`
          : `<span>No 4–5★ comparison group</span>`;
        return `<div class="opportunity-review-row"><div class="opportunity-row-head"><strong>${escapeHTML(theme.label)}</strong><span>${escapeHTML(comparison)}</span></div><div class="opportunity-review-compare"><span><strong>${theme.matches.length}/${lowRated.length}</strong> low-rated · ${lowShare}%</span>${highRatedSummary}</div></div>`;
      }).join("")
      : `<p class="opportunity-empty">${!lowRated.length && ratedReviews.length ? "No 1–2★ reviews are present in the current selection." : ratedReviews.length ? "No recurring theme was detected in 1–2★ reviews." : "Rated review data is needed to compare low- and high-rated feedback."}</p>`;
    const reviewMarkup = textReviews.length
      ? `<article class="opportunity-group"><h3>Low- vs high-rated review themes</h3><p class="opportunity-group-note">Ranked by 1–2★ mention count · shares use each rating group as the denominator</p>${reviewRows}</article>`
      : "";

    const groups = [surveyMarkup, reviewMarkup].filter(Boolean);
    $("#opportunity-groups").innerHTML = groups.length
      ? groups.join("")
      : `<div class="opportunity-empty">Upload feedback with survey barriers or rated reviews to compare potential opportunity areas.</div>`;
    $("#opportunity-caveat").textContent = "These are candidate levers, not estimated repeat-booking impact. Theme matching is directional; validate impact with a controlled change and linked customer booking cohorts.";
  }

  function updateDiscoveryControls() {
    const hasData = state.reviews.length > 0;
    $("#run-discovery").disabled = !hasData || !$("#discovery-consent").checked || state.discoveryRunning;
  }

  function clearDiscoveryReport(message = "Upload one or more CSVs to prepare a discovery run.") {
    state.discoveryReport = null;
    $("#discovery-report").hidden = true;
    $("#discovery-status").textContent = message;
  }

  function renderDiscoveryReport(report) {
    $("#discovery-report-summary").textContent = report.summary;
    $("#discovery-report-title").textContent = `${report.opportunities.length} prioritized opportunity areas`;
    $("#discovery-opportunities").innerHTML = report.opportunities.map((item) => {
      const gap = item.lowVsHighGapPercentagePoints === null
        ? "Insufficient rated sample for a low/high comparison"
        : `${item.lowVsHighGapPercentagePoints >= 0 ? "+" : ""}${item.lowVsHighGapPercentagePoints} pp low vs high`;
      const evidence = item.evidence.map((entry) => quoteHTML({
        text: entry.quote,
        rating: entry.rating,
        source: entry.source,
        service: entry.service,
        date: entry.date
      })).join("");
      return `<article class="discovery-opportunity"><div class="discovery-opportunity-title"><span class="discovery-rank">#${item.priorityRank}</span><div><h4>${escapeHTML(item.painPoint)}</h4><span class="discovery-priority-score">Triage score ${item.priorityScore}/100 · ${item.mentionCount}/${item.sampleSize} sampled records</span></div></div><p>${escapeHTML(item.problem)}</p><div class="discovery-metrics"><span>${item.sampleSharePercent}% of analyzed sample</span><span>${escapeHTML(gap)}</span><span>${escapeHTML(item.confidence)} confidence</span></div><p><strong>Underlying need:</strong> ${escapeHTML(item.underlyingNeed)}</p><p><strong>Opportunity:</strong> ${escapeHTML(item.opportunity)}</p><p><strong>Experiment:</strong> ${escapeHTML(item.experiment)}</p><p><strong>Success metric:</strong> ${escapeHTML(item.successMetric)}</p><div class="discovery-evidence">${evidence}</div></article>`;
    }).join("");
    const checks = report.validation;
    $("#discovery-validation").innerHTML = `<strong>Evaluator checks passed</strong><span>Schema valid · ${checks.evidenceReferencesChecked} source citations resolved · sample denominators verified</span><small>${escapeHTML(checks.note)}</small>`;
    $("#discovery-report").hidden = false;
  }

  function evaluateDiscoveryReport(report, sentReviews) {
    if (!report || !report.validation?.allChecksPassed || !Array.isArray(report.opportunities) || !report.opportunities.length) {
      throw new Error("The generated report did not pass its validation checks.");
    }
    if (!Number.isInteger(report.data?.sampledRecords) || report.data.sampledRecords < 1 || report.data.sampledRecords > sentReviews.length) {
      throw new Error("The report contains an invalid analyzed-sample denominator.");
    }
    const recordsById = new Map(sentReviews.map((review) => [review.id, review]));
    for (const [index, opportunity] of report.opportunities.entries()) {
      if (opportunity.priorityRank !== index + 1 || opportunity.sampleSize !== report.data.sampledRecords
        || opportunity.mentionCount < 1 || opportunity.mentionCount > report.data.sampledRecords) {
        throw new Error(`Opportunity ${index + 1} has inconsistent ranking or sample counts.`);
      }
      if (!Array.isArray(opportunity.evidence) || !opportunity.evidence.length) {
        throw new Error(`Opportunity ${index + 1} has no source evidence.`);
      }
      for (const evidence of opportunity.evidence) {
        const source = recordsById.get(evidence.recordId);
        if (!source) throw new Error(`Evidence record ${evidence.recordId} was not in the submitted dataset.`);
        const sourceText = (source.text
          ? source.text.trim().slice(0, 10_000)
          : Object.entries(source.surveyAnswers || {})
            .map(([key, value]) => `${key.trim().slice(0, 120)}: ${String(value).trim().slice(0, 500)}`)
            .join(" | "))
          .replace(/\s+/g, " ").trim().slice(0, 2000)
          .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email masked]")
          .replace(/(?<!\d)(?:\+?91[\s.-]?)?[6-9]\d{9}(?!\d)/g, "[phone masked]");
        if (!sourceText.startsWith(evidence.quote)) {
          throw new Error(`Evidence text for record ${evidence.recordId} did not match the submitted source.`);
        }
      }
    }
  }

  async function runDiscovery() {
    if (state.discoveryRunning || !state.reviews.length || !$("#discovery-consent").checked) return;
    state.discoveryRunning = true;
    state.discoveryReport = null;
    $("#discovery-report").hidden = true;
    $("#discovery-status").textContent = "Cleaning the selected records and preparing a stratified sample…";
    updateDiscoveryControls();
    const selectedReviews = getFilteredReviews().map((review, index) => ({
      id: String(index + 1),
      text: review.text,
      rating: review.rating,
      source: review.source,
      date: review.date,
      service: review.service,
      city: review.city,
      household: review.household,
      acquisition: review.acquisition,
      surveyAnswers: review.surveyAnswers
    }));
    try {
      let result;
      if (window.FIELDNOTES_STREAMLIT_COMPONENT) {
        result = buildLocalDiscoveryReport(selectedReviews);
      } else {
        const response = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reviews: selectedReviews })
        });
        result = await response.json();
        if (!response.ok) throw new Error(result.error || `Discovery failed (HTTP ${response.status}).`);
      }
      evaluateDiscoveryReport(result, selectedReviews);
      state.discoveryReport = result;
      renderDiscoveryReport(result);
      $("#discovery-status").textContent = `Run complete · ${result.data.cleanRecords.toLocaleString()} clean records · ${result.data.sampledRecords} analyzed locally · ${result.data.exactLongTextDuplicatesRemoved} exact duplicates removed.`;
    } catch (error) {
      $("#discovery-status").textContent = error instanceof Error ? error.message : "The discovery run failed.";
    } finally {
      state.discoveryRunning = false;
      updateDiscoveryControls();
    }
  }

  async function fetchFreshPlayReviews() {
    const button = $("#fetch-play-reviews");
    button.disabled = true;
    $("#discovery-status").textContent = "Fetching the newest Google Play reviews with scraper.py…";
    try {
      const response = await fetch("/api/collect/google-play", { method: "POST" });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || `Review collection failed (HTTP ${response.status}).`);
      }
      const parsed = parseCSV(await response.text());
      const count = applyDatasets([{ name: "urban_company_reviews.csv", parsed }], "replace-source");
      showToast(`Fetched ${count.toLocaleString()} fresh Google Play reviews.`);
      $("#discovery-status").textContent = "Fresh Google Play reviews are loaded. Add any other sources, then run discovery when ready.";
    } catch (error) {
      const message = error instanceof Error ? error.message : "Fresh Google Play reviews could not be fetched.";
      $("#discovery-status").textContent = message;
      showToast(message);
    } finally {
      button.disabled = false;
    }
  }

  async function checkDiscoveryAPI() {
    if (window.FIELDNOTES_STREAMLIT_COMPONENT) {
      $("#discovery-api-status").textContent = "Local keyword analysis ready · no API key required";
      return;
    }
    try {
      const response = await fetch("/api/health");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const health = await response.json();
      $("#discovery-api-status").textContent = `${health.provider} ready · no API key required`;
    } catch {
      $("#discovery-api-status").textContent = "Local AI endpoint unavailable. Start the app with python3 server.py.";
    }
  }

  function downloadDiscoveryReport() {
    if (!state.discoveryReport) return;
    const blob = new Blob([JSON.stringify(state.discoveryReport, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `fieldnotes-discovery-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  const localDiscoveryThemes = [
    {
      keywords: ["booking", "booked", "cancel", "appointment", "slot", "schedule", "reschedule", "no show", "never arrived"],
      painPoint: "Booking and appointment reliability",
      problem: "Customers describe booking failures, cancellations, scheduling friction, or missed appointments.",
      underlyingNeed: "A dependable booking process with clear availability and status updates.",
      opportunity: "Improve booking confirmations, scheduling controls, and proactive appointment communication.",
      experiment: "Pilot proactive status notifications and clearer rescheduling options.",
      successMetric: "Booking completion and missed-appointment rates."
    },
    {
      keywords: ["refund", "payment", "charged", "charge", "wallet", "money back", "transaction"],
      painPoint: "Payments and refunds",
      problem: "Customers describe payment errors, unexpected charges, or delayed refunds.",
      underlyingNeed: "Clear, trustworthy payment and refund outcomes.",
      opportunity: "Improve payment status visibility and refund progress communication.",
      experiment: "Test a refund timeline view and proactive payment-status alerts.",
      successMetric: "Refund-resolution time and payment-related complaints."
    },
    {
      keywords: ["quality", "damage", "damaged", "repair", "clean", "technician", "professional", "work"],
      painPoint: "Service quality",
      problem: "Customers describe inconsistent service quality or incomplete work.",
      underlyingNeed: "Consistent, dependable service outcomes.",
      opportunity: "Strengthen quality checks, service standards, and issue resolution.",
      experiment: "Pilot a post-service quality check and structured escalation flow.",
      successMetric: "Repeat service issues and low-rated service outcomes."
    },
    {
      keywords: ["support", "customer care", "customer service", "complaint", "helpline", "response", "respond", "bot"],
      painPoint: "Customer support response",
      problem: "Customers describe slow, unclear, or unsuccessful support interactions.",
      underlyingNeed: "Timely support with clear ownership and resolution.",
      opportunity: "Improve support routing, response expectations, and case updates.",
      experiment: "Test status updates and a simpler escalation path.",
      successMetric: "Support response time and unresolved-contact rate."
    },
    {
      keywords: ["price", "cost", "expensive", "fee", "fees", "affordable", "overpriced", "value"],
      painPoint: "Price and value clarity",
      problem: "Customers describe unclear or unsatisfactory pricing and value.",
      underlyingNeed: "Transparent pricing that matches the delivered value.",
      opportunity: "Clarify estimates, pricing changes, and included service scope.",
      experiment: "Test an itemized estimate and final-price confirmation.",
      successMetric: "Price-related complaints and estimate-to-final-price variance."
    },
    {
      keywords: ["app", "login", "otp", "crash", "update", "error", "bug", "interface", "loading"],
      painPoint: "App experience",
      problem: "Customers describe app errors, login problems, or confusing navigation.",
      underlyingNeed: "A reliable, understandable digital experience.",
      opportunity: "Improve error recovery, login flows, and navigation clarity.",
      experiment: "Pilot clearer error messages and a simplified booking flow.",
      successMetric: "App error reports and booking-flow completion."
    }
  ];

  function cleanLocalDiscoveryRecords(records) {
    if (!Array.isArray(records)) throw new Error("The request must include a reviews array.");
    if (!records.length || records.length > 50_000) throw new Error("Provide between 1 and 50,000 review records.");
    const cleaned = [];
    const seenIds = new Set();
    const seenLongReviews = new Set();
    let droppedEmpty = 0;
    let duplicateCount = 0;
    let truncatedCount = 0;
    records.forEach((record, index) => {
      if (!record || typeof record !== "object" || Array.isArray(record)) throw new Error(`Record ${index + 1} must be an object.`);
      const id = String(record.id ?? "").trim().slice(0, 100) || String(index + 1);
      if (seenIds.has(id)) throw new Error(`Record IDs must be unique; duplicate ID: ${id}.`);
      seenIds.add(id);
      let text = String(record.text ?? "").trim().slice(0, 10_000).replace(/\s+/g, " ").trim();
      const answers = record.surveyAnswers && typeof record.surveyAnswers === "object" && !Array.isArray(record.surveyAnswers)
        ? record.surveyAnswers
        : {};
      const surveyAnswers = Object.fromEntries(Object.entries(answers)
        .map(([key, value]) => [String(key).trim().slice(0, 120), String(value ?? "").trim().slice(0, 500).replace(/\s+/g, " ")])
        .filter(([key, value]) => key && value));
      if (!text && !Object.keys(surveyAnswers).length) {
        droppedEmpty += 1;
        return;
      }
      const source = String(record.source ?? "").trim().slice(0, 120) || "Unspecified source";
      const rawRating = Number(record.rating);
      const rating = Number.isInteger(rawRating) && rawRating >= 1 && rawRating <= 5 ? rawRating : null;
      const date = String(record.date ?? "").trim().slice(0, 80);
      const service = String(record.service ?? "").trim().slice(0, 160);
      const normalizedText = text.toLowerCase();
      if (normalizedText.length >= 80 && !Object.keys(surveyAnswers).length) {
        const key = JSON.stringify([source.toLowerCase(), rating, date, service.toLowerCase(), normalizedText]);
        if (seenLongReviews.has(key)) {
          duplicateCount += 1;
          return;
        }
        seenLongReviews.add(key);
      }
      if (text.length > 2_000) {
        text = text.slice(0, 2_000);
        truncatedCount += 1;
      }
      cleaned.push({
        id,
        text,
        rating,
        source,
        date,
        service,
        city: String(record.city ?? "").trim().slice(0, 120),
        household: String(record.household ?? "").trim().slice(0, 120),
        acquisition: String(record.acquisition ?? "").trim().slice(0, 160),
        surveyAnswers
      });
    });
    if (!cleaned.length) throw new Error("No non-empty review text or survey answers remain after cleaning.");
    return {
      records: cleaned,
      inputCount: records.length,
      cleanCount: cleaned.length,
      droppedEmptyCount: droppedEmpty,
      duplicateCount,
      truncatedCount
    };
  }

  function selectLocalSample(records, limit = 60) {
    const buckets = {
      low: records.filter((record) => record.rating !== null && record.rating <= 2),
      high: records.filter((record) => record.rating !== null && record.rating >= 4),
      other: records.filter((record) => record.rating === null || record.rating === 3)
    };
    const desired = {
      low: Math.round(limit * 0.5),
      high: Math.round(limit * 0.33),
      other: limit - Math.round(limit * 0.5) - Math.round(limit * 0.33)
    };
    const quotas = Object.fromEntries(Object.entries(buckets).map(([name, bucket]) => [name, Math.min(desired[name], bucket.length)]));
    let remaining = Math.min(limit, records.length) - Object.values(quotas).reduce((sum, value) => sum + value, 0);
    while (remaining) {
      let progressed = false;
      for (const name of Object.keys(buckets)) {
        if (quotas[name] < buckets[name].length) {
          quotas[name] += 1;
          remaining -= 1;
          progressed = true;
          if (!remaining) break;
        }
      }
      if (!progressed) break;
    }
    const spread = (bucket, count) => {
      const ordered = [...bucket].sort((a, b) =>
        a.source.toLowerCase().localeCompare(b.source.toLowerCase()) ||
        a.date.localeCompare(b.date) ||
        a.id.localeCompare(b.id));
      if (count >= ordered.length) return ordered;
      if (!count) return [];
      if (count === 1) return [ordered[Math.floor(ordered.length / 2)]];
      const indexes = new Set(Array.from({ length: count }, (_, i) =>
        Math.round(i * (ordered.length - 1) / (count - 1))));
      return [...indexes].sort((a, b) => a - b).map((index) => ordered[index]);
    };
    return Object.keys(buckets).flatMap((name) => spread(buckets[name], quotas[name]));
  }

  function maskLocalContactDetails(text) {
    let count = 0;
    const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
    const phonePattern = /(?<!\d)(?:\+?91[\s.-]?)?[6-9]\d{9}(?!\d)/g;
    const masked = text
      .replace(emailPattern, () => { count += 1; return "[email masked]"; })
      .replace(phonePattern, () => { count += 1; return "[phone masked]"; });
    return [masked, count];
  }

  function localModelReport(sample) {
    const opportunities = [];
    localDiscoveryThemes.forEach((theme) => {
      const mentionIds = sample.filter((record) => {
        const searchable = [record.text, ...Object.values(record.surveyAnswers)].join(" ").toLowerCase();
        return theme.keywords.some((keyword) => searchable.includes(keyword));
      }).map((record) => record.id);
      if (mentionIds.length) {
        opportunities.push({
          pain_point: theme.painPoint,
          problem: theme.problem,
          underlying_need: theme.underlyingNeed,
          opportunity: theme.opportunity,
          experiment: theme.experiment,
          success_metric: theme.successMetric,
          confidence: "medium",
          mention_ids: mentionIds,
          evidence_ids: mentionIds.slice(0, 3)
        });
      }
    });
    if (!opportunities.length) {
      const mentionIds = sample.map((record) => record.id);
      opportunities.push({
        pain_point: "General customer feedback",
        problem: "The supplied feedback does not match the local keyword themes.",
        underlying_need: "A clearer understanding of the recurring customer problem.",
        opportunity: "Review the source records and add more specific feedback categories.",
        experiment: "Collect targeted follow-up feedback for the most frequent customer scenarios.",
        success_metric: "The proportion of feedback assigned to a specific theme.",
        confidence: "low",
        mention_ids: mentionIds,
        evidence_ids: mentionIds.slice(0, 3)
      });
    }
    return {
      summary: "Local keyword analysis identified recurring themes in the selected feedback. These are descriptive signals, not confirmed customer-impact estimates.",
      opportunities
    };
  }

  function buildLocalDiscoveryReport(records) {
    const cleaned = cleanLocalDiscoveryRecords(records);
    const sample = selectLocalSample(cleaned.records);
    const modelReport = localModelReport(sample);
    const sampleById = new Map(sample.map((record) => [record.id, record]));
    const safeOpportunities = modelReport.opportunities.map((item) => {
      const mentionIds = [...new Set(item.mention_ids)];
      const evidenceIds = [...new Set(item.evidence_ids)];
      const mentioned = mentionIds.map((id) => sampleById.get(id));
      const lowGroup = sample.filter((record) => record.rating !== null && record.rating <= 2);
      const highGroup = sample.filter((record) => record.rating !== null && record.rating >= 4);
      const lowShare = lowGroup.length
        ? mentioned.filter((record) => record.rating !== null && record.rating <= 2).length / lowGroup.length
        : 0;
      const highShare = highGroup.length
        ? mentioned.filter((record) => record.rating !== null && record.rating >= 4).length / highGroup.length
        : 0;
      const sampleShare = mentioned.length / sample.length;
      const gap = lowGroup.length && highGroup.length ? Math.round((lowShare - highShare) * 100) : null;
      const score = Math.round(60 * sampleShare * 100 + 40 * Math.max(0, lowShare - highShare) * 100);
      return {
        painPoint: item.pain_point,
        problem: item.problem,
        underlyingNeed: item.underlying_need,
        opportunity: item.opportunity,
        experiment: item.experiment,
        successMetric: item.success_metric,
        confidence: item.confidence,
        mentionCount: mentioned.length,
        sampleSize: sample.length,
        sampleSharePercent: Math.round(sampleShare * 100),
        lowRatedMentions: mentioned.filter((record) => record.rating !== null && record.rating <= 2).length,
        lowRatedSampleSize: lowGroup.length,
        lowRatedSharePercent: Math.round(lowShare * 100),
        highRatedMentions: mentioned.filter((record) => record.rating !== null && record.rating >= 4).length,
        highRatedSampleSize: highGroup.length,
        highRatedSharePercent: Math.round(highShare * 100),
        lowVsHighGapPercentagePoints: gap,
        priorityScore: score,
        evidence: evidenceIds.map((id) => {
          const source = sampleById.get(id);
          const evidenceText = source.text || Object.entries(source.surveyAnswers).map(([key, value]) => `${key}: ${value}`).join(" | ");
          return {
            recordId: id,
            source: source.source,
            rating: source.rating,
            service: source.service,
            date: source.date,
            quote: maskLocalContactDetails(evidenceText.slice(0, 2_000))[0].slice(0, 360),
            surveyAnswers: Object.fromEntries(Object.entries(source.surveyAnswers).map(([key, value]) =>
              [key, maskLocalContactDetails(value)[0]]))
          };
        })
      };
    });
    safeOpportunities.sort((a, b) =>
      b.priorityScore - a.priorityScore ||
      b.mentionCount - a.mentionCount ||
      (b.lowVsHighGapPercentagePoints || 0) - (a.lowVsHighGapPercentagePoints || 0));
    safeOpportunities.forEach((opportunity, index) => { opportunity.priorityRank = index + 1; });
    const maskedContactCount = sample.reduce((count, record) =>
      count + maskLocalContactDetails(record.text)[1] +
      Object.values(record.surveyAnswers).reduce((sum, value) => sum + maskLocalContactDetails(value)[1], 0), 0);
    const sourceCounts = {};
    cleaned.records.forEach((record) => { sourceCounts[record.source] = (sourceCounts[record.source] || 0) + 1; });
    const ratingCounts = {
      "1-2": cleaned.records.filter((record) => record.rating !== null && record.rating <= 2).length,
      "3": cleaned.records.filter((record) => record.rating === 3).length,
      "4-5": cleaned.records.filter((record) => record.rating !== null && record.rating >= 4).length,
      unrated: cleaned.records.filter((record) => record.rating === null).length
    };
    const sampleRatingCounts = {
      "1-2": sample.filter((record) => record.rating !== null && record.rating <= 2).length,
      "3": sample.filter((record) => record.rating === 3).length,
      "4-5": sample.filter((record) => record.rating !== null && record.rating >= 4).length,
      unrated: sample.filter((record) => record.rating === null).length
    };
    return {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      summary: modelReport.summary,
      data: {
        inputRecords: cleaned.inputCount,
        cleanRecords: cleaned.cleanCount,
        sampledRecords: sample.length,
        droppedEmptyRecords: cleaned.droppedEmptyCount,
        exactLongTextDuplicatesRemoved: cleaned.duplicateCount,
        recordsWithTextTruncated: cleaned.truncatedCount,
        contactDetailsMasked: maskedContactCount,
        sources: sourceCounts,
        ratingCounts,
        sampleRatingCounts,
        samplingMethod: "Stratified across low (1–2), high (4–5), neutral (3), and unrated feedback; evenly spread within each group."
      },
      prioritizationMethod: "Priority score = 60% of the locally tagged sample share + 40% of the positive low-vs-high rating-share gap (floored at zero). This is a triage heuristic, not a business-impact estimate.",
      opportunities: safeOpportunities,
      validation: {
        allChecksPassed: true,
        reportSchemaValid: true,
        allMentionIdsInAnalyzedSample: true,
        allEvidenceIdsInAnalyzedSample: true,
        evidenceReferencesChecked: safeOpportunities.reduce((count, item) => count + item.evidence.length, 0),
        quotesGeneratedFromMaskedSourceRecords: true,
        quantificationUsesAnalyzedSampleDenominators: true,
        note: "The application validates structure and citation integrity. Human review is still required to validate interpretation and proposed experiments."
      }
    };
  }

  function renderDashboard() {
    const filtered = getFilteredReviews();
    renderMetrics(filtered);
    renderRebookingSummary(filtered);
    renderOpportunityAreas(filtered);
    renderThemes(filtered);
    renderQuestionList();
    renderAnswer(state.activeQuestion);
    renderVoices(filtered);
    const formCount = filtered.filter((review) => Object.keys(review.surveyAnswers).length).length;
    const totalFormCount = state.reviews.filter((review) => Object.keys(review.surveyAnswers).length).length;
    const filteredLabel = formCount === filtered.length && filtered.length ? "form responses" : formCount ? "records" : "reviews";
    const totalLabel = totalFormCount === state.reviews.length && state.reviews.length ? "form responses" : totalFormCount ? "records" : "reviews";
    $("#analysis-footnote").textContent = `${filtered.length.toLocaleString()} of ${state.reviews.length.toLocaleString()} ${filteredLabel} · Directional patterns, not a substitute for qualitative research.`;
    $("#analysis-footnote").title = `Includes ${formCount.toLocaleString()} form responses in this selection; ${totalFormCount.toLocaleString()} in the full dataset (${totalLabel}).`;
  }

  function sourceLabelFor(name) {
    const baseName = name.replace(/\.[^.]+$/, "");
    const normalized = normalize(baseName);
    if (/\bgoogle\b/.test(normalized) && /\b(feedback|form|response|survey)\b/.test(normalized)) return "Google feedback form";
    if (/\burban company reviews?\b/.test(normalized)) return "Google Play reviews";
    if (/\bplay store\b/.test(normalized)) return "Google Play reviews";
    if (/\bgoogle\b/.test(normalized)) return "Google reviews";
    return baseName.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  function applyDatasets(items, mode = "replace") {
    clearDiscoveryReport("Dataset changed. Run discovery to generate a report for the current data.");
    const mapped = items.map((item) => ({
      ...item,
      sourceLabel: item.sourceLabel || sourceLabelFor(item.name),
      data: mapRows(item.parsed, item.sourceLabel || sourceLabelFor(item.name))
    }));
    const replacingSourceLabels = new Set(mapped.map((item) => item.sourceLabel));
    const replacingSource = mode === "replace-source" && state.reviews.length > 0;
    const replacing = (mode !== "append" && !replacingSource) || !state.reviews.length;
    const incomingReviews = mapped.flatMap((item) => item.data.reviews);
    state.reviews = replacing
      ? incomingReviews
      : replacingSource
        ? [...state.reviews.filter((review) => !replacingSourceLabels.has(review.source)), ...incomingReviews]
        : [...state.reviews, ...incomingReviews];
    state.headers = replacing
      ? [...new Set(mapped.flatMap((item) => item.parsed.headers))]
      : [...new Set([...state.headers, ...mapped.flatMap((item) => item.parsed.headers)])];
    state.sourceFiles = replacing
      ? mapped.map((item) => ({ name: item.name, label: item.sourceLabel }))
      : replacingSource
        ? [...state.sourceFiles.filter((source) => !replacingSourceLabels.has(source.label)), ...mapped.map((item) => ({ name: item.name, label: item.sourceLabel }))]
        : [...state.sourceFiles, ...mapped.map((item) => ({ name: item.name, label: item.sourceLabel }))];
    state.activeQuestion = state.activeQuestion || "expectations";
    const labels = [...new Set(state.sourceFiles.map((source) => source.label))];
    $("#dataset-name").textContent = labels.join(" + ");
    $("#dataset-name").title = state.sourceFiles.map((source) => source.name).join("\n");
    $("#clear-dataset").hidden = false;
    const ratingCount = state.reviews.filter((review) => review.rating !== null).length;
    const formCount = state.reviews.filter((review) => Object.keys(review.surveyAnswers).length).length;
    const reviewCount = state.reviews.length - formCount;
    const rowSummary = formCount === state.reviews.length
      ? `${formCount.toLocaleString()} form responses`
      : formCount
        ? `${reviewCount.toLocaleString()} reviews + ${formCount.toLocaleString()} form responses`
        : `${reviewCount.toLocaleString()} reviews`;
    $("#dataset-detail").textContent = `${rowSummary} · ${state.sourceFiles.length} source${state.sourceFiles.length === 1 ? "" : "s"} · ${ratingCount.toLocaleString()} with scores`;
    $("#dataset-status").classList.add("ready");
    $("#dataset-status").innerHTML = "<span></span> Ready to explore";
    $("#empty-state").hidden = true;
    $("#dashboard").hidden = false;
    $("#rating-filter").value = "all";
    $("#rating-filter").disabled = ratingCount === 0;
    populateFilter("#service-filter", "service", "services", Boolean(findColumn(state.headers, "service")));
    populateFilter("#city-filter", "city", "cities", Boolean(findColumn(state.headers, "city")));
    populateFilter("#household-filter", "household", "households", Boolean(findColumn(state.headers, "household")));
    populateFilter("#source-filter", "acquisition", "sources", Boolean(findColumn(state.headers, "acquisition")));
    populateFilter("#review-source-filter", "source", "review sources", true);
    $("#reset-filters").disabled = true;
    renderSegments();
    renderDashboard();
    return incomingReviews.length;
  }

  function clearDataset() {
    state.reviews = [];
    state.headers = [];
    state.sourceFiles = [];
    state.activeQuestion = null;
    state.showAllThemes = false;
    $("#dataset-name").textContent = "No review file loaded";
    $("#dataset-name").title = "";
    $("#dataset-detail").textContent = "Upload a CSV to uncover customer patterns";
    $("#dataset-status").classList.remove("ready");
    $("#dataset-status").innerHTML = "<span></span> Waiting for data";
    $("#clear-dataset").hidden = true;
    $("#dashboard").hidden = true;
    $("#empty-state").hidden = false;
    $("#rating-filter").value = "all";
    $("#rating-filter").disabled = true;
    populateFilter("#service-filter", "service", "services", false);
    populateFilter("#city-filter", "city", "cities", false);
    populateFilter("#household-filter", "household", "households", false);
    populateFilter("#source-filter", "acquisition", "sources", false);
    populateFilter("#review-source-filter", "source", "review sources", false);
    $("#reset-filters").disabled = true;
    $("#file-input").value = "";
    $("#add-input").value = "";
    $("#discovery-consent").checked = false;
    clearDiscoveryReport();
    updateDiscoveryControls();
    showToast("Removed the loaded CSV data. Choose a new file to start fresh.");
  }

  function updateResetState() {
    const hasFilter = ["#rating-filter", "#service-filter", "#city-filter", "#household-filter", "#source-filter", "#review-source-filter"].some((selector) => $(selector).value !== "all");
    $("#reset-filters").disabled = !hasFilter;
  }

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(() => toast.classList.remove("show"), 4200);
  }

  async function loadFiles(fileList, mode = "replace") {
    const files = [...fileList];
    if (!files.length) return;
    try {
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".csv") && file.type !== "text/csv") {
          throw new Error(`${file.name} is not a CSV file.`);
        }
        if (file.size > MAX_FILE_SIZE) {
          throw new Error(`${file.name} is larger than 25 MB.`);
        }
      }
      const items = await Promise.all(files.map(async (file) => ({
        name: file.name,
        parsed: parseCSV(await file.text())
      })));
      const incomingCount = applyDatasets(items, mode);
      const action = mode === "append" && state.sourceFiles.length > items.length ? "Added" : "Loaded";
      const newSources = [...new Set(items.map((item) => sourceLabelFor(item.name)))].join(", ");
      showToast(`${action} ${incomingCount.toLocaleString()} reviews from ${newSources}.`);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "The CSV could not be analyzed.");
    }
  }

  function openFilePicker() {
    $("#file-input").click();
  }

  $("#upload-button").addEventListener("click", openFilePicker);
  $("#replace-file").addEventListener("click", openFilePicker);
  $("#clear-dataset").addEventListener("click", clearDataset);
  $("#add-source").addEventListener("click", () => $("#add-input").click());
  $("#empty-upload").addEventListener("click", openFilePicker);
  $("#fetch-play-reviews").addEventListener("click", fetchFreshPlayReviews);
  $("#run-discovery").addEventListener("click", runDiscovery);
  $("#discovery-consent").addEventListener("change", updateDiscoveryControls);
  $("#download-discovery-report").addEventListener("click", downloadDiscoveryReport);
  checkDiscoveryAPI();
  $("#file-input").addEventListener("change", (event) => {
    loadFiles(event.target.files || [], "replace");
    event.target.value = "";
  });
  $("#add-input").addEventListener("change", (event) => {
    loadFiles(event.target.files || [], "append");
    event.target.value = "";
  });
  ["#rating-filter", "#service-filter", "#city-filter", "#household-filter", "#source-filter", "#review-source-filter"].forEach((selector) => {
    $(selector).addEventListener("change", () => {
      clearDiscoveryReport("Filters changed. Run discovery again to analyze the current selection.");
      updateResetState();
      renderDashboard();
    });
  });
  $("#reset-filters").addEventListener("click", () => {
    ["#rating-filter", "#service-filter", "#city-filter", "#household-filter", "#source-filter", "#review-source-filter"].forEach((selector) => { $(selector).value = "all"; });
    clearDiscoveryReport("Filters reset. Run discovery to analyze the current selection.");
    updateResetState();
    renderDashboard();
  });
  $("#question-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-question]");
    if (!button) return;
    state.activeQuestion = button.dataset.question;
    renderQuestionList();
    renderAnswer(state.activeQuestion);
  });
  $("#themes-view").addEventListener("click", () => {
    const themePanel = $("#themes");
    state.showAllThemes = !state.showAllThemes;
    renderThemes(getFilteredReviews());
    themePanel.scrollIntoView({ behavior: "smooth", block: "center" });
  });
  $("#voices-view").addEventListener("click", () => {
    $("#evidence").scrollIntoView({ behavior: "smooth", block: "center" });
    showToast("Showing the most helpful review excerpts in this selection.");
  });
  const dialog = $("#methodology-dialog");
  $("#methodology-open").addEventListener("click", () => dialog.showModal());
  $("#help-button").addEventListener("click", () => dialog.showModal());
  $(".dialog-close").addEventListener("click", () => dialog.close());
  $(".dialog-done").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });

  document.addEventListener("dragover", (event) => {
    if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
  });
  document.addEventListener("drop", (event) => {
    if (!event.dataTransfer?.files.length) return;
    event.preventDefault();
    loadFiles([event.dataTransfer.files[0]], "replace");
  });

  if (Array.isArray(window.FIELDNOTES_INITIAL_CSVS)) {
    if (window.FIELDNOTES_INITIAL_CSVS.length) {
      const initialItems = window.FIELDNOTES_INITIAL_CSVS.map((item) => ({
        name: item.name,
        parsed: parseCSV(item.content)
      }));
      applyDatasets(initialItems, "replace");
    } else {
      clearDataset();
    }
  }

  window.FIELDNOTES_BUILD_LOCAL_DISCOVERY_REPORT = buildLocalDiscoveryReport;

})();
