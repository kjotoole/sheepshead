import { DeckStyleId } from '../../engine/types';

export interface DeckStyleMeta {
  id: DeckStyleId;
  name: string;
  subtitle: string;
  license: string;
  stockColor: string;
  borderColor: string;
  accentColor: string;
  backPrimary: string;
  backSecondary: string;
  backPatternColor: string;
}

export const DECK_STYLES: readonly DeckStyleMeta[] = [
  {
    id: 'classic',
    name: 'Classic Vector',
    subtitle: 'Traditional multi-pip layout & ornate royal courts (4-color SVG)',
    license: 'Open Source Vector SVG (CC0 / MIT)',
    stockColor: '#FFFFFF',
    borderColor: '#CBD5E1',
    accentColor: '#B45309',
    backPrimary: '#1E3A5F',
    backSecondary: '#152A45',
    backPatternColor: '#93C5FD',
  },
  {
    id: 'heritage',
    name: 'Bavarian Heritage',
    subtitle: 'Warm parchment stock with gilded Schafkopf-inspired filigree',
    license: 'Open Source Vector SVG (CC0 / MIT)',
    stockColor: '#FBF5E6',
    borderColor: '#C8A96E',
    accentColor: '#9A6B22',
    backPrimary: '#144530',
    backSecondary: '#0D2F20',
    backPatternColor: '#E8C574',
  },
  {
    id: 'modern',
    name: 'Modern Minimal',
    subtitle: 'Clean geometric pips with color-coded edge bar for fast reads',
    license: 'Open Source Vector SVG (CC0 / MIT)',
    stockColor: '#F8FAFC',
    borderColor: '#CBD5E1',
    accentColor: '#334155',
    backPrimary: '#18181B',
    backSecondary: '#27272A',
    backPatternColor: '#38BDF8',
  },
  {
    id: 'jumbo',
    name: 'Jumbo High-Contrast',
    subtitle: 'Oversized indices & vivid suit headers tuned for mobile fans',
    license: 'Open Source Vector SVG (CC0 / MIT)',
    stockColor: '#FFFFFF',
    borderColor: '#475569',
    accentColor: '#0F172A',
    backPrimary: '#312E81',
    backSecondary: '#1E1B4B',
    backPatternColor: '#FDE047',
  },
];

export function getDeckStyleMeta(id: DeckStyleId): DeckStyleMeta {
  return DECK_STYLES.find((d) => d.id === id) ?? DECK_STYLES[0];
}
