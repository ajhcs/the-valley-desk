// The counting rules a reader sees in the source panel and in a download.

/** Grouped filings cannot separate plans with no stated type. The counts are for the reviewed Penn and Temple files. */
export function unstated(v) {
  if (v.kind !== "commercial") return "";
  const pair = v.view !== "all" && [v.a, v.b].sort().join() === "penn-medicine,temple-health";
  // KINDS.commercial already says that grouped files may include plans of unclear type.
  return "Named plans with no stated type are left out."
    + (pair ? " Penn and Temple both have grouped rates for 307 of their 382 shared drugs and named plans for 75." : "");
}

export function counted(v, k) {
  const rates = ["Each rate row gives the median for a named plan or a group of plans. Hospitals can report different sets of plans.", unstated(v),
    "Military, VA and other federal programs, Medigap, charity and self-pay amounts stay outside negotiated rates."];
  return [
    `A hospital’s price is ${k.says}. A system’s is the median of its hospitals. Campuses under one Medicare number count as one hospital.`,
    [...(k.mid ? rates : []), "Prices are dollars for one billing amount. Values under 0.25 or over 40 times Medicare’s limit were left out as likely errors in the amount."].filter(Boolean).join(" "),
    "Not confirmed: the file does not settle whether a price is for a billing unit, a vial or a package. Checked by hand: the file does not say, and a check of a few of its drugs read per billing unit. Lists with under 20 drugs are left out. Penn Princeton stands outside the nine counties.",
  ];
}
