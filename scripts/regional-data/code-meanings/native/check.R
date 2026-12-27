# Check every county selection independently of the native median implementation.
# The input mapping defines membership. Each eligible ratio line counts once.
options(warn = 2)
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 1L)
read_table <- function(name, columns) {
  x <- read.csv(file.path(args[1L], name), colClasses = "character", row.names = NULL,
                check.names = FALSE, na.strings = character(), fill = FALSE, blank.lines.skip = FALSE)
  stopifnot(identical(names(x), strsplit(columns, ",", fixed = TRUE)[[1L]]), !anyNA(x))
  x
}
lines <- read_table("lines.csv", "drug,file,kind,plan_type,plan_group,amounts,min_ratio,median_ratio,max_ratio")
groups <- read_table("groups.csv", "id,drug,file,publisher")
reported <- read_table("medians.csv", "id,publishers,median")

# Avoid converting codes and file identifiers with leading zeroes to numbers.
for (x in list(lines, groups)) {
  stopifnot(all(nzchar(x$drug)), all(nzchar(x$file)), !any(grepl("[[:space:]]", c(x$drug, x$file))))
}
stopifnot(nrow(reported) > 0L, !anyDuplicated(reported$id), all(groups$id %in% reported$id),
          !anyDuplicated(groups[c("id", "file")]), all(groups$drug == groups$drug[match(groups$id, groups$id)]),
          all(grepl("^(0|[1-9][0-9]*)$", c(reported$id, groups$publisher, reported$publishers))))
plan <- c(other = "commercial_other", medicare = "medicare", medicaid = "medicaid", unknown = "unknown",
          self_pay = "self_pay_supplemental", supplement = "self_pay_supplemental", military = "self_pay_supplemental")
contract <- lines$kind == "negotiated"
stopifnot(all(lines$kind %in% c("negotiated", "cash", "gross")),
          all(lines$plan_group[contract] == plan[lines$plan_type[contract]]),
          all(lines$plan_group[!contract] == ""), all(lines$plan_type[!contract] == ""),
          all(grepl("^[1-9][0-9]*$", lines$amounts)))
ticks <- function(x) {
  stopifnot(all(grepl("^(0|[1-9][0-9]*)[.][0-9]{4}$", x)))
  as.integer(sub(".", "", x, fixed = TRUE))
}
value <- ticks(lines$median_ratio)
stopifnot(all(ticks(lines$min_ratio) <= value), all(value <= ticks(lines$max_ratio)))
eligible <- contract & lines$plan_group != "self_pay_supplemental"
ratios <- data.frame(lines[eligible, c("drug", "file"), drop = FALSE], value = value[eligible])
selected <- merge(groups, ratios, by = c("drug", "file"), all.x = TRUE, sort = FALSE)
stopifnot(!anyNA(selected$value))

# Integer ticks and their half-tick midpoints are exact. Round ties to even twice.
center <- function(x) as.integer(round(median(as.numeric(x))))
counts <- integer(nrow(reported))
expected <- rep("", nrow(reported))
position <- match(selected$id, reported$id)
for (rows in split(seq_len(nrow(selected)), position)) {
  i <- position[rows[1L]]
  pubs <- vapply(split(selected$value[rows], selected$publisher[rows]), center, integer(1L))
  counts[i] <- length(pubs)
  if (counts[i] >= 3L) {
    mid <- center(pubs)
    expected[i] <- sprintf("%d.%04d", mid %/% 10000L, mid %% 10000L)
  }
}
bad <- which(reported$publishers != as.character(counts) | reported$median != expected)
if (length(bad)) stop("Publisher count or median mismatch for selection ", reported$id[bad[1L]])
cat("verified", nrow(reported), sum(counts), sum(counts < 3L), "\n")
