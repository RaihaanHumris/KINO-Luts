import React, { useState } from 'react';
import { Check, Download, RotateCcw, X } from 'lucide-react';
import {
  CUSTOM_STARTER_BASES,
  type CustomLutSettings,
} from '../lib/customLutBuilder';

interface CustomLutPanelProps {
  settings: CustomLutSettings;
  swatches: [string, string, string];
  onChange: (next: CustomLutSettings) => void;
  onSave: () => void;
  onExportCube: () => void;
  onCancel: () => void;
}

type StudioTab = 'TONE' | 'COLOR' | 'SPLIT';

interface SliderRowProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  unit?: string;
  signed?: boolean;
  accentColor?: string;
  onChange: (v: number) => void;
}

const SliderRow: React.FC<SliderRowProps> = ({
  id,
  label,
  value,
  min,
  max,
  unit = '',
  signed = false,
  accentColor,
  onChange,
}) => {
  const display = `${signed && value > 0 ? '+' : ''}${value}${unit}`;
  return (
    <div className="flex items-center gap-3">
      <label
        htmlFor={id}
        className="w-24 shrink-0 flex items-center gap-1.5 text-[11px] font-medium text-[#0F172A] truncate"
      >
        {accentColor && (
          <span
            className="w-2.5 h-2.5 rounded-full border border-black/15 shrink-0"
            style={{ backgroundColor: accentColor }}
            aria-hidden="true"
          />
        )}
        <span className="truncate">{label}</span>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="kino-slider flex-1 min-w-0"
      />
      <button
        type="button"
        onClick={() => onChange(0)}
        title={`Reset ${label} ke 0`}
        className="w-10 text-right font-mono text-[11px] tabular-nums text-[#64748B] hover:text-[#0F172A] shrink-0"
      >
        {display}
      </button>
    </div>
  );
};

