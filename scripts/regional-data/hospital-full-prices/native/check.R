# Recompute medians from the selected amounts, using integer ticks through the final cent rounding.
dir <- commandArgs(trailingOnly = TRUE)[1]
path <- file.path(dir, "money.tsv")
targets <- file.path(dir, "cells.tsv")
if (file.size(path) == 0L) {
  stopifnot(file.size(targets) == 0L)
  cat("verified 0 0\n")
  quit(status = 0L)
}
read_tsv <- function(name) {
  read.table(name, sep = "\t", quote = "", colClasses = "character", comment.char = "", fill = FALSE)
}
data <- read_tsv(path)
cells <- read_tsv(targets)
stopifnot(ncol(data) == 2, ncol(cells) == 5)
fraction <- sub("^[0-9]+\\.?", "", data[[2]])
scale <- max(2L, nchar(fraction))
stopifnot(scale <= 9, all(grepl("^[0-9]+(\\.[0-9]+)?$", data[[2]])))
digits <- paste0(sub("\\..*$", "", data[[2]]), fraction, strrep("0", scale - nchar(fraction)))
# Every tick and every pairwise sum must be exactly representable in an R double.
stopifnot(max(nchar(digits)) <= 15)
value <- as.numeric(digits)
stopifnot(all(is.finite(value)), all(value > 0))
group <- as.integer(data[[1]]) + 1L
counts <- as.integer(cells[[2]])
stopifnot(all(counts > 0), sum(counts) == length(group),
          identical(group, rep(seq_len(nrow(cells)), times = counts)),
          identical(as.integer(cells[[1]]) + 1L, seq_len(nrow(cells))))
sorted <- value[order(group, value, method = "radix")]
hi <- cumsum(counts)
lo <- hi - counts + 1L
check_cents <- function(x, denominator, expected) {
  unit <- 10^(scale - 2L) * denominator
  whole <- floor(x / unit)
  rem <- x - unit * whole
  stopifnot(all(rem >= 0), all(rem < unit))
  rounded <- whole + (2 * rem > unit | (2 * rem == unit & whole %% 2 == 1L))
  stopifnot(all(grepl("^[0-9]+\\.[0-9][0-9]$", expected)),
            all(rounded == as.numeric(sub("\\.", "", expected))))
}
middle <- (lo + hi) / 2
check_cents(sorted[lo], 1, cells[[3]])
check_cents(sorted[floor(middle)] + sorted[ceiling(middle)], 2, cells[[4]])
check_cents(sorted[hi], 1, cells[[5]])
cat("verified", nrow(cells), length(group), "\n")
