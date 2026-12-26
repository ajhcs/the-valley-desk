// The IRS return-status ledger in scripts/regional-data/irs-990 marks six
// 2010–11 pairs cannot_order_missing_filed_time. In each pair only this
// return is marked amended. Use that declaration without treating a file
// number as a submission date. Explicit replacement marks take precedence.
const amended = new Set([
  "201222849349300022", "201212849349301151", "201131689349300213",
  "201131689349300113", "201202849349301010", "201212849349300916",
]);

export const filingOrder = (a, b) => Number(amended.has(a)) - Number(amended.has(b));
export const filingNote = "Each period counts once. Where filing times are missing in 2010–11, the return marked amended is used.";
