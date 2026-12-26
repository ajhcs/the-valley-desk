# Derive the Census line numbers independently of the exported identifiers.
raw <- read.delim(gzfile("raw/regional.dat.gz"), sep="|", check.names=FALSE)
data <- read.csv("counties.csv", colClasses=c(county_fips="character"))
stopifnot(nrow(raw)==1458, nrow(data)==135, !anyDuplicated(raw$GEO_ID))
ages <- c("under19", "19-64", "65plus")
for (i in seq_len(nrow(data))) {
  r <- data[i,]
  geo <- paste0("0500000US",r$county_fips)
  cell <- raw[raw$GEO_ID==geo,]
  line <- r$income_line + 1L + 3L*(match(r$age,ages)-1L)
  count <- function(offset,kind) cell[[sprintf("C27016_%s%03d",kind,line+offset)]]
  n <- count(2,"E"); d <- count(0,"E")
  mn <- count(2,"M"); md <- count(0,"M")
  stopifnot(nrow(cell)==1, n==r$uninsured, d==r$population, mn==r$uninsured_moe90,
            md==r$population_moe90, n+count(1,"E")==d, d>0)
  p <- n/d
  delta <- mn^2-(p*md)^2
  moe <- 100*sqrt(if (delta>0 && n<d) delta else mn^2+(p*md)^2)/d
  stopifnot(abs(r$share_pct-100*p)<0.00001, abs(r$share_moe90_pp-moe)<0.00001)
}
stopifnot(all(xtabs(~county_fips+age+income_line,data)==1))
cat("Verified all 135 county combinations, source counts, 90% margins and derived shares.\n")

export <- read.csv("census.csv", check.names=FALSE, colClasses=c(county_fips="character",geo_code="character"))
stopifnot(identical(raw,export[,names(raw)]), sum(export$geo_type=="county")==9L,
          sum(export$geo_type=="tract")==1449L, all(substr(export$geo_code,1,5)==export$county_fips),
          all(sub(".*US","",export$GEO_ID)==export$geo_code))
cat("Verified all 74,358 original estimate and margin pairs.\n")
