export function select(name, params, read) {
  if (name !== "results") return;
  const ids = new Set([params.a, params.b]);
  if (ids.size !== 2 || ![...ids].every(id => read("hospitals").some(h => h.id === id && h.has)))
    throw Error("Choose two different hospitals with published results.");
  return read("results").filter(row => ids.has(row.h));
}
