/** The goods whose count box is open, and those scanned meanwhile: nothing scanned or typed is dropped. */
export interface CountQueue {
  variantId: string;
  text: string;
  /** What the box held when it opened. */
  opened: string;
  waiting: readonly string[];
}

export const emptyCount: CountQueue = { variantId: "", text: "", opened: "", waiting: [] };

export type CountAction =
  /** Each piece brings the count it already has, or "". */
  | { type: "scan"; goods: readonly { variantId: string; counted: string }[] }
  | { type: "open"; variantId: string; counted: string }
  | { type: "type"; text: string }
  | { type: "saved"; variantId: string; counted: (variantId: string) => string }
  | { type: "drop"; variantId: string };

export const countTyped = (state: CountQueue) => state.variantId !== "" && state.text.trim() !== state.opened;

export function countQueue(state: CountQueue, action: CountAction): CountQueue {
  switch (action.type) {
    case "scan": {
      let next = state;
      for (const { variantId, counted } of action.goods) {
        if (next.variantId === variantId) continue;
        const waiting = next.waiting.filter(id => id !== variantId);
        // A number is being typed: the new piece, now in the staff member's hand, opens first once that is saved.
        if (countTyped(next)) next = { ...next, waiting: [variantId, ...waiting] };
        else next = { variantId, text: counted, opened: counted, waiting: next.variantId && next.opened === "" ? [...waiting, next.variantId] : waiting };
      }
      return next;
    }
    case "open":
      return { variantId: action.variantId, text: action.counted, opened: action.counted, waiting: state.waiting.filter(id => id !== action.variantId) };
    case "type":
      return { ...state, text: action.text };
    case "saved": {
      // Another piece was opened while this one was being saved.
      if (state.variantId !== action.variantId) return state;
      const [next, ...waiting] = state.waiting;
      if (!next) return emptyCount;
      const counted = action.counted(next);
      return { variantId: next, text: counted, opened: counted, waiting };
    }
    case "drop":
      return { ...state, waiting: state.waiting.filter(id => id !== action.variantId) };
  }
}
