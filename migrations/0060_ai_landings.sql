-- Only daily counters. The Worker never populates this table unless explicitly enabled.
CREATE TABLE ai_landings (
  day TEXT NOT NULL,
  provider TEXT NOT NULL CHECK(provider IN ('chatgpt','perplexity','claude','gemini','copilot','grok','deepseek','mistral','other')),
  signal TEXT NOT NULL CHECK(signal IN ('referrer','tag','both','conflict')),
  section TEXT NOT NULL CHECK(section IN ('home','commons','institution','county','topic','publication','study','research','other')),
  activation TEXT NOT NULL CHECK(activation IN ('reported','unknown')),
  arrivals INTEGER NOT NULL CHECK(arrivals > 0),
  PRIMARY KEY (day,provider,signal,section,activation)
) WITHOUT ROWID;
