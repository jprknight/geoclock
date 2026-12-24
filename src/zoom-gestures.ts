type ScreenPoint = { clientX: number; clientY: number };

export function initZoomGestures(
  map: HTMLElement,
  isMapHit: (target: EventTarget | null) => boolean,
  zoomIn: (point: ScreenPoint) => Promise<void>,
  zoomOut: () => boolean,
) {
  let lastWheel = -Infinity;
  let wheelDelta = 0;
  let wheelUsed = false;
  let wheelDirection = 0;
  map.addEventListener('wheel', (event) => {
    const pixelDelta = event.deltaMode === 0;
    if (event.ctrlKey || event.metaKey || !isMapHit(event.target)
      || !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    const direction = Math.sign(event.deltaY);
    // Treat a trackpad burst (including momentum) as one zoom step.
    if (event.timeStamp - lastWheel > 180 || direction !== wheelDirection) {
      wheelDelta = 0;
      wheelUsed = false;
    }
    lastWheel = event.timeStamp;
    wheelDirection = direction;
    wheelDelta += Math.abs(event.deltaY);
    if (wheelUsed || (pixelDelta && wheelDelta < 40)) return;
    wheelUsed = true;
    if (direction < 0) void zoomIn(event);
    else zoomOut();
  }, { passive: false });

  let pinchStart: number | undefined;
  let pinchUsed = false;
  const distance = (a: Touch, b: Touch) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  map.addEventListener('touchstart', (event) => {
    const [a, b] = Array.from(event.touches);
    if (event.touches.length !== 2 || !isMapHit(a.target) || !isMapHit(b.target)) {
      pinchStart = undefined;
      return;
    }
    event.preventDefault();
    pinchStart = distance(a, b);
    pinchUsed = false;
  }, { passive: false });

  map.addEventListener('touchmove', (event) => {
    if (pinchStart === undefined || event.touches.length !== 2) return;
    event.preventDefault();
    if (pinchUsed) return;
    const [a, b] = Array.from(event.touches);
    const delta = distance(a, b) - pinchStart;
    if (Math.abs(delta) < Math.max(16, pinchStart * 0.15)) return;
    pinchUsed = true;
    if (delta > 0) {
      void zoomIn({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 });
    } else zoomOut();
  }, { passive: false });
  const endPinch = () => { pinchStart = undefined; };
  map.addEventListener('touchend', endPinch);
  map.addEventListener('touchcancel', endPinch);
}
