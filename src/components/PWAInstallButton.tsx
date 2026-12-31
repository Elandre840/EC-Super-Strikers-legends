import React, { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { isNativeApp } from '../utils/platform';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled || isNativeApp()) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/18 text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
      >
        <Download className="w-4 h-4 text-[#f2b72c]" />
        Install App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/18 text-white text-sm font-semibold flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <Smartphone className="w-4 h-4 text-[#f2b72c]" />
          Install on iPhone
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 bg-[#090b0f]/86 flex items-center justify-center p-5">
            <div className="hairline-panel rounded-2xl p-6 w-full max-w-sm space-y-4">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-display font-bold text-2xl text-white">
                  Install EC Super Strikers
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="min-w-[40px] min-h-[40px] rounded-lg flex items-center justify-center text-[#a8adba] hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="space-y-2.5 text-sm text-[#c3c8d4] list-decimal list-inside leading-relaxed">
                <li>Tap the <strong className="text-white">Share</strong> button in Safari&rsquo;s toolbar.</li>
                <li>Scroll down and tap <strong className="text-white">Add to Home Screen</strong>.</li>
                <li>Launch <strong className="text-[#f2b72c]">Strikers</strong> from your home screen to play offline.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="gold-button w-full min-h-[44px] py-2.5 rounded-xl text-sm font-bold cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
