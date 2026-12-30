import React, { useEffect, useRef, useState } from 'react';

const round4 = (n) => Math.round(n * 10000) / 10000;
const clamp01 = (n) => Math.max(0, Math.min(1, n));

function makeStrokeId() {
  return `st_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function pointsToSvgPath(points, width, height) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) {
    const x = points[0][0] * width;
    const y = points[0][1] * height;
    return `M ${x.toFixed(1)} ${y.toFixed(1)} L ${(x + 0.1).toFixed(1)} ${(y + 0.1).toFixed(1)}`;
  }
  let d = `M ${(points[0][0] * width).toFixed(1)} ${(points[0][1] * height).toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const x1 = points[i][0] * width;
    const y1 = points[i][1] * height;
    const x2 = points[i + 1][0] * width;
    const y2 = points[i + 1][1] * height;
    const mx = (x1 + x2) / 2;
    const my = (y1 + y2) / 2;
    d += ` Q ${x1.toFixed(1)} ${y1.toFixed(1)} ${mx.toFixed(1)} ${my.toFixed(1)}`;
  }
  const last = points[points.length - 1];
  d += ` L ${(last[0] * width).toFixed(1)} ${(last[1] * height).toFixed(1)}`;
  return d;
}

function distancePointToSegmentSq(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  if (dx === 0 && dy === 0) return (px - x1) ** 2 + (py - y1) ** 2;
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / (dx * dx + dy * dy)));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return (px - projX) ** 2 + (py - projY) ** 2;
}

function hitTestStroke(stroke, px, py, width, height, thresholdPx = 14) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return false;
  const r = Math.max(thresholdPx, (stroke.size || 2) * 0.8 + 8);
  const rSq = r * r;
  if (pts.length === 1) {
    const x = pts[0][0] * width;
    const y = pts[0][1] * height;
    return (px - x) ** 2 + (py - y) ** 2 <= rSq;
  }
  for (let i = 0; i < pts.length - 1; i += 1) {
    const x1 = pts[i][0] * width;
    const y1 = pts[i][1] * height;
    const x2 = pts[i + 1][0] * width;
    const y2 = pts[i + 1][1] * height;
    if (distancePointToSegmentSq(px, py, x1, y1, x2, y2) <= rSq) {
      return true;
    }
  }
  return false;
}

function computeStrokeWidth(stroke) {
  const base = stroke.size || 2.5;
  if (stroke.tool === 'highlighter') return base;
  const pts = stroke.points || [];
  let sumP = 0;
  let countP = 0;
  for (let i = 0; i < pts.length; i += 1) {
    if (typeof pts[i][2] === 'number' && pts[i][2] > 0) {
      sumP += pts[i][2];
      countP += 1;
    }
  }
  if (!countP) return base;
  const avgP = sumP / countP;
  // Subtle pressure modulation around 0.75x - 1.35x for natural stylus ink feel
  return Math.max(1, base * (0.75 + avgP * 0.6));
}

