import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface OfflineBannerProps {
  compact?: boolean;
}

export const OfflineBanner: React.FC<OfflineBannerProps> = ({ compact = false }) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      className={`flex items-center gap-2 rounded-lg bg-[#1c1608] border border-[#f2b72c]/45 text-[#ffe08a] text-xs font-medium ${
        compact ? 'px-2.5 py-1' : 'px-3.5 py-2'
      }`}
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0 text-[#f2b72c]" />
      <span>{compact ? 'Offline Play' : 'Offline Mode — matches and Respect save locally'}</span>
    </div>
  );
};
