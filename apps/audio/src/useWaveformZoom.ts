import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import {flushSync} from 'react-dom';

export const MAX_WAVE_ZOOM = 100;
const roundZoom = (zoom: number) => Math.round(zoom * 100) / 100;

export function wavePlotWidth(width: number, zoom: number, padding = 0) {
  return Math.max(2 * padding + 1, width) * zoom - 2 * padding;
}

export function useWaveformZoom(initialZoom: number, padding: number, ready: boolean) {
  const scroll = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(initialZoom);
  const currentZoom = useRef(initialZoom);
  const nextScrollLeft = useRef<number | null>(null);

  useLayoutEffect(() => {
    currentZoom.current = zoom;
    if (scroll.current && nextScrollLeft.current !== null) {
      scroll.current.scrollLeft = nextScrollLeft.current;
      nextScrollLeft.current = null;
    }
  }, [zoom]);

  useEffect(() => {
    const view = scroll.current;
    if (!view || !ready) return;
    let pending: {zoom: number; left: number} | null = null;
    let frame = 0;
    function wheel(event: WheelEvent) {
      if (!view || (!event.ctrlKey && !event.altKey)) return;
      event.preventDefault();
      event.stopPropagation();
      const width = view.clientWidth;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? (event.ctrlKey ? view.clientHeight : width) : 1;
      const delta = (event.deltaY || event.deltaX) * unit;
      let level = pending?.zoom ?? currentZoom.current;
      let left = pending?.left ?? view.scrollLeft;
      if (event.ctrlKey) {
        const x = Math.max(0, Math.min(width, event.clientX - view.getBoundingClientRect().left));
        const fraction = (left + x - padding) / wavePlotWidth(width, roundZoom(level), padding);
        const factor = Math.exp(-Math.max(-200, Math.min(200, delta)) * .003);
        level = Math.max(1, Math.min(MAX_WAVE_ZOOM, level * factor));
        left = fraction * wavePlotWidth(width, roundZoom(level), padding) + padding - x;
      } else {
        left += delta;
      }
      pending = {zoom: level, left: Math.max(0, Math.min(width * (roundZoom(level) - 1), left))};
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (!pending) return;
        const next = pending;
        pending = null;
        const rounded = roundZoom(next.zoom);
        if (rounded === currentZoom.current) {
          view.scrollLeft = next.left;
        } else {
          nextScrollLeft.current = next.left;
          flushSync(() => setZoom(rounded));
        }
      });
    }
    view.addEventListener('wheel', wheel, {passive: false});
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener('wheel', wheel);
    };
  }, [padding, ready]);

  return {scroll, zoom, setZoom};
}
