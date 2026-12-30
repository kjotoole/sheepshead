/**
 * Pure TypeScript grammar and subject-verb agreement helpers for player-facing copy.
 * Handles second-person ("You") vs. named third-person players, possessives,
 * singular/plural inflection, and natural list formatting.
 */

export function isSecondPerson(name?: string | null): boolean {
  return Boolean(name && name.trim().toLowerCase() === 'you');
}

export function subjectName(name?: string | null, fallback = 'Player'): string {
  if (isSecondPerson(name)) return 'You';
  const trimmed = name?.trim();
  return trimmed ? trimmed : fallback;
}

export function objectName(name?: string | null, fallback = 'Player'): string {
  if (isSecondPerson(name)) return 'you';
  const trimmed = name?.trim();
  return trimmed ? trimmed : fallback;
}

export function possessiveName(
  name?: string | null,
  capitalize = true,
  fallback = 'Player',
): string {
  if (isSecondPerson(name)) return capitalize ? 'Your' : 'your';
  const trimmed = name?.trim() || fallback;
  return trimmed.endsWith('s') || trimmed.endsWith('S')
    ? `${trimmed}'`
    : `${trimmed}'s`;
}

export function conjugate(
  name: string | null | undefined,
  secondPersonVerb: string,
  thirdPersonVerb: string,
): string {
  return isSecondPerson(name) ? secondPersonVerb : thirdPersonVerb;
}

export function formatSubjectVerb(
  name: string | null | undefined,
  secondPersonVerb: string,
  thirdPersonVerb: string,
  fallback = 'Player',
): string {
  return `${subjectName(name, fallback)} ${conjugate(name, secondPersonVerb, thirdPersonVerb)}`;
}

export function pluralize(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export function verbForCount(
  count: number,
  singular: string,
  plural: string,
): string {
  return count === 1 ? singular : plural;
}

export function formatNameList(
  names: readonly string[],
  position: 'subject' | 'object' = 'object',
): string {
  const formatted = names.map((n) =>
    position === 'subject' ? subjectName(n) : objectName(n),
  );
  if (formatted.length === 0) return '';
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) return `${formatted[0]} and ${formatted[1]}`;
  return `${formatted.slice(0, -1).join(', ')}, and ${formatted[formatted.length - 1]}`;
}

export function formatHandDealtLog(
  handNumber: number,
  dealerName: string,
  firstToActName: string,
  doublerMultiplier = 1,
): string {
  const stakeNote = doublerMultiplier > 1 ? ` (${doublerMultiplier}x Doubler!)` : '';
  return `Hand #${handNumber}${stakeNote}: ${subjectName(dealerName)} dealt. ${formatSubjectVerb(firstToActName, 'act', 'acts')} first.`;
}

export function formatContractStatusAction(
  pickerName: string,
  action: 'alone' | 'burying' | 'calling' | 'picked',
): string {
  const secondPerson = isSecondPerson(pickerName);
  const subject = subjectName(pickerName);
  switch (action) {
    case 'alone':
      return secondPerson ? "You're Going Alone" : `${subject} Is Going Alone`;
    case 'burying':
      return secondPerson ? "You're Burying 2 Cards" : `${subject} Is Burying 2 Cards`;
    case 'calling':
      return secondPerson ? "You're Calling a Partner" : `${subject} Is Calling a Partner`;
    case 'picked':
      return `${subject} Picked`;
  }
}
