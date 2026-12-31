import React, { useRef } from 'react';

interface TouchControlsProps {
  hasBall: boolean;
  forceVisible?: boolean;
  onMoveChange: (mx: number, mz: number) => void;
  onShootHold: (held: boolean) => void;
  onPass: () => void;
  onSkill: () => void;
  onSprint: (held: boolean) => void;
}

function haptic(ms = 14) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  } catch {
    // ignore unsupported vibration API
  }
}

export const TouchControls: React.FC<TouchControlsProps> = ({
  hasBall,
  forceVisible = false,
  onMoveChange,
  onShootHold,
  onPass,
  onSkill,
  onSprint,
}) => {
  const padRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<number | null>(null);

  const handlePadMove = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const maxR = rect.width * 0.4;
    let dx = clientX - cx;
    let dy = clientY - cy;
    const dist = Math.hypot(dx, dy);
    if (dist > maxR) {
      dx = (dx / dist) * maxR;
      dy = (dy / dist) * maxR;
    }
    if (knobRef.current) {
      knobRef.current.style.transform = `translate(${dx}px, ${dy}px)`;
    }
    const nx = dx / maxR;
    const ny = dy / maxR;
    const nMag = Math.hypot(nx, ny);
    if (nMag < 0.06) {
      onMoveChange(0, 0);
    } else {
      const scaled = (nMag - 0.06) / 0.94;
      onMoveChange((nx / nMag) * scaled, (ny / nMag) * scaled);
    }
  };

  const resetPad = () => {
    activeIdRef.current = null;
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate(0px, 0px)';
    }
    onMoveChange(0, 0);
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-4 pb-safe z-30 flex items-end justify-between px-5 touch-none-select ${
        forceVisible ? 'flex' : 'flex lg:hidden'
      }`}
    >
      {/* Left Virtual Joystick */}
      <div
        ref={padRef}
        role="application"
        aria-label="Movement joystick"
        onPointerDown={(e) => {
          activeIdRef.current = e.pointerId;
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          handlePadMove(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (activeIdRef.current === e.pointerId) {
            handlePadMove(e.clientX, e.clientY);
          }
        }}
        onPointerUp={resetPad}
        onPointerCancel={resetPad}
        className="pointer-events-auto w-32 h-32 rounded-full bg-[#090b0f]/60 border-2 border-white/25 flex items-center justify-center shadow-xl"
      >
        <div
          ref={knobRef}
          className="w-12 h-12 rounded-full bg-[#f2b72c] border-2 border-white/90 shadow-lg transition-transform duration-75"
        />
      </div>

      {/* Right Thumb Action Buttons */}
      <div className="pointer-events-auto flex flex-col items-end gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              haptic(10);
              onSprint(true);
            }}
            onPointerUp={() => onSprint(false)}
            onPointerCancel={() => onSprint(false)}
            onPointerLeave={() => onSprint(false)}
            className="w-14 h-14 rounded-full bg-[#090b0f]/75 active:bg-white/25 border border-white/30 text-white font-display font-bold text-xs tracking-wider cursor-pointer"
          >
            RUN
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              haptic(18);
              onSkill();
            }}
            className="w-14 h-14 rounded-full bg-[#2f80ed]/85 active:bg-[#2f80ed] border border-white/35 text-white font-display font-bold text-xs tracking-wider cursor-pointer"
          >
            SKILL
          </button>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              haptic(14);
              onPass();
            }}
            className="w-16 h-16 rounded-full bg-[#1a202c]/85 active:bg-white/30 border-2 border-white/40 text-white font-display font-bold text-sm tracking-wide cursor-pointer"
          >
            {hasBall ? 'PASS' : 'SWAP'}
          </button>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              haptic(22);
              onShootHold(true);
            }}
            onPointerUp={() => onShootHold(false)}
            onPointerCancel={() => onShootHold(false)}
            onPointerLeave={() => onShootHold(false)}
            className="w-[72px] h-[72px] rounded-full bg-[#f2b72c] active:brightness-110 border-2 border-white/90 text-[#090b0f] font-display font-extrabold text-sm tracking-wide shadow-xl cursor-pointer"
          >
            {hasBall ? 'SHOOT' : 'TACKLE'}
          </button>
        </div>
      </div>
    </div>
  );
};
