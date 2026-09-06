import { useState } from "react";
import { Palette, RotateCcw, ChevronDown, ChevronUp, Type } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface OrgChartStyle {
  primaryColor: string;       // HSL for arrows, UBO ring, accents
  cardBg: string;             // Company card bg
  personBg: string;           // Person card bg
  foundationBg: string;       // Foundation card bg
  borderColor: string;        // Card borders
  fontFamily: string;
  fontSize: number;           // Base font size in px
  arrowWidth: number;
  borderRadius: number;       // In px
}

const DEFAULTS: OrgChartStyle = {
  primaryColor: "#4f7cff",
  cardBg: "#ffffff",
  personBg: "#f4f6f8",
  foundationBg: "#eef2ff",
  borderColor: "#e2e8f0",
  fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  fontSize: 13,
  arrowWidth: 2,
  borderRadius: 8,
};

const FONTS = [
  { name: "System UI", value: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif" },
  { name: "Georgia", value: "Georgia, 'Times New Roman', serif" },
  { name: "Mono", value: "'Menlo', 'Courier New', monospace" },
  { name: "Arial", value: "Arial, Helvetica, sans-serif" },
  { name: "Verdana", value: "Verdana, Geneva, sans-serif" },
];

interface Props {
  style: OrgChartStyle;
  onChange: (style: OrgChartStyle) => void;
  language: string;
}

export const OrgChartStyleCustomizer = ({ style, onChange, language }: Props) => {
  const de = language === "de";

  const update = (partial: Partial<OrgChartStyle>) => {
    onChange({ ...style, ...partial });
  };

  const reset = () => onChange({ ...DEFAULTS });

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 gap-1.5">
          <Palette className="w-4 h-4" />
          {de ? "Design" : "Style"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-80 p-4 space-y-4 bg-popover border border-border shadow-lg z-50" align="end">
        <div className="flex items-center justify-between">
          <h4 className="font-semibold text-sm text-foreground">
            {de ? "Organigramm Design" : "Chart Style"}
          </h4>
          <Button variant="ghost" size="sm" onClick={reset} className="h-7 px-2 gap-1 text-xs">
            <RotateCcw className="w-3 h-3" /> Reset
          </Button>
        </div>

        {/* Primary / Accent Color */}
        <ColorRow
          label={de ? "Akzentfarbe (Pfeile, UBO)" : "Accent (arrows, UBO)"}
          value={style.primaryColor}
          onChange={(v) => update({ primaryColor: v })}
        />

        {/* Card colors */}
        <ColorRow
          label={de ? "Firma – Hintergrund" : "Company – Background"}
          value={style.cardBg}
          onChange={(v) => update({ cardBg: v })}
        />
        <ColorRow
          label={de ? "Person – Hintergrund" : "Person – Background"}
          value={style.personBg}
          onChange={(v) => update({ personBg: v })}
        />
        <ColorRow
          label={de ? "Stiftung – Hintergrund" : "Foundation – Background"}
          value={style.foundationBg}
          onChange={(v) => update({ foundationBg: v })}
        />
        <ColorRow
          label={de ? "Rahmenfarbe" : "Border Color"}
          value={style.borderColor}
          onChange={(v) => update({ borderColor: v })}
        />

        {/* Font */}
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground flex items-center gap-1">
            <Type className="w-3 h-3" /> {de ? "Schriftart" : "Font"}
          </Label>
          <Select value={style.fontFamily} onValueChange={(v) => update({ fontFamily: v })}>
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FONTS.map((f) => (
                <SelectItem key={f.value} value={f.value}>
                  <span style={{ fontFamily: f.value }}>{f.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Font Size */}
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">
            {de ? "Schriftgröße" : "Font Size"}: {style.fontSize}px
          </Label>
          <Slider
            value={[style.fontSize]}
            onValueChange={([v]) => update({ fontSize: v })}
            min={10}
            max={20}
            step={1}
          />
        </div>

        {/* Arrow Width */}
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">
            {de ? "Pfeilstärke" : "Arrow Width"}: {style.arrowWidth}px
          </Label>
          <Slider
            value={[style.arrowWidth]}
            onValueChange={([v]) => update({ arrowWidth: v })}
            min={1}
            max={5}
            step={0.5}
          />
        </div>

        {/* Border Radius */}
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">
            {de ? "Eckenradius" : "Border Radius"}: {style.borderRadius}px
          </Label>
          <Slider
            value={[style.borderRadius]}
            onValueChange={([v]) => update({ borderRadius: v })}
            min={0}
            max={20}
            step={1}
          />
        </div>
      </PopoverContent>
    </Popover>
  );
};

const ColorRow = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <div className="flex items-center justify-between gap-2">
    <Label className="text-xs text-muted-foreground flex-1">{label}</Label>
    <input
      type="color"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-8 h-8 rounded cursor-pointer border border-border p-0.5"
    />
  </div>
);

export const DEFAULT_ORG_CHART_STYLE = DEFAULTS;
