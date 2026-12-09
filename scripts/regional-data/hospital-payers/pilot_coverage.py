"""The pilot's exact roster-name and provider-group coverage calculations."""

import re
from collections import defaultdict


def identity_sets(rows):
    result = defaultdict(lambda: defaultdict(set))
    for row in rows:
        result[row["namespace"]][row["site_id"]].add(row["identifier"])
    return result


def listed(values):
    return "|".join(sorted(values))


class PilotCoverage:
    def __init__(self, sites, verified, reviewed):
        self.sites = sites
        self.verified = identity_sets(verified)
        self.reviewed = identity_sets(row for row in reviewed if row["relationship"] == "reviewed-unresolved")
        self.target_npis = set().union(*self.verified["npi"].values(), *self.reviewed["npi"].values())
        self.target_eins = set().union(*self.verified["ein"].values(), *self.reviewed["ein"].values())
        self.families = defaultdict(lambda: {"npis": set(), "eins": set(), "pairs": set()})

    def observe(self, family, tin, npis):
        identifier = str(tin["value"]).strip()
        ein = identifier.replace("-", "") if tin["type"] == "ein" and re.fullmatch(r"[0-9]{2}-?[0-9]{7}", identifier) else ""
        tin_npi = identifier if tin["type"] == "npi" else ""
        observations = self.families[family]
        if not (npis & self.target_npis or ein in self.target_eins or tin_npi in self.target_npis):
            return
        observations["npis"].update(npis)
        if ein:
            observations["eins"].add(ein)
            observations["pairs"].update((ein, npi) for npi in npis)

    def family_pair_counts(self):
        return {family: len(observations["pairs"]) for family, observations in sorted(self.families.items())}

    def site_rows(self):
        output = []
        for family, observations in sorted(self.families.items()):
            pairs_by_npi = defaultdict(set)
            for ein, npi in observations["pairs"]:
                pairs_by_npi[npi].add(ein)
            for site in self.sites:
                site_id = site["site_id"]
                npis, eins = (self.verified[namespace].get(site_id, set()) for namespace in ("npi", "ein"))
                review_npis, review_eins = (self.reviewed[namespace].get(site_id, set()) for namespace in ("npi", "ein"))
                output.append({
                    "family": family, "site_id": site_id, "site": site["name"],
                    "current_inpatient": site["in_hospital_denominator"],
                    "roster_npis": listed(npis), "seen_roster_npis": listed(npis & observations["npis"]),
                    "roster_eins": listed(eins), "seen_roster_eins": listed(eins & observations["eins"]),
                    "same_group_roster_pairs": listed(f"{ein}/{npi}" for npi in npis for ein in eins & pairs_by_npi[npi]),
                    "review_npis": listed(review_npis), "seen_review_npis": listed(review_npis & observations["npis"]),
                    "review_eins": listed(review_eins), "seen_review_eins": listed(review_eins & observations["eins"]),
                    "review_ein_with_roster_npi_pairs": listed(f"{ein}/{npi}" for npi in npis
                                                             for ein in review_eins & pairs_by_npi[npi]),
                })
        return output
