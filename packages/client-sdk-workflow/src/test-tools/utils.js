// picks one of the items by their `weight`
export function pickWeighted(prng, items) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let r = prng.random() * total;
  for (const item of items) {
    r -= item.weight;
    if (r < 0) {
      return item;
    }
  }
  return items[items.length - 1];
}