export default function KitabInkOverlay({
  active,
  visible,
  tool,
  color,
  size,
  stylusOnly,
  strokes,
  onCommitStrokes,
}) {
  const svgRef = useRef(null);
  const activePointerIdRef = useRef(null);
  const draftStrokeRef = useRef(null);
  const erasingRef = useRef(false);
  const erasedIdsRef = useRef(new Set());

  const [boxSize, setBoxSize] = useState({ width: 800, height: 1000 });
  const [draftStroke, setDraftStroke] = useState(null);

  useEffect(() => {
    const node = svgRef.current;
    if (!node) return undefined;
    const updateSize = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setBoxSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(updateSize);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const getNormalizedPoint = (e) => {
    const node = svgRef.current;
    if (!node) return null;
    const rect = node.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = clamp01((e.clientX - rect.left) / rect.width);
    const y = clamp01((e.clientY - rect.top) / rect.height);
    const pt = [round4(x), round4(y)];
    if (e.pointerType === 'pen' && typeof e.pressure === 'number' && e.pressure > 0) {
      pt.push(Math.round(e.pressure * 1000) / 1000);
    }
    return { pt, px: e.clientX - rect.left, py: e.clientY - rect.top, rect };
  };

  const eraseAt = (px, py, rect) => {
    let changed = false;
    for (const s of strokes) {
      if (!erasedIdsRef.current.has(s.id) && hitTestStroke(s, px, py, rect.width, rect.height)) {
        erasedIdsRef.current.add(s.id);
        changed = true;
      }
    }
    if (changed) {
      const next = strokes.filter((s) => !erasedIdsRef.current.has(s.id));
      onCommitStrokes(next);
    }
  };

  const handlePointerDown = (e) => {
    if (!active) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    if (stylusOnly && e.pointerType !== 'pen') return;

    const info = getNormalizedPoint(e);
    if (!info) return;

    e.preventDefault();
    activePointerIdRef.current = e.pointerId;
    if (svgRef.current?.setPointerCapture) {
      try {
        svgRef.current.setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture error
      }
    }

    if (tool === 'eraser') {
      erasingRef.current = true;
      erasedIdsRef.current = new Set();
      eraseAt(info.px, info.py, info.rect);
      return;
    }

    const nextStroke = {
      id: makeStrokeId(),
      tool: tool === 'highlighter' ? 'highlighter' : 'pen',
      color,
      size,
      opacity: tool === 'highlighter' ? 0.36 : 1,
      points: [info.pt],
    };
    draftStrokeRef.current = nextStroke;
    setDraftStroke(nextStroke);
  };

  const handlePointerMove = (e) => {
    if (!active || activePointerIdRef.current !== e.pointerId) return;
    if (stylusOnly && e.pointerType !== 'pen') return;

    e.preventDefault();
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];

    if (erasingRef.current) {
      const info = getNormalizedPoint(e);
      if (info) eraseAt(info.px, info.py, info.rect);
      return;
    }

    const current = draftStrokeRef.current;
    if (!current) return;

    const appended = [...current.points];
    for (const ev of events) {
      const info = getNormalizedPoint(ev);
      if (!info) continue;
      const last = appended[appended.length - 1];
      const dx = (info.pt[0] - last[0]) * info.rect.width;
      const dy = (info.pt[1] - last[1]) * info.rect.height;
      // Filter micro-jitter (< 1.5px) to keep vector data compact and smooth
      if (dx * dx + dy * dy >= 2.25) {
        appended.push(info.pt);
      }
    }
    if (appended.length !== current.points.length) {
      const updated = { ...current, points: appended.slice(0, 2900) };
      draftStrokeRef.current = updated;
      setDraftStroke(updated);
    }
  };

  const finishPointer = (e) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    if (svgRef.current?.releasePointerCapture) {
      try {
        svgRef.current.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    if (erasingRef.current) {
      erasingRef.current = false;
      erasedIdsRef.current = new Set();
      return;
    }

    const finished = draftStrokeRef.current;
    draftStrokeRef.current = null;
    setDraftStroke(null);
    if (finished && finished.points.length > 0) {
      onCommitStrokes([...strokes, finished]);
    }
  };

  const allStrokes = draftStroke ? [...strokes, draftStroke] : strokes;
  const cursorClass = !active
    ? ''
    : tool === 'eraser'
    ? 'is-eraser'
    : tool === 'highlighter'
    ? 'is-highlighter'
    : 'is-pen';

  return (
    <svg
      ref={svgRef}
      className={`kitab-ink-overlay ${active ? 'is-active' : ''} ${stylusOnly ? 'is-stylus-only' : ''} ${cursorClass}`}
      viewBox={`0 0 ${boxSize.width} ${boxSize.height}`}
      preserveAspectRatio="none"
      aria-label="Lapisan coretan kitab"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishPointer}
      onPointerCancel={finishPointer}
    >
      {visible &&
        allStrokes.map((s) => {
          const isDefaultInk = s.tool !== 'highlighter' && typeof s.color === 'string' && s.color.toLowerCase() === '#1f2937';
          return (
            <path
              key={s.id}
              className={`kitab-ink-path ${s.tool === 'highlighter' ? 'is-highlighter' : 'is-pen'} ${
                isDefaultInk ? 'is-default-ink' : ''
              }`}
              d={pointsToSvgPath(s.points, boxSize.width, boxSize.height)}
              fill="none"
              stroke={s.color}
              strokeWidth={computeStrokeWidth(s)}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={s.opacity ?? (s.tool === 'highlighter' ? 0.36 : 1)}
            />
          );
        })}
    </svg>
  );
}
