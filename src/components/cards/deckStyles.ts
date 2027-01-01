import { DeckStyleId } from '../../engine/types';

export interface DeckStyleMeta {
  id: DeckStyleId;
  name: string;
  subtitle: string;
  stockColor: string;
  borderColor: string;
  backPrimary: string;
  backSecondary: string;
  backPatternColor: string;
}

export const DECK_STYLES: readonly DeckStyleMeta[] = [
  {
    id: 'classic',
    name: 'Classic',
    subtitle: 'Traditional card layout with ornate royal courts',
    stockColor: '#FFFFFF',
    borderColor: '#CBD5E1',
    backPrimary: '#1E3A5F',
    backSecondary: '#152A45',
    backPatternColor: '#93C5FD',
  },
  {
    id: 'heritage',
    name: 'Bavarian Heritage',
    subtitle: 'Warm parchment stock with gilded Schafkopf-inspired filigree',
    stockColor: '#FBF5E6',
    borderColor: '#C8A96E',
    backPrimary: '#144530',
    backSecondary: '#0D2F20',
    backPatternColor: '#E8C574',
  },
  {
    id: 'modern',
    name: 'Modern Minimal',
    subtitle: 'Clean, modern design with color-coded edges for fast reads',
    stockColor: '#F8FAFC',
    borderColor: '#CBD5E1',
    backPrimary: '#18181B',
    backSecondary: '#27272A',
    backPatternColor: '#38BDF8',
  },
  {
    id: 'jumbo',
    name: 'Jumbo High-Contrast',
    subtitle: 'Large corner numbers & vivid suit colors made for easy reading',
    stockColor: '#FFFFFF',
    borderColor: '#475569',
    backPrimary: '#312E81',
    backSecondary: '#1E1B4B',
    backPatternColor: '#FDE047',
  },
];

export function getDeckStyleMeta(id: DeckStyleId): DeckStyleMeta {
  return DECK_STYLES.find((d) => d.id === id) ?? DECK_STYLES[0];
}
