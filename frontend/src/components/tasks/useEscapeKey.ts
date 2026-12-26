import { useEffect, useRef } from 'react';

/**
 * Escape dismisses the TOPMOST open modal / drawer only. Open layers form a stack, so one key press never
 * closes a dialog and the drawer underneath it. Pass a callback that confirms first if typed work would be lost.
 */
type Layer = { current: () => void };
const layers: Layer[] = [];

function onKeyDown(e: KeyboardEvent) {
  if (e.key === 'Escape' && layers.length) layers[layers.length - 1].current();
}

export function useEscapeKey(onEscape: () => void, active: boolean = true) {
  const latest = useRef(onEscape);
  useEffect(() => { latest.current = onEscape; });

  useEffect(() => {
    if (!active) return;
    if (layers.length === 0) document.addEventListener('keydown', onKeyDown);
    layers.push(latest);
    return () => {
      const i = layers.lastIndexOf(latest);
      if (i >= 0) layers.splice(i, 1);
      if (layers.length === 0) document.removeEventListener('keydown', onKeyDown);
    };
  }, [active]);
}