export const CustomLutPanel: React.FC<CustomLutPanelProps> = ({
  settings,
  swatches,
  onChange,
  onSave,
  onExportCube,
  onCancel,
}) => {
  const [activeTab, setActiveTab] = useState<StudioTab>('TONE');

  const updateField = <K extends keyof CustomLutSettings>(
    key: K,
    val: CustomLutSettings[K]
  ) => {
    onChange({ ...settings, [key]: val });
  };

  const applyStarterBase = (base: Omit<CustomLutSettings, 'name'>) => {
    onChange({
      ...base,
      name: settings.name,
    });
  };

  const handleReset = () => {
    applyStarterBase(CUSTOM_STARTER_BASES[0].settings);
  };

  const shadowHueColor = `hsl(${settings.shadowHue}, 75%, 48%)`;
  const highlightHueColor = `hsl(${settings.highlightHue}, 80%, 54%)`;

  return (
    <section
      aria-label="Custom LUT Studio"
      className="shrink-0 w-full bg-optical-grid border-t border-[#E2E8F0] z-20 pb-[max(0.625rem,env(safe-area-inset-bottom))]"
    >
      <div className="w-full max-w-3xl mx-auto flex flex-col">
        {/* Top Studio Row: Swatch Preview + Name Input + Reset + Export .cube + Close */}
        <div className="px-3.5 sm:px-5 pt-2.5 pb-2 flex items-center gap-2 border-b border-[#E2E8F0]">
          {/* Live 3-tone swatch strip */}
          <div
            className="w-9 h-8 rounded-[4px] border border-[#CBD5E1] overflow-hidden grid grid-cols-3 shrink-0"
            aria-hidden="true"
          >
            <span style={{ backgroundColor: swatches[0] }} />
            <span style={{ backgroundColor: swatches[1] }} />
            <span style={{ backgroundColor: swatches[2] }} />
          </div>

          <input
            type="text"
            value={settings.name}
            maxLength={18}
            onChange={(e) => updateField('name', e.target.value)}
            placeholder="NAMA LUT"
            aria-label="Nama Custom LUT"
            className="h-8 flex-1 min-w-0 px-2.5 bg-white border border-[#E2E8F0] focus:border-[#0F172A] focus:outline-none font-mono text-xs font-medium uppercase tracking-wide text-[#0F172A]"
          />

          <button
            type="button"
            onClick={handleReset}
            title="Reset semua pengaturan ke Neutral"
            aria-label="Reset ke Neutral"
            className="h-8 w-8 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#64748B] hover:text-[#0F172A] flex items-center justify-center shrink-0 transition"
          >
            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <button
            type="button"
            onClick={onExportCube}
            title="Unduh sebagai file .cube standar"
            className="h-8 px-2.5 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#0F172A] font-mono text-[10px] font-medium flex items-center gap-1 shrink-0 transition whitespace-nowrap"
          >
            <Download className="w-3 h-3" strokeWidth={1.75} />
            <span>.CUBE</span>
          </button>

          <button
            type="button"
            onClick={onCancel}
            title="Tutup Studio LUT"
            aria-label="Tutup Studio LUT"
            className="h-8 w-8 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-[#0F172A] flex items-center justify-center shrink-0 transition"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>
        </div>

        {/* Sub-Tabs + Quick Starter Bases */}
        <div className="px-3.5 sm:px-5 flex items-center justify-between gap-3 border-b border-[#E2E8F0]">
          <div role="tablist" className="flex items-center gap-4 shrink-0">
            {(['TONE', 'COLOR', 'SPLIT'] as StudioTab[]).map((tab) => {
              const isActive = activeTab === tab;
              return (
                <button
                  key={tab}
                  role="tab"
                  type="button"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab)}
                  className={`relative py-2 font-mono text-[10px] tracking-[0.08em] whitespace-nowrap transition-colors ${
                    isActive
                      ? 'font-semibold text-[#0F172A]'
                      : 'font-medium text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {tab}
                  {isActive && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[2px] bg-[#DC2626]"
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>

          {/* 1-Tap Starter Base Presets */}
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1">
            {CUSTOM_STARTER_BASES.map((base) => (
              <button
                key={base.id}
                type="button"
                onClick={() => applyStarterBase(base.settings)}
                className="px-2 py-1 border border-[#E2E8F0] bg-white hover:border-[#0F172A] text-[10px] font-medium text-[#64748B] hover:text-[#0F172A] whitespace-nowrap shrink-0 transition"
              >
                {base.label}
              </button>
            ))}
          </div>
        </div>

        {/* Sliders Area (Compact fixed height so live viewfinder stays prominent above) */}
        <div className="px-3.5 sm:px-5 py-2.5 flex flex-col gap-1.5 min-h-[124px] justify-center">
          {activeTab === 'TONE' && (
            <>
              <SliderRow
                id="clut-contrast"
                label="Contrast"
                value={settings.contrast}
                min={-50}
                max={50}
                signed
                onChange={(v) => updateField('contrast', v)}
              />
              <SliderRow
                id="clut-fade"
                label="Matte Fade"
                value={settings.fade}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => updateField('fade', v)}
              />
              <SliderRow
                id="clut-highlights"
                label="Highlights"
                value={settings.highlights}
                min={-50}
                max={50}
                signed
                onChange={(v) => updateField('highlights', v)}
              />
              <SliderRow
                id="clut-shadows"
                label="Shadows"
                value={settings.shadows}
                min={-50}
                max={50}
                signed
                onChange={(v) => updateField('shadows', v)}
              />
            </>
          )}

          {activeTab === 'COLOR' && (
            <>
              <SliderRow
                id="clut-temp"
                label="Temperature"
                value={settings.temperature}
                min={-50}
                max={50}
                signed
                onChange={(v) => updateField('temperature', v)}
              />
              <SliderRow
                id="clut-tint"
                label="Tint"
                value={settings.tint}
                min={-50}
                max={50}
                signed
                onChange={(v) => updateField('tint', v)}
              />
              <SliderRow
                id="clut-sat"
                label="Saturation"
                value={settings.saturation}
                min={-100}
                max={60}
                signed
                onChange={(v) => updateField('saturation', v)}
              />
              <p className="pt-0.5 font-mono text-[10px] text-[#64748B]">
                Tips: Tahan layar viewfinder untuk membandingkan Original vs Custom LUT.
              </p>
            </>
          )}

          {activeTab === 'SPLIT' && (
            <>
              <SliderRow
                id="clut-sh-hue"
                label="Shadow Hue"
                value={settings.shadowHue}
                min={0}
                max={360}
                unit="°"
                accentColor={shadowHueColor}
                onChange={(v) => updateField('shadowHue', v)}
              />
              <SliderRow
                id="clut-sh-amt"
                label="Shadow Tint"
                value={settings.shadowAmount}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => updateField('shadowAmount', v)}
              />
              <SliderRow
                id="clut-hi-hue"
                label="Highlight Hue"
                value={settings.highlightHue}
                min={0}
                max={360}
                unit="°"
                accentColor={highlightHueColor}
                onChange={(v) => updateField('highlightHue', v)}
              />
              <SliderRow
                id="clut-hi-amt"
                label="Highlight Tint"
                value={settings.highlightAmount}
                min={0}
                max={100}
                unit="%"
                onChange={(v) => updateField('highlightAmount', v)}
              />
            </>
          )}
        </div>

        {/* Footer Save Actions */}
        <div className="px-3.5 sm:px-5 pt-1 pb-1.5 flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-10 px-4 border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-xs font-medium text-[#0F172A] transition whitespace-nowrap"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={onSave}
            className="h-10 flex-1 px-4 bg-[#0F172A] hover:bg-slate-800 active:scale-[0.99] text-white text-xs font-semibold flex items-center justify-center gap-2 transition whitespace-nowrap"
          >
            <Check className="w-4 h-4 text-[#FCA5A5]" strokeWidth={2} />
            <span>Simpan Custom LUT</span>
          </button>
        </div>
      </div>
    </section>
  );
};
