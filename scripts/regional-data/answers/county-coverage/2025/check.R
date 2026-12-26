# Base R, no packages. Run with cwd set to this folder.
# Derive coverage directly from the untouched CSV before reading the coverage grid.
options(stringsAsFactors=FALSE)
x <- read.csv("raw/desk-export.csv", check.names=FALSE, colClasses = c(county_fips="character"))
fips <- c("34005","34007","34015","34021","42017","42029","42045","42091","42101")
stopifnot(nrow(x)==370L, all(x$unit=="%"), all(x$value_status=="reported"),
          all(x$suppressed==0), all(x$low<=x$value & x$value<=x$high), setequal(unique(x$county_fips),fips))
x$indicator <- sub("-(ageadjprv|crdprv)$", "", sub("^cdc-swc5-untb/", "", x$measure_id))
x$form <- sub(".*-", "", x$measure_id)
stopifnot(setequal(unique(x$form), c("ageadjprv","crdprv")))
m <- xtabs(~indicator+form+county_fips, x)
stopifnot(all(dim(m)==c(40,2,9)), max(m)==1, sum(m==0)==350)
group <- apply(m,1,function(z)sum(colSums(z)==2))
stopifnot(all(group %in% c(9,4)), sum(group==9)==5)
full <- names(group[group==9])
stopifnot(setequal(full,c("colon-screen","dental","mammouse","sleep","teethlost")))
stopifnot(all(x$period[x$indicator %in% full]==2022), all(x$period[!x$indicator %in% full]==2023),
          all(substr(x$county_fips[x$period==2023],1,2)=="34"))
b <- subset(x, county_fips=="42017" & indicator=="sleep" & form=="ageadjprv")
stopifnot(nrow(b)==1, b$value==38.6, b$low==32.5, b$high==44.3)
cat(R.version.string, "\n")
print(with(x,table(period,substr(county_fips,1,2))))
cat("Complete indicators:", paste(full, collapse=", "), "\n")
cat("Coverage by number of counties where both forms were reported\n")
print(table(group))
cat("Bucks, PA · 2022 short sleep · age adjusted · estimate and limits", b$value,b$low,b$high,"\n")
# Compare the derived table and the export after a key-based join. Check explicit gaps.
g <- read.csv("grid.csv", colClasses=c(county_fips="character"))
k <- function(d)paste(d$measure_id,d$county_fips)
stopifnot(!anyDuplicated(k(x)),!anyDuplicated(k(g)),nrow(g)==720)
j <- match(k(g),k(x))
ok <- !is.na(j)
stopifnot(sum(ok)==370L, all(g$coverage[ok]=="reported"), all(g$estimate[ok]==x$value[j[ok]]),
          all(g$survey_year[ok]==x$period[j[ok]]),all(g$low95[ok]==x$low[j[ok]]),
          all(g$high95[ok]==x$high[j[ok]]), all(is.na(g$estimate[!ok]) & is.na(g$low95[!ok]) & is.na(g$high95[!ok])),
          all(g$state[!ok]=="PA" & g$survey_year[!ok]==2023 & g$coverage[!ok]=="unavailable_pa_2023"))
cat("PASS: all 370 values, bounds and years. 350 explicit gaps.\n")
