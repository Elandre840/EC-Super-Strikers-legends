import React from 'react';

interface ClubBadgeProps {
  shortName: string;
  primaryHex: string;
  secondaryHex: string;
  size?: number;
}

export const ClubBadge: React.FC<ClubBadgeProps> = ({
  shortName,
  primaryHex,
  secondaryHex,
  size = 44,
}) => {
  const isLightSecondary = secondaryHex.toLowerCase() === '#f6f4ee' || secondaryHex.toLowerCase() === '#f5f5f5';
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-label={`${shortName} crest`}
      className="shrink-0"
    >
      <path
        d="M32 4L56 13V33C56 46 45 55 32 60C19 55 8 46 8 33V13L32 4Z"
        fill={secondaryHex}
        stroke={primaryHex}
        strokeWidth="3.5"
      />
      <path
        d="M14 17L50 17L50 32C50 42 42 49 32 53C22 49 14 42 14 32V17Z"
        fill={primaryHex}
        fillOpacity="0.22"
      />
      <path
        d="M12 24L52 24"
        stroke={primaryHex}
        strokeWidth="2.5"
        strokeOpacity="0.9"
      />
      <text
        x="32"
        y="40"
        textAnchor="middle"
        fill={isLightSecondary ? '#111827' : '#f6f4ee'}
        fontFamily="Barlow Condensed, sans-serif"
        fontWeight="800"
        fontSize="18"
        letterSpacing="1"
      >
        {shortName.slice(0, 3).toUpperCase()}
      </text>
    </svg>
  );
};
