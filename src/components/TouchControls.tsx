import React, { useEffect, useRef } from 'react';

interface TouchControlsProps {
  hasBall: boolean;
  isReceivingPass?: boolean;
  forceVisible?: boolean;
  accent?: 'gold' | 'cyan';
  onMoveChange: (mx: number, mz: number) => void;
  onShootHold: (held: boolean) => void;
  onPass: () => void;
  onPassHold?: (held: boolean) => void;
  onThrough?: () => void;
  onThroughHold?: (held: boolean) => void;
  onLobPass?: () => void;
  onLobPassHold?: (held: boolean) => void;
  onLobThrough?: () => void;
  onLobHold?: (held: boolean) => void;
  onSwitch: () => void;
  onSkill: () => void;
  onSprint: (held: boolean) => void;
  onPressHold: (held: boolean) => void;
  onTackle: () => void;
  onSlide: () => void;
  superShotReady?: boolean;
  onSuperShot?: () => void;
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
  isReceivingPass = false,
  forceVisible = false,
  accent = 'gold',
  onMoveChange,
  onShootHold,
  onPass,
  onPassHold,
  onThrough,
  onThroughHold,
  onLobPass,
  onLobPassHold,
  onLobThrough,
  onLobHold,
  onSwitch,
  onSkill,
  onSprint,
  onPressHold,
  onTackle,
  onSlide,
  superShotReady = false,
  onSuperShot,
}) => {
  const padRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const activeIdRef = useRef<number | null>(null);
  const shootHoldRef = useRef(onShootHold);
  const passHoldRef = useRef(onPassHold);
  const throughHoldRef = useRef(onThroughHold);
  const lobPassHoldRef = useRef(onLobPassHold);
  const pressHoldRef = useRef(onPressHold);
  const sprintRef = useRef(onSprint);
  const lobHoldRef = useRef(onLobHold);
  const lobHeldRef = useRef(false);
  const passActiveModeRef = useRef<'pass' | 'lobPass' | null>(null);

  const inAttackContext = hasBall || isReceivingPass;

  useEffect(() => {
    shootHoldRef.current = onShootHold;
    passHoldRef.current = onPassHold;
    throughHoldRef.current = onThroughHold;
    lobPassHoldRef.current = onLobPassHold;
    pressHoldRef.current = onPressHold;
    sprintRef.current = onSprint;
    lobHoldRef.current = onLobHold;
  }, [onShootHold, onPassHold, onThroughHold, onLobPassHold, onPressHold, onSprint, onLobHold]);

  // Clear opposite-phase held buttons only when attacking/defending context changes so nothing sticks
  useEffect(() => {
    if (inAttackContext) {
      pressHoldRef.current(false);
    } else {
      shootHoldRef.current(false);
      passHoldRef.current?.(false);
      throughHoldRef.current?.(false);
      lobPassHoldRef.current?.(false);
      passActiveModeRef.current = null;
      lobHeldRef.current = false;
      lobHoldRef.current?.(false);
    }
  }, [inAttackContext]);

  useEffect(() => {
    return () => {
      shootHoldRef.current(false);
      passHoldRef.current?.(false);
      throughHoldRef.current?.(false);
      lobPassHoldRef.current?.(false);
      pressHoldRef.current(false);
      sprintRef.current(false);
      passActiveModeRef.current = null;
      lobHeldRef.current = false;
      lobHoldRef.current?.(false);
    };
  }, []);

  const setLobHeld = (held: boolean) => {
    lobHeldRef.current = held;
    onLobHold?.(held);
  };

  const releasePassBtn = () => {
    if (passActiveModeRef.current === 'lobPass') {
      onLobPassHold?.(false);
    } else if (passActiveModeRef.current === 'pass') {
      onPassHold?.(false);
    }
    passActiveModeRef.current = null;
  };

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
          className={`w-12 h-12 rounded-full border-2 border-white/90 shadow-lg transition-transform duration-75 ${
            accent === 'cyan' ? 'bg-[#38bdf8]' : 'bg-[#f2b72c]'
          }`}
        />
      </div>

      {/* Right Thumb Action Buttons */}
      <div className="pointer-events-auto flex flex-col items-end gap-2.5">
        {inAttackContext ? (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Hold for lob modifier"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(10);
                  setLobHeld(true);
                }}
                onPointerUp={() => setLobHeld(false)}
                onPointerCancel={() => setLobHeld(false)}
                onPointerLeave={() => setLobHeld(false)}
                className="w-12 h-12 rounded-full bg-[#0f766e]/80 active:bg-[#14b8a6] border border-white/35 text-white font-display font-bold text-[10px] tracking-wider cursor-pointer touch-none"
              >
                LOB
              </button>
              <button
                type="button"
                aria-label="Hold for through ball"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(14);
                  if (onThroughHold) {
                    onThroughHold(true);
                  } else if (lobHeldRef.current && onLobThrough) {
                    onLobThrough();
                  } else {
                    onThrough?.();
                  }
                }}
                onPointerUp={() => onThroughHold?.(false)}
                onPointerCancel={() => onThroughHold?.(false)}
                onPointerLeave={() => onThroughHold?.(false)}
                className="w-12 h-12 rounded-full bg-[#7c3aed]/85 active:bg-[#8b5cf6] border border-white/35 text-white font-display font-bold text-[10px] tracking-wider cursor-pointer touch-none"
              >
                THRU
              </button>
              <button
                type="button"
                aria-label="Hold for cross or lob pass"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(14);
                  if (onLobPassHold) {
                    onLobPassHold(true);
                  } else {
                    onLobPass?.();
                  }
                }}
                onPointerUp={() => onLobPassHold?.(false)}
                onPointerCancel={() => onLobPassHold?.(false)}
                onPointerLeave={() => onLobPassHold?.(false)}
                className="w-12 h-12 rounded-full bg-[#0369a1]/85 active:bg-[#0284c7] border border-white/35 text-white font-display font-bold text-[10px] tracking-wider cursor-pointer touch-none"
              >
                CROSS
              </button>
            </div>
            <div className="flex items-center gap-3">
              {superShotReady && onSuperShot && (
                <button
                  type="button"
                  aria-label="Fire Super Striker Shot"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    haptic(30);
                    onSuperShot();
                  }}
                  className="w-14 h-14 rounded-full bg-gradient-to-br from-[#ff6a00] to-[#dc2626] active:brightness-110 border-2 border-[#ffd60a] text-white font-display font-extrabold text-[10px] tracking-wider shadow-lg cursor-pointer touch-none"
                >
                  SUPER
                </button>
              )}
              <button
                type="button"
                aria-label="Sprint"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(10);
                  onSprint(true);
                }}
                onPointerUp={() => onSprint(false)}
                onPointerCancel={() => onSprint(false)}
                onPointerLeave={() => onSprint(false)}
                className="w-14 h-14 rounded-full bg-[#090b0f]/75 active:bg-white/25 border border-white/30 text-white font-display font-bold text-xs tracking-wider cursor-pointer touch-none"
              >
                RUN
              </button>
              <button
                type="button"
                aria-label="Skill move"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(18);
                  onSkill();
                }}
                className="w-14 h-14 rounded-full bg-[#2f80ed]/85 active:bg-[#2f80ed] border border-white/35 text-white font-display font-bold text-xs tracking-wider cursor-pointer touch-none"
              >
                SKILL
              </button>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Hold to charge pass"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(14);
                  if (lobHeldRef.current && onLobPassHold) {
                    passActiveModeRef.current = 'lobPass';
                    onLobPassHold(true);
                  } else if (onPassHold) {
                    passActiveModeRef.current = 'pass';
                    onPassHold(true);
                  } else if (lobHeldRef.current && onLobPass) {
                    onLobPass();
                  } else {
                    onPass();
                  }
                }}
                onPointerUp={releasePassBtn}
                onPointerCancel={releasePassBtn}
                onPointerLeave={releasePassBtn}
                className="w-16 h-16 rounded-full bg-[#1a202c]/85 active:bg-white/30 border-2 border-white/40 text-white font-display font-bold text-sm tracking-wide cursor-pointer touch-none"
              >
                PASS
              </button>
              <button
                type="button"
                aria-label="Hold to shoot"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(22);
                  onShootHold(true);
                }}
                onPointerUp={() => onShootHold(false)}
                onPointerCancel={() => onShootHold(false)}
                onPointerLeave={() => onShootHold(false)}
                className={`w-[72px] h-[72px] rounded-full active:brightness-110 border-2 border-white/90 text-[#090b0f] font-display font-extrabold text-sm tracking-wide shadow-xl cursor-pointer touch-none ${
                  accent === 'cyan' ? 'bg-[#38bdf8]' : 'bg-[#f2b72c]'
                }`}
              >
                SHOOT
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Hold to press and jockey"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(10);
                  onPressHold(true);
                }}
                onPointerUp={() => onPressHold(false)}
                onPointerCancel={() => onPressHold(false)}
                onPointerLeave={() => onPressHold(false)}
                className="w-14 h-14 rounded-full bg-[#0f766e]/85 active:bg-[#14b8a6] border border-white/35 text-white font-display font-bold text-[11px] tracking-wider cursor-pointer touch-none"
              >
                PRESS
              </button>
              <button
                type="button"
                aria-label="Slide tackle"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(20);
                  onSlide();
                }}
                className="w-14 h-14 rounded-full bg-[#d9532f]/90 active:bg-[#e86642] border border-white/35 text-white font-display font-bold text-[11px] tracking-wider cursor-pointer touch-none"
              >
                SLIDE
              </button>
            </div>
            <div className="flex items-center gap-3">
              <button
                type="button"
                aria-label="Switch defender"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(12);
                  onSwitch();
                }}
                className="w-16 h-16 rounded-full bg-[#1a202c]/85 active:bg-white/30 border-2 border-white/40 text-white font-display font-bold text-xs tracking-wide cursor-pointer touch-none"
              >
                SWITCH
              </button>
              <button
                type="button"
                aria-label="Standing tackle"
                onPointerDown={(e) => {
                  e.preventDefault();
                  haptic(22);
                  onTackle();
                }}
                className={`w-[72px] h-[72px] rounded-full active:brightness-110 border-2 border-white/90 text-[#090b0f] font-display font-extrabold text-xs tracking-wide shadow-xl cursor-pointer touch-none ${
                  accent === 'cyan' ? 'bg-[#38bdf8]' : 'bg-[#f2b72c]'
                }`}
              >
                TACKLE
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
