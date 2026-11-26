import { useEffect, useState } from 'react';
import { motion } from 'motion/react';
interface StartupSplashProps {
  onComplete: () => void;
}

const EASE_OUT_EXPO: [number, number, number, number] = [0.16, 1, 0.3, 1];

export function StartupSplash({ onComplete }: StartupSplashProps) {
  const [phase, setPhase] = useState<'converge' | 'expand' | 'ready'>('converge');

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setPhase('ready');
      const quickTimer = window.setTimeout(onComplete, 450);
      return () => window.clearTimeout(quickTimer);
    }

    const expandTimer = window.setTimeout(() => setPhase('expand'), 1200);
    const readyTimer = window.setTimeout(() => setPhase('ready'), 2400);
    const doneTimer = window.setTimeout(() => onComplete(), 4500);

    return () => {
      window.clearTimeout(expandTimer);
      window.clearTimeout(readyTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  const isExpanded = phase === 'expand' || phase === 'ready';

  return (
    <motion.div
      key="startup-splash"
      initial={{ opacity: 1 }}
      exit={{
        opacity: 0,
        scale: 1.025,
        transition: { duration: 0.5, ease: EASE_OUT_EXPO },
      }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[#0F1E36] text-white select-none px-6"
      aria-label="Starting EdgeSync India"
    >
      {/* Subtle Architectural Radial Glow */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 0.7 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.2, ease: EASE_OUT_EXPO }}
        className="pointer-events-none absolute w-[520px] h-[520px] rounded-full"
        style={{
          background:
            'radial-gradient(circle, rgba(20, 184, 166, 0.16) 0%, rgba(15, 118, 110, 0.05) 45%, rgba(15, 30, 54, 0) 72%)',
        }}
      />

      {/* Subtle Architectural Hairline Grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.06]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.4) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.4) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage: 'radial-gradient(circle at center, black 20%, transparent 72%)',
          WebkitMaskImage: 'radial-gradient(circle at center, black 20%, transparent 72%)',
        }}
      />

      <div className="relative flex flex-col items-center">
        {/* Sync Signal Pulse Ripple on Expansion */}
        {isExpanded && (
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0.55, scale: 0.65 }}
            animate={{ opacity: 0, scale: 2.15 }}
            transition={{ duration: 1.2, ease: EASE_OUT_EXPO }}
            className="pointer-events-none absolute -top-10 w-24 h-24 rounded-full border border-teal-400/60"
          />
        )}

        {/* Animated Clinical Pulse + Edge Node Emblem */}
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.85 }}
          animate={{
            opacity: 1,
            y: isExpanded ? -4 : 0,
            scale: isExpanded ? 0.92 : 1,
          }}
          transition={{ duration: 0.65, ease: EASE_OUT_EXPO }}
          className="mb-4 relative flex items-center justify-center"
        >
          <svg
            width="68"
            height="40"
            viewBox="0 0 68 40"
            fill="none"
            aria-hidden="true"
            className="overflow-visible"
          >
            {/* Left & Right Edge Terminals */}
            <motion.circle
              cx="8"
              cy="20"
              r="3.2"
              fill="#94A3B8"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.08, ease: EASE_OUT_EXPO }}
            />
            <motion.circle
              cx="60"
              cy="20"
              r="3.2"
              fill="#2DD4BF"
              initial={{ scale: 0, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.45, ease: EASE_OUT_EXPO }}
            />

            {/* Continuous Clinical Heartbeat -> Edge Sync Path */}
            <motion.path
              d="M11 20 H22 L26.5 9.5 L33 31.5 L38.5 14 L42 20 H57"
              stroke="url(#edgesync-pulse-grad)"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={{ pathLength: 0, opacity: 0.2 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: 0.78, delay: 0.12, ease: [0.4, 0, 0.2, 1] }}
            />

            <defs>
              <linearGradient id="edgesync-pulse-grad" x1="8" y1="20" x2="60" y2="20" gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="#94A3B8" />
                <stop offset="45%" stopColor="#2DD4BF" />
                <stop offset="100%" stopColor="#5EEAD4" />
              </linearGradient>
            </defs>
          </svg>
        </motion.div>

        {/* Bold Monogram ES -> EdgeSync Typographic Unfold */}
        <motion.div
          initial={{ opacity: 0, y: 10, scale: 0.94 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.55, delay: 0.15, ease: EASE_OUT_EXPO }}
          className="inline-flex items-baseline text-5xl sm:text-6xl md:text-[68px] font-bold tracking-tight leading-[1.22]"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          <span className="text-white">E</span>
          <motion.span
            initial={{ width: 0, opacity: 0 }}
            animate={{
              width: isExpanded ? 'auto' : 0,
              opacity: isExpanded ? 1 : 0,
            }}
            transition={{
              width: { duration: 0.7, ease: EASE_OUT_EXPO },
              opacity: { duration: 0.42, delay: isExpanded ? 0.14 : 0, ease: 'easeOut' },
            }}
            className="inline-block overflow-x-clip overflow-y-visible whitespace-nowrap align-baseline pb-[0.16em] -mb-[0.16em] text-white"
          >
            dge
          </motion.span>
          <span className="text-teal-400">S</span>
          <motion.span
            initial={{ width: 0, opacity: 0 }}
            animate={{
              width: isExpanded ? 'auto' : 0,
              opacity: isExpanded ? 1 : 0,
            }}
            transition={{
              width: { duration: 0.7, ease: EASE_OUT_EXPO },
              opacity: { duration: 0.42, delay: isExpanded ? 0.2 : 0, ease: 'easeOut' },
            }}
            className="inline-block overflow-x-clip overflow-y-visible whitespace-nowrap align-baseline pb-[0.16em] -mb-[0.16em] text-teal-400"
          >
            ync
          </motion.span>
        </motion.div>

        {/* Precision Accent Rule + Tagline */}
        <motion.div
          initial={{ scaleX: 0, opacity: 0 }}
          animate={{
            scaleX: isExpanded ? 1 : 0,
            opacity: isExpanded ? 1 : 0,
          }}
          transition={{ duration: 0.65, delay: isExpanded ? 0.22 : 0, ease: EASE_OUT_EXPO }}
          className="mt-4 h-[2px] w-36 origin-center rounded-full bg-gradient-to-r from-transparent via-teal-400 to-transparent"
        />

        <motion.div
          initial={{ opacity: 0, y: 8, letterSpacing: '0.26em' }}
          animate={{
            opacity: phase === 'ready' ? 1 : isExpanded ? 0.65 : 0,
            y: isExpanded ? 0 : 8,
            letterSpacing: isExpanded ? '0.18em' : '0.26em',
          }}
          transition={{ duration: 0.65, delay: isExpanded ? 0.28 : 0, ease: EASE_OUT_EXPO }}
          className="mt-3.5 text-[11px] sm:text-xs font-semibold uppercase text-slate-300 text-center"
        >
          India · Offline-First Hospital Network
        </motion.div>
      </div>

      {/* Minimal Bottom Sync Readiness Sweep */}
      <div
        aria-hidden="true"
        className="absolute bottom-8 left-1/2 -translate-x-1/2 w-40 h-[2px] rounded-full bg-slate-800 overflow-hidden"
      >
        <motion.div
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 3.1, ease: [0.22, 1, 0.36, 1] }}
          className="h-full w-full origin-left bg-gradient-to-r from-teal-600 via-teal-400 to-teal-200"
        />
      </div>
    </motion.div>
  );
}
