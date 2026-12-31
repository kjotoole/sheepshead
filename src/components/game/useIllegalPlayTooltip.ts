import { useCallback, useMemo, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import type { CardId } from '../../engine/types';
import type { RectLayout } from './BotBanterBubble';

export interface UseIllegalPlayTooltipParams {
  enabled: boolean;
  fallbackCardId?: CardId | null;
  reasons: Partial<Record<CardId, string>>;
  isShort: boolean;
  fallbackToFanCenter?: boolean;
}

export interface ActiveIllegalPlayTooltip {
  cardId: CardId;
  reason: string;
  anchorCenterX: number;
  anchorBottomOffset: number;
}

/**
 * Shared layout measurement and hover/tap positioning state for IllegalPlayTooltip
 * across Solo, Online, and Coach Academy tables.
 */
export function useIllegalPlayTooltip({
  enabled,
  fallbackCardId = null,
  reasons,
  isShort,
  fallbackToFanCenter = false,
}: UseIllegalPlayTooltipParams) {
  const [humanZoneLayout, setHumanZoneLayout] = useState<RectLayout | null>(null);
  const [handFanLayout, setHandFanLayout] = useState<RectLayout | null>(null);
  const [handSlotLayouts, setHandSlotLayouts] = useState<Partial<Record<CardId, RectLayout>>>({});
  const [hoveredHandCardId, setHoveredHandCardId] = useState<CardId | null>(null);

  const handleHumanZoneLayout = useCallback((e: LayoutChangeEvent) => {
    const { x, y, width: w, height: h } = e.nativeEvent.layout;
    setHumanZoneLayout((prev) =>
      prev && prev.x === x && prev.y === y && prev.width === w && prev.height === h
        ? prev
        : { x, y, width: w, height: h },
    );
  }, []);

  const handleHandFanLayout = useCallback((layout: RectLayout) => {
    setHandFanLayout((prev) =>
      prev &&
      prev.x === layout.x &&
      prev.y === layout.y &&
      prev.width === layout.width &&
      prev.height === layout.height
        ? prev
        : layout,
    );
  }, []);

  const handleCardSlotLayout = useCallback((cardId: CardId, layout: RectLayout) => {
    setHandSlotLayouts((prev) => {
      const cur = prev[cardId];
      if (
        cur &&
        cur.x === layout.x &&
        cur.y === layout.y &&
        cur.width === layout.width &&
        cur.height === layout.height
      ) {
        return prev;
      }
      return { ...prev, [cardId]: layout };
    });
  }, []);

  const handleCardPointerEnter = useCallback((cardId: CardId) => {
    setHoveredHandCardId(cardId);
  }, []);

  const handleCardPointerLeave = useCallback((cardId: CardId) => {
    setHoveredHandCardId((cur) => (cur === cardId ? null : cur));
  }, []);

  const activeIllegalTooltip = useMemo<ActiveIllegalPlayTooltip | null>(() => {
    if (!enabled) return null;
    const tooltipCardId =
      hoveredHandCardId && reasons[hoveredHandCardId]
        ? hoveredHandCardId
        : fallbackCardId;
    if (!tooltipCardId) return null;
    const reason = reasons[tooltipCardId];
    if (!reason || !humanZoneLayout || !handFanLayout) return null;
    const slotLayout = handSlotLayouts[tooltipCardId];
    const arenaBottomPad = isShort ? 5 : 8;
    if (slotLayout) {
      return {
        cardId: tooltipCardId,
        reason,
        anchorCenterX:
          humanZoneLayout.x + handFanLayout.x + slotLayout.x + slotLayout.width / 2,
        anchorBottomOffset:
          arenaBottomPad + humanZoneLayout.height - handFanLayout.y - slotLayout.y + 6,
      };
    }
    if (!fallbackToFanCenter) return null;
    return {
      cardId: tooltipCardId,
      reason,
      anchorCenterX: humanZoneLayout.x + handFanLayout.x + handFanLayout.width / 2,
      anchorBottomOffset: arenaBottomPad + humanZoneLayout.height - handFanLayout.y + 6,
    };
  }, [
    enabled,
    hoveredHandCardId,
    fallbackCardId,
    reasons,
    humanZoneLayout,
    handFanLayout,
    handSlotLayouts,
    isShort,
    fallbackToFanCenter,
  ]);

  return {
    activeIllegalTooltip,
    handleHumanZoneLayout,
    handleHandFanLayout,
    handleCardSlotLayout,
    handleCardPointerEnter,
    handleCardPointerLeave,
  };
}
