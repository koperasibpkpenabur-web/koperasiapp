import React, { useRef, useState } from 'react';

interface Point {
  x: number;
  y: number;
}

interface SignaturePadSvgProps {
  onChange: (svgMarkup: string | null) => void;
  disabled?: boolean;
}

const VIEWBOX_W = 360;
const VIEWBOX_H = 140;

function buildSvgMarkup(strokes: Point[][]): string | null {
  const totalPoints = strokes.reduce((sum, s) => sum + s.length, 0);
  if (totalPoints < 6) return null;

  const pathData = strokes
    .filter((stroke) => stroke.length >= 2)
    .map((stroke) => {
      const first = stroke[0];
      let d = `M${first.x} ${first.y}`;
      for (let i = 1; i < stroke.length; i++) {
        d += `L${stroke[i].x} ${stroke[i].y}`;
      }
      return d;
    })
    .join(' ');

  if (!pathData) return null;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${VIEWBOX_W} ${VIEWBOX_H}" width="100%" height="120" style="display:block;max-height:120px;"><path d="${pathData}" fill="none" stroke="#0f172a" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
}

export default function SignaturePadSvg({ onChange, disabled = false }: SignaturePadSvgProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [strokes, setStrokes] = useState<Point[][]>([]);
  const [isDrawing, setIsDrawing] = useState(false);

  const getRelativePoint = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const scaleX = VIEWBOX_W / (rect.width || VIEWBOX_W);
    const scaleY = VIEWBOX_H / (rect.height || VIEWBOX_H);
    const x = Math.round((e.clientX - rect.left) * scaleX * 10) / 10;
    const y = Math.round((e.clientY - rect.top) * scaleY * 10) / 10;
    return {
      x: Math.max(0, Math.min(VIEWBOX_W, x)),
      y: Math.max(0, Math.min(VIEWBOX_H, y)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getRelativePoint(e);
    setIsDrawing(true);
    setStrokes((prev) => [...prev, [pt]]);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDrawing || disabled) return;
    e.preventDefault();
    const pt = getRelativePoint(e);
    setStrokes((prev) => {
      if (prev.length === 0) return prev;
      const lastStroke = prev[prev.length - 1];
      const lastPt = lastStroke[lastStroke.length - 1];
      const dx = pt.x - lastPt.x;
      const dy = pt.y - lastPt.y;
      // Downsampling agar ukuran SVG tetap super ringan (~1-2 KB)
      if (dx * dx + dy * dy < 6.25) return prev;
      const updated = [...prev.slice(0, -1), [...lastStroke, pt]];
      return updated;
    });
  };

  const finishStroke = () => {
    if (!isDrawing) return;
    setIsDrawing(false);
    setStrokes((current) => {
      onChange(buildSvgMarkup(current));
      return current;
    });
  };

  const handleClear = () => {
    setStrokes([]);
    onChange(null);
  };

  const handleUndo = () => {
    setStrokes((prev) => {
      const next = prev.slice(0, -1);
      onChange(buildSvgMarkup(next));
      return next;
    });
  };

  const currentSvg = buildSvgMarkup(strokes);
  const sizeKb = currentSvg ? (new Blob([currentSvg]).size / 1024).toFixed(1) : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <div
        style={{
          position: 'relative',
          border: '2px dashed #94a3b8',
          borderRadius: '12px',
          background: disabled ? '#f1f5f9' : '#ffffff',
          overflow: 'hidden',
          touchAction: 'none',
          userSelect: 'none',
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
          style={{
            width: '100%',
            height: '150px',
            display: 'block',
            cursor: disabled ? 'not-allowed' : 'crosshair',
            touchAction: 'none',
          }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishStroke}
          onPointerCancel={finishStroke}
        >
          {/* Garis bantu tanda tangan */}
          <line
            x1="24"
            y1="112"
            x2="336"
            y2="112"
            stroke="#e2e8f0"
            strokeWidth="1.2"
            strokeDasharray="4 4"
          />
          {strokes.map((stroke, idx) => {
            if (stroke.length < 2) return null;
            const d = stroke
              .map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x} ${p.y}`)
              .join(' ');
            return (
              <path
                key={idx}
                d={d}
                fill="none"
                stroke="#0f172a"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            );
          })}
        </svg>

        {strokes.length === 0 && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#94a3b8',
              fontSize: '0.82rem',
              fontWeight: 600,
            }}
          >
            ✍️ Minta Orang Tua / Penerima tanda tangan di sini
          </div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div style={{ fontSize: '0.73rem', color: currentSvg ? '#059669' : '#64748b', fontWeight: 600 }}>
          {currentSvg ? `✓ Tanda tangan siap disimpan (${sizeKb} KB vektor SVG)` : 'Belum ada tanda tangan'}
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <button
            type="button"
            onClick={handleUndo}
            disabled={disabled || strokes.length === 0}
            style={{
              padding: '4px 10px',
              borderRadius: '6px',
              border: '1px solid #cbd5e1',
              background: '#ffffff',
              color: '#475569',
              fontSize: '0.74rem',
              fontWeight: 700,
              cursor: disabled || strokes.length === 0 ? 'not-allowed' : 'pointer',
              opacity: disabled || strokes.length === 0 ? 0.5 : 1,
            }}
          >
            ↩️ Undo
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={disabled || strokes.length === 0}
            style={{
              padding: '4px 10px',
              borderRadius: '6px',
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#b91c1c',
              fontSize: '0.74rem',
              fontWeight: 700,
              cursor: disabled || strokes.length === 0 ? 'not-allowed' : 'pointer',
              opacity: disabled || strokes.length === 0 ? 0.5 : 1,
            }}
          >
            🗑️ Ulangi TTD
          </button>
        </div>
      </div>
    </div>
  );
}
