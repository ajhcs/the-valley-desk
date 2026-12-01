import type { RegionalProfile } from "./regional-data-contract";

/** A short, runnable way to load a dataset's in-region rows, per language. */
export type UseSnippet = { language: "Shell" | "Python" | "R"; code: string };

const quote = (url: string) => JSON.stringify(url);

/**
 * Snippets for the profiled in-region query. They load the rows into a table and nothing more,
 * so the reader sees how each publisher API is shaped. Census queries need the reader's own key.
 */
export function useSnippets(profile: RegionalProfile): UseSnippet[] {
  const urls = profile.queries ?? [];
  if (!urls.length || profile.platform === "document") return [];
  const url = urls[0]!;
  switch (profile.platform) {
    case "socrata":
      return [
        { language: "Shell", code: `curl -s ${quote(url)}` },
        { language: "Python", code: `import pandas as pd\ndf = pd.read_json(${quote(url)})` },
        { language: "R", code: `df <- jsonlite::fromJSON(${quote(url)})` },
      ];
    case "arcgis":
      return [
        { language: "Shell", code: `curl -s ${quote(url)}` },
        { language: "Python", code: `import pandas as pd, requests\nfeatures = requests.get(${quote(url)}).json()["features"]\ndf = pd.DataFrame([f["attributes"] for f in features])` },
        { language: "R", code: `df <- jsonlite::fromJSON(${quote(url)})$features$attributes` },
      ];
    case "carto":
      return [
        { language: "Shell", code: `curl -s ${quote(url)}` },
        { language: "Python", code: `import pandas as pd, requests\ndf = pd.DataFrame(requests.get(${quote(url)}).json()["rows"])` },
        { language: "R", code: `df <- jsonlite::fromJSON(${quote(url)})$rows` },
      ];
    case "ckan":
      return [
        { language: "Shell", code: `curl -s ${quote(url)}` },
        { language: "Python", code: `import pandas as pd, requests\ndf = pd.DataFrame(requests.get(${quote(url)}).json()["result"]["records"])` },
        { language: "R", code: `df <- jsonlite::fromJSON(${quote(url)})$result$records` },
      ];
    case "census": {
      const keyed = urls.map((u) => u + "&key=YOUR_KEY");
      return [
        { language: "Shell", code: keyed.map((u) => `curl -s ${quote(u)}`).join("\n") },
        {
          language: "Python",
          code: `import pandas as pd, requests\nurls = [\n${keyed.map((u) => `    ${quote(u)},`).join("\n")}\n]\nframes = []\nfor url in urls:\n    rows = requests.get(url).json()\n    frames.append(pd.DataFrame(rows[1:], columns=rows[0]))\ndf = pd.concat(frames)`,
        },
        {
          language: "R",
          code: `urls <- c(\n${keyed.map((u) => `  ${quote(u)}`).join(",\n")}\n)\ndf <- do.call(rbind, lapply(urls, function(url) {\n  m <- jsonlite::fromJSON(url)\n  setNames(as.data.frame(m[-1, , drop = FALSE]), m[1, ])\n}))`,
        },
      ];
    }
    case "csv": {
      const skip = profile.csv_skip ?? 0;
      return [
        { language: "Shell", code: `curl -sO ${quote(url)}` },
        { language: "Python", code: `import pandas as pd\ndf = pd.read_csv(${quote(url)}${skip ? `, skiprows=[${Array.from({ length: skip }, (_, i) => i + 1).join(", ")}]` : ""}, dtype=str)` },
        { language: "R", code: `df <- read.csv(${quote(url)}, check.names = FALSE, colClasses = "character")${skip ? `[-seq_len(${skip}), ]` : ""}` },
      ];
    }
    default:
      return [{ language: "Shell", code: `curl -s ${quote(url)}` }];
  }
}

/** A plain note on paging when the in-region rows exceed what one request returns. */
export function pagingNote(profile: RegionalProfile): string | null {
  const rows = profile.regional_row_count ?? 0;
  if (profile.platform === "arcgis" && rows > 1000)
    return `ArcGIS servers return a limited number of rows per request, often 1,000 or 2,000. Add &resultOffset=1000, then 2000 and so on, until all ${rows.toLocaleString("en-US")} rows are read.`;
  if (profile.platform === "socrata" && rows > 50000)
    return `The query returns up to 50,000 rows. Add &$offset=50000 to read the rest of the ${rows.toLocaleString("en-US")} rows.`;
  if (profile.platform === "ckan" && rows > 32000)
    return `The query returns up to 32,000 rows. Add &offset=32000 to read the rest.`;
  return null;
}
