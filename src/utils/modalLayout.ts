export const DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH = 440;

/**
 * Returns true when modal footer action buttons should stack vertically
 * instead of rendering side-by-side in a horizontal row.
 *
 * Avoids combining `flexWrap: 'wrap'` + `flex: 1` inside Android Yoga
 * `ScrollView`s, which can stretch wrapped buttons vertically and clip them.
 */
export function shouldStackModalActions(
  viewportWidth: number,
  minRowWidth: number = DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH,
): boolean {
  const threshold =
    Number.isFinite(minRowWidth) && minRowWidth > 0
      ? minRowWidth
      : DEFAULT_MODAL_ACTION_ROW_MIN_WIDTH;

  if (!Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return true;
  }

  return viewportWidth < threshold;
}
