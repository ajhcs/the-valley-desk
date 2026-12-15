import type { SupporterKind } from "./public-support-data";

export const money = (cents: number) => (cents / 100).toLocaleString("en-US", {
  style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0,
});

export type Offer = {
  id: string;
  name: string;
  who: SupporterKind;
  interval: "month" | "year" | "once";
  cents: number;
};

function level(id: string, name: string, monthly: number, yearly: number) {
  return (["month", "year"] as const).map((interval): Offer => ({
    id: id + "-" + interval, name, who: "person", interval, cents: (interval === "month" ? monthly : yearly) * 100,
  }));
}

export const individual = [
  level("friend", "Friend", 3, 30),
  level("supporter", "Supporter", 5, 50),
  level("sustaining", "Sustaining supporter", 10, 100),
];
export const founder: Offer = { id: "founder", name: "Founding supporter", who: "person", interval: "once", cents: 25000 };
export const institutional: Offer[] = [
  { id: "community", name: "Community partner", who: "institution", interval: "year", cents: 10000 },
  { id: "supporting-institution", name: "Supporting institution", who: "institution", interval: "year", cents: 25000 },
  { id: "sustaining-institution", name: "Sustaining institution", who: "institution", interval: "year", cents: 50000 },
  { id: "founding-institution", name: "Founding institution", who: "institution", interval: "once", cents: 250000 },
];
const fixed = [...individual.flat(), founder, ...institutional];
export const suggested = [5, 10, 25, 50];
export const hostedRange = { minCents: 50, maxCents: 1000000 };

/** The extra $500 one-time institutional option predates the annual plans. */
export const hostedPrices = [
  ...fixed,
  ...[...suggested, 500].map(dollars => ({ id: "once-" + dollars, cents: dollars * 100, interval: "once" as const })),
  { id: "once-custom", cents: null, interval: "once" as const },
];
export const charge = (offer: Offer) => money(offer.cents) + (offer.interval === "once" ? " once" : ` per ${offer.interval}`);

/** A fixed level cannot be repriced by the browser. Parse decimal dollars as
 * cents without floating point rounding or signs, exponents and trailing text. */
export function selectOffer(plan: string, amount: string | null): Offer | undefined {
  if (plan !== "once") return amount === null ? fixed.find(offer => offer.id === plan) : undefined;
  const match = /^(?:(\d{1,6})(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(amount?.trim() ?? "");
  if (!match) return;
  const cents = Number(match[1] ?? 0) * 100 + Number((match[2] ?? match[3] ?? "").padEnd(2, "0"));
  if (cents < 50 || cents > 99999999) return;
  return { id: plan, name: "One-time contribution", who: "person", interval: "once", cents };
}

export function contactLink(email: string, subject: string, body = "") {
  return `mailto:${email}?subject=${encodeURIComponent(subject)}${body ? "&body=" + encodeURIComponent(body) : ""}`;
}
