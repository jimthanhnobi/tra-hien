export function wrapPhotoIndex(index: number, delta: number, count: number): number {
  return count > 0 ? (((index + delta) % count) + count) % count : 0;
}

/** WCAG 2.2.2: rests under the pointer or keyboard focus, and ends once the customer picks a photo. */
export function galleryMayAdvance(state: {
  count: number;
  hovered: boolean;
  focused: boolean;
  picked: boolean;
}): boolean {
  return state.count > 1 && !state.hovered && !state.focused && !state.picked;
}
