import React, { useState } from 'react';
import { Download, MoreVertical, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showGuide, setShowGuide] = useState(false);
  const [isPrompting, setIsPrompting] = useState(false);

  const runInstall = async () => {
    setIsPrompting(true);
    window.dispatchEvent(new CustomEvent('kino:pwa-installing', { detail: true }));
    try {
      const accepted = await install();
      if (accepted) {
        setShowGuide(false);
      }
    } finally {
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('kino:pwa-installing', { detail: false }));
        setIsPrompting(false);
      }, 1500);
    }
  };

  const handleClick = async () => {
    if (isPrompting) return;
    if (isInstallable) {
      await runInstall();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {!isOnline && (
        <span
          title="Mode Offline — KINO tetap berjalan penuh tanpa internet"
          className="h-9 px-2 border border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] font-mono text-[10px] flex items-center gap-1 whitespace-nowrap shrink-0"
        >
          <WifiOff className="w-3 h-3 text-[#DC2626]" strokeWidth={1.75} />
          <span className="hidden md:inline">OFFLINE</span>
        </span>
      )}

      {/* Automatically hidden once running in standalone installed PWA mode */}
      {!isInstalled && (
        <button
          type="button"
          onClick={handleClick}
          disabled={isPrompting}
          title="Instal KINO ke Layar Utama (PWA)"
          aria-label="Instal aplikasi KINO ke Layar Utama"
          className={`h-9 px-2 sm:px-2.5 border transition flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 active:scale-[0.97] disabled:opacity-70 ${
            isInstallable
              ? 'border-[#0F172A] bg-[#0F172A] text-white hover:bg-slate-800'
              : 'border-[#0F172A] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
          }`}
        >
          <Download
            className={`w-3.5 h-3.5 ${isInstallable ? 'text-[#FCA5A5]' : 'text-[#DC2626]'}`}
            strokeWidth={1.9}
          />
          <span>{isPrompting ? 'Memasang...' : 'Install'}</span>
        </button>
      )}

      {/* Device-Aware Add to Home Screen Modal (iOS Safari / Non-Chromium Android / Desktop) */}
      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pasang KINO ke Layar Utama"
          onClick={() => setShowGuide(false)}
          className="fixed inset-0 z-50 bg-[#09090B]/70 flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-white border border-[#E2E8F0] overflow-hidden"
          >
            {/* Header */}
            <div className="bg-optical-grid border-b border-[#E2E8F0] px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-[#DC2626]" strokeWidth={1.75} />
                <h2 className="text-sm font-semibold tracking-tight text-[#0F172A]">
                  Tambah KINO ke Layar Utama
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Tutup panduan instalasi"
                className="w-8 h-8 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] flex items-center justify-center text-[#0F172A]"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.75} />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 flex flex-col gap-3 text-xs text-[#0F172A]">
              <p className="text-[#64748B] leading-relaxed">
                Pasang <strong className="text-[#0F172A]">KINO</strong> seperti aplikasi kamera
                asli di layar utama HP Anda — layar penuh tanpa bilah browser dan tetap bisa dipakai
                secara offline.
              </p>

              {isInstallable ? (
                <button
                  type="button"
                  disabled={isPrompting}
                  onClick={runInstall}
                  className="w-full h-11 bg-[#0F172A] hover:bg-slate-800 disabled:opacity-70 text-white text-xs font-semibold flex items-center justify-center gap-2 transition"
                >
                  <Download className="w-4 h-4 text-[#FCA5A5]" strokeWidth={1.8} />
                  <span>{isPrompting ? 'Memasang...' : 'Instal KINO Sekarang'}</span>
                </button>
              ) : isIOS ? (
                <ol className="flex flex-col gap-2.5 border border-[#E2E8F0] bg-[#F8FAFC] p-3 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">01.</span>
                    <span>
                      Buka halaman ini di <strong>Safari</strong>, lalu ketuk ikon{' '}
                      <Share className="inline w-3.5 h-3.5 mx-0.5 align-text-bottom" />{' '}
                      <strong>Share</strong> di bagian bawah layar.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">02.</span>
                    <span>
                      Gulir ke bawah dan pilih <strong>Add to Home Screen</strong> (Tambah ke Layar
                      Utama).
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">03.</span>
                    <span>
                      Ketuk <strong>Add / Tambah</strong> di pojok kanan atas.
                    </span>
                  </li>
                </ol>
              ) : isAndroid ? (
                <ol className="flex flex-col gap-2.5 border border-[#E2E8F0] bg-[#F8FAFC] p-3 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">01.</span>
                    <span>
                      Pastikan halaman dibuka lewat <strong>Google Chrome</strong> (bukan browser di
                      dalam WhatsApp/Instagram).
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">02.</span>
                    <span>
                      Ketuk ikon menu{' '}
                      <MoreVertical className="inline w-3.5 h-3.5 align-text-bottom" /> di pojok
                      kanan atas browser.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">03.</span>
                    <span>
                      Pilih <strong>Instal aplikasi</strong> atau{' '}
                      <strong>Tambahkan ke layar utama</strong>, lalu ketuk <strong>Instal</strong>.
                    </span>
                  </li>
                </ol>
              ) : (
                <ol className="flex flex-col gap-2 border border-[#E2E8F0] bg-[#F8FAFC] p-3 leading-relaxed">
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">01.</span>
                    <span>
                      Klik ikon <strong>Install</strong> di sisi kanan bilah alamat Chrome/Edge.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[#DC2626]">02.</span>
                    <span>
                      Konfirmasi <strong>Install</strong> untuk menambahkan KINO sebagai aplikasi
                      desktop.
                    </span>
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="h-10 w-full border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] transition"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
