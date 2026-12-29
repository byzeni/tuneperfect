type Pointer = Pick<PointerEvent, "type" | "movementX" | "movementY">;

/**
 * Whether the pointer itself moved. The browser also reports one that lies still when something appears or
 * scrolls underneath it, and that mustn't take the selection from someone using the keyboard.
 */
export const pointerMoved = (event: Pointer) => event.movementX !== 0 || event.movementY !== 0;

/** For `onPointerMove` and `onPointerDown` of something to select: calls `select` once the pointer is really used on it. */
export const selectOnHover = (select: () => void) => (event: Pointer) => {
  if (event.type === "pointerdown" || pointerMoved(event)) select();
};
