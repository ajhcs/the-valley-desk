# Read the frozen source independently. Projection rows retain source order and raw measure names.
options(warn = 2)
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 2L)
read_table <- function(path, columns) {
  x <- read.csv(path, colClasses = "character", row.names = NULL, check.names = FALSE,
                encoding = "UTF-8", na.strings = character(), fill = FALSE, blank.lines.skip = FALSE)
  stopifnot(identical(names(x), columns), nrow(x) > 0L, !anyNA(x))
  x
}
d <- read_table(args[1L], c("geo_type", "geo_code", "geo_name", "county_fips", "measure", "measure_label",
                            "unit", "topic", "period", "sex", "race", "age", "other", "value", "low", "high", "status"))
key <- c("measure", "geo_type", "geo_code", "period")
numbers <- c("value", "low", "high")
p <- read_table(args[2L], c(key, numbers, "suppressed"))
stopifnot(nrow(d) == nrow(p))
for (field in key) stopifnot(all(nzchar(d[[field]])), identical(d[[field]], p[[field]]))
stopifnot(all(d$status %in% c("reported", "missing", "suppressed")),
          identical(p$suppressed, ifelse(d$status == "suppressed", "1", "0")),
          all((d$status == "reported") == (nzchar(d$value) | nzchar(d$low))),
          all(d$status == "reported" | !nzchar(d$high)))

# A blank is distinct from zero. Reject malformed and nonfinite values on either side.
numeric_cells <- function(x) {
  used <- nzchar(x)
  stopifnot(all(grepl("^[+-]?([0-9]+[.]?[0-9]*|[.][0-9]+)([Ee][+-]?[0-9]+)?$", unique(x[used]))))
  x[!used] <- NA_character_
  values <- as.numeric(x)
  stopifnot(all(is.finite(values[used])))
  values
}
for (field in numbers) {
  d[[field]] <- numeric_cells(d[[field]])
  stopifnot(identical(d[[field]], numeric_cells(p[[field]])))
}

# Census low and high are estimate +/- MOE. Keep negative bounds and missing MOEs.
# The table builder writes at most four decimal places.
acs <- function(x, table) {
  used <- !is.na(x$low)
  stopifnot(identical(used, !is.na(x$high)), all(x$status != "reported" | !is.na(x$value)),
            all(x$low[used] <= x$value[used]), all(x$value[used] <= x$high[used]),
            all(round(x$low[used]*1e4) + round(x$high[used]*1e4) == 2*round(x$value[used]*1e4)))
  checks <- sum(used)
  if (!table %in% c("acs-2024-poverty", "acs-2024-health-insurance")) return(checks)

  # Within a single geography and period, sum people across disjoint groups. Never add MOEs.
  if (table == "acs-2024-poverty") {
    lines <- sprintf("b17001-%03d", 1:59)
    groups <- list(c(1,2,31), c(2,3,17), c(31,32,46), 3:16, 17:30, 32:45, 46:59)
  } else {
    lines <- sprintf("b27010-%03d", 1:66)
    groups <- list(c(1,2,18,34,51), c(2,3,10,17), c(18,19,26,33), c(34,35,42,50),
                   c(51,52,58,66), 3:9, 10:16, 19:25, 26:32, 35:41, 42:49, 52:57, 58:65)
  }
  id <- paste(x$geo_type, x$geo_code, x$period, sep = "/")
  keys <- unique(id)
  stopifnot(length(keys)*length(lines) == nrow(x), all(x$measure %in% lines),
            all(x$value >= 0 & x$value == trunc(x$value)), all(used),
            all(x$period[x$geo_type == "tract-2010"] == "2015-2019"),
            all(x$period[x$geo_type == "tract"] == "2020-2024"))
  counts <- matrix(NA_real_, length(keys), length(lines))
  counts[cbind(match(id, keys), match(x$measure, lines))] <- x$value
  stopifnot(!anyNA(counts))
  for (g in groups) stopifnot(all(counts[,g[1L]] == rowSums(counts[,g[-1L],drop = FALSE])))
  checks + length(keys)*length(groups)
}

# Use the published all-births denominator, including births of unknown age.
births <- function(x) {
  x <- x[x$sex == "" & x$age == "" & x$race == "", ]
  id <- paste(x$geo_type, x$geo_code, x$period, sep = "/")
  series <- function(measure, required = TRUE) {
    i <- x$measure == measure
    stopifnot(!required || any(i), !anyDuplicated(id[i]), !anyNA(x$value[i]))
    setNames(x$value[i], id[i])
  }
  den <- series("births")
  stopifnot(all(den >= 0 & den == trunc(den)))
  shares <- c("births-low-weight" = "low-birth-weight-percent",
              "births-prenatal-first-trimester" = "prenatal-first-trimester-percent")
  checks <- 0L
  for (name in names(shares)) {
    num <- series(name)
    total <- den[names(num)]
    pct <- series(shares[[name]], required = FALSE)
    publish <- total >= 30
    stopifnot(all(num == trunc(num) & num >= 0 & num <= total), setequal(names(pct), names(num)[publish]),
              all(pct[names(num)[publish]] == as.numeric(sprintf("%.1f", 100*num[publish]/total[publish]))))
    checks <- checks + length(num)
  }
  checks
}

# The report number, not the facility, distinguishes filings. Both endpoints count.
cost_reports <- function(x) {
  stopifnot(all(x$geo_type == "facility"), all(grepl("^report [0-9]+( · |$)", x$other)))
  id <- sub(" .*", "", sub("^report ", "", x$other))
  keys <- unique(id)
  stopifnot(all(table(id) == 20L))
  rows <- function(measure) {
    i <- which(x$measure == measure)
    stopifnot(length(i) == length(keys), !anyDuplicated(id[i]))
    i[match(keys, id[i])]
  }
  days <- rows("days-covered")
  period <- x$period[days]
  report <- match(id, keys)
  stopifnot(all(x$period == period[report]), all(x$geo_code == x$geo_code[days][report]),
            all(grepl("^[0-9]{4}-[0-9]{2}-[0-9]{2}/[0-9]{4}-[0-9]{2}-[0-9]{2}$", period)),
            all(x$value[days] > 0),
            all(x$value[days] == 1 + as.numeric(as.Date(substr(period, 12, 21)) - as.Date(substr(period, 1, 10)))))
  revenue <- x$value[rows("net-patient-revenue")]
  income <- x$value[rows("net-income-all-sources")]
  other <- x$value[rows("other-income")]
  margin <- x$value[rows("total-margin")]
  base <- revenue + ifelse(is.na(other), 0, other)
  eligible <- !is.na(income) & !is.na(revenue) & base > 0
  # The builder rounds the binary quotient to two decimal places. R's round()
  # and Python's round() differ at some decimal half steps (e.g. 463/20000).
  stopifnot(identical(!is.na(margin), eligible),
            all(margin[eligible] == as.numeric(sprintf("%.2f", 100*income[eligible]/base[eligible]))))
  2L*length(keys)
}

table_name <- sub("[.]csv[.]gz$", "", basename(args[1L]))
checks <- if (startsWith(table_name, "acs-")) acs(d, table_name) else switch(table_name,
  "pa-vitals-births-deaths" = births(d), "cms-hospital-cost-report-history" = cost_reports(d), 0L)
cat(sprintf("verified %d %d %d %d\n", nrow(d), sum(d$status == "suppressed"), sum(!is.na(d$value)), checks))
