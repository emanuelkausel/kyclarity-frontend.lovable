import { useState } from "react";
import { Palette, Type, ChevronDown, ChevronUp, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";

const PRESET_COLORS = [
  { name: "Blau", hsl: "217 91% 60%" },
  { name: "Violett", hsl: "262 83% 58%" },
  { name: "Grün", hsl: "142 71% 45%" },
  { name: "Rot", hsl: "0 84% 60%" },
  { name: "Orange", hsl: "25 95% 53%" },
  { name: "Cyan", hsl: "189 94% 43%" },
  { name: "Pink", hsl: "330 81% 60%" },
  { name: "Gelb", hsl: "45 93% 47%" },
];

const FONTS = [
  { name: "Inter", value: "'Inter', system-ui, sans-serif" },
  { name: "System UI", value: "system-ui, sans-serif" },
  { name: "Georgia", value: "Georgia, 'Times New Roman', serif" },
  { name: "Menlo (Mono)", value: "'Menlo', 'Courier New', monospace" },
  { name: "Arial", value: "Arial, Helvetica, sans-serif" },
  { name: "Verdana", value: "Verdana, Geneva, sans-serif" },
];

const DEFAULTS = {
  color: "217 91% 60%",
  font: "'Inter', system-ui, sans-serif",
  fontSize: 16,
  radius: 0.75,
};

export const ThemeCustomizer = () => {
  const [open, setOpen] = useState(false);
  const [activeColor, setActiveColor] = useState(DEFAULTS.color);
  const [activeFont, setActiveFont] = useState(DEFAULTS.font);
  const [fontSize, setFontSize] = useState(DEFAULTS.fontSize);
  const [radius, setRadius] = useState(DEFAULTS.radius);

  const applyColor = (hsl: string) => {
    setActiveColor(hsl);
    document.documentElement.style.setProperty("--primary", hsl);
    document.documentElement.style.setProperty("--ring", hsl);
  };

  const applyFont = (font: string) => {
    setActiveFont(font);
    document.documentElement.style.setProperty("font-family", font);
  };

  const applyFontSize = (size: number) => {
    setFontSize(size);
    document.documentElement.style.fontSize = `${size}px`;
  };

  const applyRadius = (r: number) => {
    setRadius(r);
    document.documentElement.style.setProperty("--radius", `${r}rem`);
  };

  const resetAll = () => {
    applyColor(DEFAULTS.color);
    applyFont(DEFAULTS.font);
    applyFontSize(DEFAULTS.fontSize);
    applyRadius(DEFAULTS.radius);
  };

  return (
    <div className="fixed bottom-4 right-4 z-50">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(!open)}
        className="gap-2 shadow-md bg-card"
      >
        <Palette className="w-4 h-4" />
        Design
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
      </Button>

      {open && (
        <div className="absolute bottom-12 right-0 w-72 rounded-xl border border-border bg-card p-4 shadow-lg space-y-5 animate-fade-in">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">Design anpassen</h3>
            <Button variant="ghost" size="sm" onClick={resetAll} className="h-7 px-2 gap-1 text-xs">
              <RotateCcw className="w-3 h-3" /> Reset
            </Button>
          </div>

          {/* Primary Color */}
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">Primärfarbe</Label>
            <div className="flex flex-wrap gap-2">
              {PRESET_COLORS.map((c) => (
                <button
                  key={c.hsl}
                  title={c.name}
                  onClick={() => applyColor(c.hsl)}
                  className={cn(
                    "w-7 h-7 rounded-full border-2 transition-all hover:scale-110",
                    activeColor === c.hsl ? "border-foreground scale-110" : "border-transparent"
                  )}
                  style={{ backgroundColor: `hsl(${c.hsl})` }}
                />
              ))}
            </div>
            {/* Custom color input */}
            <div className="flex items-center gap-2">
              <input
                type="color"
                className="w-7 h-7 rounded cursor-pointer border-0 p-0"
                onChange={(e) => {
                  const hex = e.target.value;
                  // Convert hex to HSL-ish for CSS var
                  const r = parseInt(hex.slice(1, 3), 16) / 255;
                  const g = parseInt(hex.slice(3, 5), 16) / 255;
                  const b = parseInt(hex.slice(5, 7), 16) / 255;
                  const max = Math.max(r, g, b), min = Math.min(r, g, b);
                  const l = (max + min) / 2;
                  let h = 0, s = 0;
                  if (max !== min) {
                    const d = max - min;
                    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
                    else if (max === g) h = ((b - r) / d + 2) / 6;
                    else h = ((r - g) / d + 4) / 6;
                  }
                  const hsl = `${Math.round(h * 360)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
                  applyColor(hsl);
                }}
              />
              <span className="text-xs text-muted-foreground">Eigene Farbe</span>
            </div>
          </div>

          {/* Font Family */}
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground flex items-center gap-1">
              <Type className="w-3 h-3" /> Schriftart
            </Label>
            <Select value={activeFont} onValueChange={applyFont}>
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
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">
              Schriftgröße: {fontSize}px
            </Label>
            <Slider
              value={[fontSize]}
              onValueChange={([v]) => applyFontSize(v)}
              min={12}
              max={22}
              step={1}
              className="w-full"
            />
          </div>

          {/* Border Radius */}
          <div className="space-y-2">
            <Label className="text-xs text-muted-foreground">
              Eckenradius: {radius.toFixed(2)}rem
            </Label>
            <Slider
              value={[radius]}
              onValueChange={([v]) => applyRadius(v)}
              min={0}
              max={1.5}
              step={0.05}
              className="w-full"
            />
          </div>
        </div>
      )}
    </div>
  );
};
