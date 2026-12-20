/**
 * Display-name disambiguation. When several players share a name (case- and
 * whitespace-insensitive), each gets a numeric suffix in seat order, e.g.
 * "Sam (1)", "Sam (2)", so they can be told apart everywhere in the UI.
 * The second-person name "You" is kept as-is for the first seat so grammar
 * ("You win") still works; later duplicates become "You (2)", ...
 */

import { isSecondPerson } from './grammar';

const keyOf = (name: string): string => name.trim().toLowerCase();

/** Returns a seat-indexed list of unique display names. */
export function disambiguateNames(names: readonly string[]): string[] {
  const groups = new Map<string, number[]>();
  names.forEach((n, i) => {
    const k = keyOf(n);
    groups.set(k, [...(groups.get(k) ?? []), i]);
  });
  const result = names.map((n) => n.trim() || n);
  const taken = new Set(result.map(keyOf));
  for (const [, idxs] of groups) {
    if (idxs.length < 2) continue;
    const keepFirst = isSecondPerson(names[idxs[0]]);
    let counter = 0;
    idxs.forEach((seatIdx, pos) => {
      if (keepFirst && pos === 0) return;
      const base = names[seatIdx].trim() || 'Player';
      let candidate: string;
      do {
        counter += 1;
        candidate = `${base} (${keepFirst ? counter + 1 : counter})`;
      } while (taken.has(keyOf(candidate)));
      taken.add(keyOf(candidate));
      result[seatIdx] = candidate;
    });
  }
  return result;
}

/** Returns players with unique `name`s (other fields untouched). */
export function disambiguatePlayers<T extends { name: string }>(players: readonly T[]): T[] {
  const names = disambiguateNames(players.map((p) => p.name));
  return players.map((p, i) => (names[i] === p.name ? p : { ...p, name: names[i] }));
}
