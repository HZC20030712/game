import type { ArcadeGame } from './arcade-data';

interface GameCoverProps {
  game: ArcadeGame;
  size?: 'large' | 'standard';
}

function MotifGlyph({
  motif,
  accent,
}: {
  motif: ArcadeGame['motif'];
  accent: string;
}) {
  switch (motif) {
    case 'bolt':
      return (
        <path
          d="M54 12L26 52h18l-8 36 32-44H50l4-32z"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      );
    case 'flame':
      return (
        <path
          d="M48 12c12 14 24 26 24 44a24 24 0 11-48 0c0-10 5-18 11-26 1 7 5 11 9 11-2-11 0-21 4-29z"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      );
    case 'crown':
      return (
        <path
          d="M16 68L22 28l18 16 8-22 8 22 18-16 6 40H16z"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      );
    case 'planet':
      return (
        <>
          <circle
            cx="48"
            cy="48"
            r="22"
            fill={accent}
            stroke="#ffffff"
            strokeWidth="3.5"
          />
          <ellipse
            cx="48"
            cy="48"
            rx="38"
            ry="11"
            fill="none"
            stroke="#ffffff"
            strokeWidth="3.5"
            transform="rotate(-20 48 48)"
          />
        </>
      );
    case 'sword':
      return (
        <path
          d="M72 16L36 52l-10-4-6 6 12 12-10 10 6 6 10-10 12 12 6-6-4-10 36-36-16-16z"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3"
          strokeLinejoin="round"
        />
      );
    case 'car':
      return (
        <>
          <path
            d="M18 56l8-20h44l8 20v14H18V56z"
            fill={accent}
            stroke="#ffffff"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <circle cx="30" cy="70" r="8" fill="#0b0510" stroke="#fff" strokeWidth="3" />
          <circle cx="66" cy="70" r="8" fill="#0b0510" stroke="#fff" strokeWidth="3" />
        </>
      );
    case 'ghost':
      return (
        <>
          <path
            d="M24 76V46a24 24 0 1148 0v30l-8-8-8 8-8-8-8 8-8-8-8 8z"
            fill={accent}
            stroke="#ffffff"
            strokeWidth="3.5"
            strokeLinejoin="round"
          />
          <circle cx="39" cy="44" r="4.5" fill="#0b0510" />
          <circle cx="57" cy="44" r="4.5" fill="#0b0510" />
        </>
      );
    case 'cube':
      return (
        <>
          <polygon
            points="48,14 78,30 48,46 18,30"
            fill={accent}
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <polygon
            points="18,30 48,46 48,80 18,64"
            fill="rgba(255,255,255,0.28)"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinejoin="round"
          />
          <polygon
            points="78,30 48,46 48,80 78,64"
            fill="rgba(0,0,0,0.25)"
            stroke="#ffffff"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </>
      );
    case 'crystal':
      return (
        <polygon
          points="48,12 74,40 48,84 22,40"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      );
    case 'target':
      return (
        <>
          <circle
            cx="48"
            cy="48"
            r="30"
            fill="none"
            stroke="#ffffff"
            strokeWidth="4"
          />
          <circle
            cx="48"
            cy="48"
            r="18"
            fill="none"
            stroke={accent}
            strokeWidth="5"
          />
          <circle cx="48" cy="48" r="7" fill="#ffffff" />
        </>
      );
    case 'wave':
      return (
        <path
          d="M12 58c10-18 22-18 32 0s22 18 32 0 10-18 10-18"
          fill="none"
          stroke={accent}
          strokeWidth="8"
          strokeLinecap="round"
        />
      );
    default:
      return (
        <path
          d="M48 12l10 22 24 3-18 16 5 24-21-12-21 12 5-24-18-16 24-3 10-22z"
          fill={accent}
          stroke="#ffffff"
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
      );
  }
}

export function GameCover({ game, size = 'standard' }: GameCoverProps) {
  const [c1, c2, c3] = game.gradient;
  const isLarge = size === 'large';

  return (
    <div
      className="relative h-full w-full overflow-hidden select-none"
      style={{
        background: `linear-gradient(155deg, ${c1} 0%, ${c2} 52%, ${c3} 100%)`,
      }}
    >
      {/* Atmospheric radial glow */}
      <div
        className="pointer-events-none absolute -top-10 -right-10 h-36 w-36 rounded-full opacity-45 blur-2xl"
        style={{ background: game.accent }}
      />
      <div
        className="pointer-events-none absolute -bottom-12 -left-10 h-36 w-36 rounded-full opacity-35 blur-2xl"
        style={{ background: c1 }}
      />

      {/* Subtle diagonal arcade halftone sheen */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            'radial-gradient(rgba(255,255,255,0.65) 1px, transparent 1px)',
          backgroundSize: '12px 12px',
        }}
      />

      {/* Center focal emblem */}
      <div className="absolute inset-0 flex items-center justify-center pt-5">
        <svg
          viewBox="0 0 96 96"
          className={
            isLarge
              ? 'h-24 w-24 drop-shadow-[0_10px_18px_rgba(0,0,0,0.45)] transition-transform duration-300 group-hover/thumb:scale-110'
              : 'h-16 w-16 drop-shadow-[0_8px_14px_rgba(0,0,0,0.45)] transition-transform duration-300 group-hover/thumb:scale-110'
          }
          aria-hidden="true"
        >
          <MotifGlyph motif={game.motif} accent={game.accent} />
        </svg>
      </div>

      {/* Top baked-in arcade poster title (matches Astrocade cover typography) */}
      <div className="absolute inset-x-0 top-0 bg-gradient-to-b from-black/55 via-black/25 to-transparent px-2.5 pt-3 pb-6 text-center">
        <div
          className={
            isLarge
              ? 'font-extrabold tracking-tight uppercase leading-[1.05] text-lg drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]'
              : 'font-extrabold tracking-tight uppercase leading-[1.08] text-xs drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]'
          }
          style={{ color: game.titleColor }}
        >
          {game.title}
        </div>
        <div
          className={
            isLarge
              ? 'mt-1 text-[11px] font-bold tracking-wide text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]'
              : 'mt-0.5 text-[9px] font-semibold tracking-wide text-white/85 drop-shadow-[0_1px_2px_rgba(0,0,0,0.8)]'
          }
        >
          {game.tagline}
        </div>
      </div>

      {/* Bottom vignette */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-black/60 to-transparent" />
    </div>
  );
}
