# Names: what the words mean

`names.json` holds one entry for each organisation or place. An entry has one kind, one name to show, one short name for charts, what people call it, its identifiers, every spelling found in the data with its source, and dated links to other entries.

## Kinds

| Kind | Meaning |
|---|---|
| group | A parent that holds a university and a health system under one board and one public name. Only Jefferson. |
| health system | An organisation that runs several hospitals under one public name. |
| hospital | A hospital that Medicare counts once, under its own number, even when it has more than one building. |
| campus | A named hospital site that shares another hospital's Medicare number. |
| unit | A named programme, centre or clinic inside a hospital, system or university. |
| university | A body that grants degrees, including colleges. |
| school | A school inside a university. |
| institute | A research organisation with its own name, on its own or inside a larger one. |
| foundation | A charity or learned society that neither treats patients nor grants degrees. |
| company | A business, including the companies that own hospitals. |
| payer | An insurer, public programme or network that pays for care or rents out its contracts. |
| plan | A brand or plan sold by a payer. |
| filer | The legal name on a tax return. It may cover one hospital, several, or a whole university. |
| government | A public agency or authority, including the authorities that issue bonds for hospitals. |

## Links

| Link | Meaning |
|---|---|
| part of | Belongs to the other and shares its public name or control. |
| campus of, unit of, school of | Sits inside the other. |
| owned by, majority owned by | The other owns it, but it keeps its own name. |
| shared by | The other is one of several owners. |
| joined | Was independent and became part of the other on the date given. |
| files for | Is the legal name on a tax return that covers the other. |
| publishes as | Its papers are counted under the other's name. |
| teaches with | Trains the other's students or shares its faculty. Neither owns the other. |
| not the same as | Is often mixed up with the other. |

## Which level to count at

`rollup(id, purpose)` answers this.

| Purpose | Counts under | Example: Jefferson Frankford Hospital |
|---|---|---|
| publishing | The institution named in public as the home of the research. A university and its health system are two | Jefferson Health |
| trials | The health system that runs the site | Jefferson Health |
| prices | The site, when it posts its own price file; otherwise its hospital | Jefferson Frankford Hospital |
| finances | The hospital with the Medicare number | Jefferson Health – Northeast |
| filings | The legal name on the tax return, or nothing when none is held | None held |
| quality | The hospital with the Medicare number | Jefferson Health – Northeast |
| ownership | The health system or owner | Jefferson Health |
| payers | The insurer behind the plan | Not used |

A medical school's papers count under its university, never under the health system. This holds for the Perelman School and the University of Pennsylvania, and for the Katz School and Temple University. Cooper Medical School counts under Rowan.

For papers use `credit(ids)`, not `rollup` on each tag. A paper that names both a school and its university counts once for the university. A paper that names the university and a hospital counts once for each.

## Older and formal names

| Ask | Get |
|---|---|
| `former(id)` | Names the same place went by, with the date each was last used |
| `entity(id).official` | The formal name, when people use another |
| `entity(id).state` | Closed, or joined another, and when |
| `plain(id)` | The name without "(closed)" or "(former)". Use it in any sentence about a time when the place was open: "Crozer-Chester Medical Center, 2019" |
| `known(id)` | The hospital or system behind the legal name on a tax return |
| `above(id)`, `inside(id)` | What it belongs to, with the share owned when a source states it, and what it includes |

`find` accepts all of these names. 

## Finding a name in a page's own list

```js
import { matches, search, short } from "../shared/names.js";
search("HUP", ids)                       // the page's ids that match, the likeliest first
matches("Kennedy", ids)                  // [{ id: "jefferson-new-jersey", by: "Kennedy", how: "former" }]
matches(typed, ids, { words: (id) => [countyOf(id)] })
```
Use this instead of your own matching. `ids` are names ids, Data Commons ids (`facility:390111`), Medicare numbers or EINs, and come back as they were given. Nothing typed gives all of them in your order.

Order: the exact name or short name; what people call it; a former name; a source's exact spelling; the start of the name; the start of any word; the page's own `words`, former names and numbers; the parent's name ("Penn" lists Chester County last). Part of a source's spelling counts only when nothing else is found. "Penn" never matches "Pennsylvania" inside a name.

A place that is not in the list leads to the row that holds it: "HUP" to the University of Pennsylvania's tax return, `how: "holds"`. `by` is empty when the name shown already says it; otherwise print it in the row, so the reader sees why it is there. `how` gives the words: `former` ("Formerly …"), `holds` ("Includes …"), `part of` ("Part of …"), `number`, `word`, `spelling`, or `name` for another name people use.

## Names for a purpose

| Ask | Get |
|---|---|
| `localShort(id)`, `localName(id)`, `localSites(id)` | The names to print beside a count of papers. Eight bodies are mostly elsewhere and only their sites here are counted: "Merck, local sites", West Point and Upper Gwynedd. Any other body gives its usual names, and no sites. `drawings/papers/publishers.js` has `localShort` and `localFull` for its ids |
| `insurer(parent)` | `{ short, name, id }` for a parent organization as Medicare's enrolment file prints it: "Rifkin Managed Care Holding, LLC" is Provider Partners. `null` when no name is agreed: print the file's own |
| `sharing(id)` | Other entries that a source prints under the same name. Holy Redeemer Health System is the name on a tax return, and files also print it for the hospital and for its parent, Redeemer Health. Show the kind beside the name |

## Changing it

Edit the entry in `names.json`, then run `node scripts/drawings/filers.mjs` and `node scripts/drawings/sites.mjs`, which write the parts of it that the drawings' data uses.
