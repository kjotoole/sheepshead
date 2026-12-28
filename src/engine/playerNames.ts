/**
 * Display-name disambiguation.
 * - Human players sharing a name (case- and whitespace-insensitive) get a numeric
 *   suffix in seat order, e.g. "Sam (1)", "Sam (2)". The second-person name "You"
 *   is kept as-is for the first seat so grammar ("You win") still works.
 * - Bots that duplicate another bot (or collide with a human's name) receive a
 *   natural alternate heritage name (e.g. "Otto" -> "Oskar" -> "Ernst") instead
 *   of "Otto (1)" / "Otto (2)".
 */

import { getBotAlternateNames } from './bots';
import { isSecondPerson } from './grammar';
import type { SeatType } from './types';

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
export function disambiguatePlayers<
  T extends { name: string; isHuman?: boolean; seatType?: SeatType; botId?: string },
>(players: readonly T[]): T[] {
  const resolved = players.map((p) => p.name.trim() || p.name);
  const humanIndices: number[] = [];
  const botIndices: number[] = [];

  players.forEach((p, i) => {
    const isBot = p.seatType === 'bot' || p.isHuman === false;
    if (isBot) {
      botIndices.push(i);
    } else {
      humanIndices.push(i);
    }
  });

  // Pass 1: Disambiguate human players with numeric suffixes ("Sam (1)", "Sam (2)").
  const taken = new Set<string>();
  if (humanIndices.length > 0) {
    const humanNames = humanIndices.map((i) => players[i].name);
    const disambHumans = disambiguateNames(humanNames);
    humanIndices.forEach((seatIdx, pos) => {
      resolved[seatIdx] = disambHumans[pos];
      taken.add(keyOf(disambHumans[pos]));
    });
  }

  // Pass 2: Disambiguate bots with alternate heritage names instead of "(1)" / "(2)".
  for (const seatIdx of botIndices) {
    const p = players[seatIdx];
    const base = p.name.trim() || 'Bot';
    if (!taken.has(keyOf(base))) {
      resolved[seatIdx] = base;
      taken.add(keyOf(base));
      continue;
    }

    let picked: string | null = null;
    for (const alt of getBotAlternateNames(p.botId, base)) {
      if (!taken.has(keyOf(alt))) {
        picked = alt;
        break;
      }
    }

    if (!picked) {
      let counter = 1;
      while (taken.has(keyOf(`${base} (${counter})`))) {
        counter += 1;
      }
      picked = `${base} (${counter})`;
    }

    resolved[seatIdx] = picked;
    taken.add(keyOf(picked));
  }

  return players.map((p, i) => (resolved[i] === p.name ? p : { ...p, name: resolved[i] }));
}
