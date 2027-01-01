import type { CoachAssistMode, HouseRules } from '../engine/types';

export function getCoachModeShortLabel(coachMode: CoachAssistMode): string {
  if (coachMode === 'coach') return 'Coach ON';
  if (coachMode === 'hints') return 'Hints Only';
  return 'Challenge';
}

export function formatPresetSummary(rules: HouseRules): string {
  if (rules.playerCount === 3) {
    return '3-Player · 1 vs. 2';
  }
  const partnerLabel = rules.partnerRule === 'called-ace' ? 'Called Ace' : 'J♦';
  return `5-Player · ${partnerLabel}`;
}

export function formatPresetDetail(rules: HouseRules, coachMode: CoachAssistMode): string {
  const parts: string[] = [
    rules.allPassRule === 'leasters' ? 'Leasters' : 'Doublers',
  ];
  if (rules.allowCracking) {
    parts.push('Cracking');
  }
  if (rules.blitzRule === 'high-queens') {
    parts.push('Blitz (Q♣ Q♠)');
  } else if (rules.blitzRule === 'both-queens') {
    parts.push('Blitz (High/Low)');
  }
  if (rules.allowNoAceNoFaceNoTrump) {
    parts.push('Misdeal Rule');
  }
  if (rules.doubleOnTheBump) {
    parts.push('Double on Bump');
  }
  parts.push(getCoachModeShortLabel(coachMode));
  return parts.join(' · ');
}
