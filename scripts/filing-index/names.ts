import { codeExamples } from '../../src/data/commons-code-examples.ts'
import drugUses from '../../src/data/drug-uses.json' with { type: 'json' }

// Reuse the published, authored examples and reviewed drug names. Only supply
// labels, never a second file-to-code crosswalk outside the authority check.
export function filingNames() {
  const labels = Object.fromEntries(Object.entries(codeExamples).map(([key, v]) => [key, v.title]))
  for (const { code, ingredient, brand } of drugUses) {
    if (!/^[A-Z]\d{4}$/.test(code) || !ingredient) continue
    labels['HCPCS:' + code] ??= brand ? brand + ' (' + ingredient + ')' : ingredient
  }
  return 'export default ' + JSON.stringify(labels)
}
