# Rebuild each regional summary from the filing membership and all projected lines.
options(warn = 2)
args <- commandArgs(trailingOnly = TRUE)
stopifnot(length(args) == 1L)
read_table <- function(name, columns) {
  x <- read.csv(file.path(args[1L], name), colClasses = "character", row.names = NULL,
                encoding = "UTF-8", check.names = FALSE, na.strings = character(), fill = FALSE,
                blank.lines.skip = FALSE)
  stopifnot(identical(names(x), strsplit(columns, ",", fixed = TRUE)[[1L]]), !anyNA(x))
  x
}
lines <- read_table("lines.csv", "drug,file,kind,plan_type,median_ratio")
files <- read_table("files.csv", "file,publisher,in_region")
reported <- read_table("summary.csv", "drug,kind,publishers,min_ratio,median_ratio,max_ratio")
ids <- unique(c(lines$drug, lines$file, files$file, reported$drug, reported$kind))
file_id <- match(lines$file, files$file)
contract <- lines$kind == "negotiated"
excluded <- c("self_pay", "supplement", "military")
stopifnot(nrow(lines) > 0L, all(nzchar(ids)), !any(grepl("[\\h\\v]", ids, perl = TRUE)),
          !anyDuplicated(files$file), !anyNA(file_id), all(files$in_region %in% c("0", "1")),
          all(nzchar(files$publisher)), all(trimws(files$publisher, whitespace = "[\\h\\v]") == files$publisher),
          all(lines$kind %in% c("cash", "gross", "negotiated")), all(lines$plan_type[!contract] == ""),
          all(lines$plan_type[contract] %in% c("other", "medicare", "medicaid", "unknown", excluded)))

# Cash, gross and each plan type have their own groups. Eligible contracts also enter the pool.
# Identical projected lines can represent distinct plans. Preserve every occurrence.
inside <- files$in_region[file_id] == "1"
pooled <- which(inside & contract & !lines$plan_type %in% excluded)
rows <- c(which(inside), pooled)
kind <- ifelse(contract, paste0("negotiated_", lines$plan_type), lines$kind)
labels <- c(kind[inside], rep("negotiated", length(pooled)))
keys <- paste(reported$drug, reported$kind, sep = "\r")
group <- match(paste(lines$drug[rows], labels, sep = "\r"), keys)
stopifnot(!anyDuplicated(keys), !anyNA(group), length(unique(group)) == nrow(reported))

# Integer ten-thousandths, half ticks and quarter ticks are exact in double precision.
# Round ties to even only after calculating the regional min, median and max.
ticks <- function(x) {
  stopifnot(all(grepl("^(0|[1-9][0-9]*)[.][0-9]{4}$", unique(x))))
  as.double(as.integer(sub(".", "", x, fixed = TRUE)))
}
center <- function(sorted, first, last) {
  (sorted[(first + last) %/% 2L] + sorted[(first + last + 1L) %/% 2L]) / 2
}
all_values <- ticks(lines$median_ratio)
stopifnot(all(all_values >= ifelse(lines$kind == "gross", 8000, 2500)), all(all_values <= 400000))
value <- all_values[rows]
if (length(rows)) {
  publisher <- match(files$publisher, unique(files$publisher))[file_id[rows]]
  i <- order(group, publisher, value, method = "radix")
  first <- which(c(TRUE, diff(group[i]) != 0 | diff(publisher[i]) != 0))
  medians <- center(value[i], first, c(first[-1L] - 1L, length(i)))
  by_group <- group[i[first]]
  counts <- tabulate(by_group, nrow(reported))
  sorted <- medians[order(by_group, medians, method = "radix")]
  last <- cumsum(counts)
  first <- last - counts + 1L
  stopifnot(identical(reported$publishers, as.character(counts)),
            identical(ticks(reported$min_ratio), round(sorted[first])),
            identical(ticks(reported$median_ratio), round(center(sorted, first, last))),
            identical(ticks(reported$max_ratio), round(sorted[last])))
} else {
  counts <- integer()
}
cat(sprintf("verified %d %d %d\n", nrow(lines), nrow(reported), sum(counts)))
