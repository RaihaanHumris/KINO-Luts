import React, { useEffect, useState } from 'react';
import { Check, Download, Share2, Trash2, X } from 'lucide-react';
import type { CapturedPhoto } from '../lib/types';

interface PhotoPreviewModalProps {
  photos: CapturedPhoto[];
  selectedPhotoId: string | null;
  onSelectPhoto: (id: string) => void;
  onDeletePhoto: (id: string) => void;
  onDeleteAllPhotos: () => void;
  onClose: () => void;
  onNotify: (text: string, type?: 'info' | 'success' | 'error') => void;
}

function buildFilename(photo: CapturedPhoto): string {
  const d = new Date(photo.timestamp);
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(
    d.getHours()
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const cleanCode = photo.lutCode.replace(/[^A-Z0-9-]/gi, '').toUpperCase() || 'LUT';
  return `KINO-${cleanCode}-${stamp}.jpg`;
}

export const PhotoPreviewModal: React.FC<PhotoPreviewModalProps> = ({
  photos,
  selectedPhotoId,
  onSelectPhoto,
  onDeletePhoto,
  onDeleteAllPhotos,
  onClose,
  onNotify,
}) => {
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const activePhoto =
    photos.find((p) => p.id === selectedPhotoId) ?? photos[0] ?? null;

  useEffect(() => {
    setJustSaved(false);
    setConfirmClearAll(false);
  }, [activePhoto?.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  if (!activePhoto) return null;

  const isIOS =
    typeof navigator !== 'undefined' &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));

  const canUseWebShare = (() => {
    if (
      typeof navigator === 'undefined' ||
      typeof navigator.share !== 'function' ||
      typeof navigator.canShare !== 'function'
    ) {
      return false;
    }
    try {
      const testFile = new File([activePhoto.blob], buildFilename(activePhoto), {
        type: 'image/jpeg',
      });
      return navigator.canShare({ files: [testFile] });
    } catch {
      return false;
    }
  })();

  const triggerDownload = (photo: CapturedPhoto) => {
    const filename = buildFilename(photo);
    const link = document.createElement('a');
    link.href = photo.url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return filename;
  };

  const handleDownloadNow = () => {
    try {
      const filename = triggerDownload(activePhoto);
      setJustSaved(true);
      onNotify(`Foto diunduh ke galeri (${filename})`, 'success');
    } catch {
      onNotify('Gagal mengunduh foto ke perangkat.', 'error');
    }
  };

  const handleShareToGallery = async () => {
    setIsSaving(true);
    const filename = buildFilename(activePhoto);

    try {
      if (canUseWebShare) {
        const file = new File([activePhoto.blob], filename, { type: 'image/jpeg' });
        try {
          await navigator.share({
            files: [file],
            title: 'KINO Photo',
          });
          setJustSaved(true);
          onNotify(
            isIOS
              ? 'Menu simpan dibuka — pilih "Save Image" ke Apple Photos.'
              : 'Foto siap dibagikan atau disimpan.',
            'success'
          );
          return;
        } catch (err) {
          // If user dismissed iOS/Android share sheet, do not force fallback download
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Otherwise fall through to automatic download
        }
      }

      triggerDownload(activePhoto);
      setJustSaved(true);
      onNotify(`Foto disimpan sebagai ${filename}`, 'success');
    } catch {
      onNotify('Gagal menyimpan foto ke perangkat.', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const fileSizeMb = (activePhoto.blob.size / (1024 * 1024)).toFixed(2);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pratinjau dan Simpan Foto"
      className="fixed inset-0 z-50 bg-white flex flex-col h-[100dvh] w-full overflow-hidden"
    >
      {/* Top Modal Bar */}
      <div className="h-12 shrink-0 bg-optical-grid border-b border-[#E2E8F0] px-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-xs font-semibold tracking-tight text-[#0F172A]">
            Pratinjau Foto
          </span>
          <span className="text-[#CBD5E1]" aria-hidden="true">
            ·
          </span>
          <span className="font-mono text-[11px] font-medium text-[#DC2626] truncate">
            {activePhoto.lutCode}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onDeletePhoto(activePhoto.id)}
            title="Hapus foto ini"
            aria-label="Hapus foto ini"
            className="h-9 px-2.5 border border-[#E2E8F0] bg-white hover:border-[#DC2626] hover:text-[#DC2626] flex items-center gap-1.5 text-xs font-medium text-[#64748B] transition whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>Hapus</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup pratinjau"
            className="w-9 h-9 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] flex items-center justify-center text-[#0F172A] transition"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>
      </div>

      {/* Center High-Contrast Obsidian Photo Stage */}
      <div className="flex-1 min-h-0 bg-[#09090B] flex items-center justify-center p-4 sm:p-6 overflow-hidden">
        <img
          src={activePhoto.url}
          alt={`KINO ${activePhoto.lutCode} (${activePhoto.width}x${activePhoto.height})`}
          referrerPolicy="no-referrer"
          className="max-w-full max-h-full object-contain ring-1 ring-white/10"
        />
      </div>

      {/* Bottom Metadata + Session Strip + Save Action */}
      <div className="shrink-0 bg-optical-grid border-t border-[#E2E8F0] px-4 sm:px-6 pt-3 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
        <div className="max-w-2xl mx-auto flex flex-col gap-3">
          {/* Session Filmstrip (shown when multiple shots captured in session) */}
          {photos.length > 1 && (
            <div className="flex items-center justify-between gap-2 pb-0.5">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0">
                {photos.map((photo) => {
                  const isSelected = photo.id === activePhoto.id;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      onClick={() => onSelectPhoto(photo.id)}
                      className={`relative w-11 h-11 shrink-0 overflow-hidden border transition ${
                        isSelected ? 'border-[#DC2626] ring-1 ring-[#DC2626]' : 'border-[#E2E8F0] opacity-70 hover:opacity-100'
                      }`}
                    >
                      <img
                        src={photo.url}
                        alt={photo.lutCode}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </button>
                  );
                })}
              </div>

              {confirmClearAll ? (
                <button
                  type="button"
                  onClick={onDeleteAllPhotos}
                  className="h-8 px-2.5 bg-[#DC2626] text-white font-mono text-[10px] font-medium whitespace-nowrap shrink-0 transition"
                >
                  Konfirmasi Hapus ({photos.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(true)}
                  className="h-8 px-2.5 border border-[#E2E8F0] bg-white hover:border-[#DC2626] hover:text-[#DC2626] font-mono text-[10px] font-medium text-[#64748B] whitespace-nowrap shrink-0 transition"
                >
                  Hapus Semua
                </button>
              )}
            </div>
          )}

          {/* Unboxed Optical Technical Metadata */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs">
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#0F172A]">
              <span className="font-semibold">{activePhoto.lutName}</span>
              <span className="text-[#94A3B8]">·</span>
              <span className="text-[#64748B]">
                {activePhoto.width} × {activePhoto.height} px
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[#64748B]">
              <span>{activePhoto.aspectRatio}</span>
              <span className="text-[#CBD5E1]">/</span>
              <span>LUT {Math.round(activePhoto.intensity * 100)}%</span>
              <span className="text-[#CBD5E1]">/</span>
              <span>GRAIN {activePhoto.grain}</span>
              <span className="text-[#CBD5E1]">/</span>
              <span>{fileSizeMb} MB</span>
            </div>
          </div>

          {/* Primary & Secondary Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-11 px-3.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] transition whitespace-nowrap shrink-0"
            >
              Ambil Lagi
            </button>

            {isIOS && canUseWebShare ? (
              <>
                <button
                  type="button"
                  onClick={handleShareToGallery}
                  disabled={isSaving}
                  className="h-11 flex-1 px-4 bg-[#0F172A] hover:bg-slate-800 active:scale-[0.99] text-white text-xs font-semibold flex items-center justify-center gap-2 transition disabled:opacity-60 whitespace-nowrap"
                >
                  {justSaved ? (
                    <>
                      <Check className="w-4 h-4 text-[#FCA5A5]" strokeWidth={2} />
                      <span>Tersimpan — Simpan Lagi</span>
                    </>
                  ) : (
                    <>
                      <Share2 className="w-4 h-4" strokeWidth={1.75} />
                      <span>Simpan ke Galeri</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadNow}
                  title="Download file JPEG langsung"
                  aria-label="Download Sekarang"
                  className="h-11 px-3 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] active:scale-[0.98] text-[#0F172A] flex items-center justify-center transition shrink-0"
                >
                  <Download className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleDownloadNow}
                  className="h-11 flex-1 px-4 bg-[#0F172A] hover:bg-slate-800 active:scale-[0.99] text-white text-xs font-semibold flex items-center justify-center gap-2 transition whitespace-nowrap"
                >
                  {justSaved ? (
                    <>
                      <Check className="w-4 h-4 text-[#FCA5A5]" strokeWidth={2} />
                      <span>Terunduh — Download Lagi</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" strokeWidth={1.75} />
                      <span>Download Sekarang</span>
                    </>
                  )}
                </button>

                {canUseWebShare && (
                  <button
                    type="button"
                    onClick={handleShareToGallery}
                    disabled={isSaving}
                    title="Bagikan foto"
                    aria-label="Bagikan foto"
                    className="h-11 px-3.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] active:scale-[0.98] text-xs font-medium text-[#0F172A] flex items-center justify-center gap-1.5 transition shrink-0 disabled:opacity-60 whitespace-nowrap"
                  >
                    <Share2 className="w-4 h-4" strokeWidth={1.75} />
                    <span className="hidden xs:inline sm:inline">Bagikan</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
