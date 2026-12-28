import type { CSSProperties } from "react";

// Parametric line drawings for the service categories. Each contour is a
// scaled, rotated copy of one path, so the marks also work at icon size.
const motifs = {
  orbit: ["M0 -63a35 63 0 1 0 .01 0Z", 8, 0.995, 0],
  fold: ["M-49 -38Q-49 -46 -41 -46H41Q49 -46 49 -38V38Q49 46 41 46H-41Q-49 46 -49 38Z", 4, 0.967, 0],
  loop: ["M0 -62C70 -62 62 -10 15 15C-20 38 -60 36 -60 0C-60 -38 -28 -62 0 -62Z", 12, 0.986, 0],
  layers: ["M0 -25 60 0 0 25 -60 0Z", 0, 1, 3.7],
  star: ["M0 -63Q5 -9 60 0Q9 5 0 63Q-5 9 -60 0Q-9 -5 0 -63Z", 4, 0.982, 0],
  arch: ["M-53 25C-53 -55 53 -55 53 25V38H-53Z", -3, 0.969, 1.4],
} as const;

const themes: Record<string, [string, keyof typeof motifs]> = {
  Research: ["#86c2ff", "orbit"], Data: ["#72e5c2", "layers"],
  Strategy: ["#ffc482", "fold"], Dev: ["#bda5ff", "loop"],
  Writing: ["#ffae80", "arch"], Marketing: ["#ff9bc2", "star"],
  Creative: ["#d0a0ff", "star"], Sales: ["#acd778", "arch"],
  Operations: ["#a3bbff", "fold"], "Finance ops": ["#8cdfd8", "layers"],
  Support: ["#ffc482", "loop"], Other: ["#9bdbc7", "orbit"],
};

export function tint(category: string) {
  return {"--service-tint": (themes[category] ?? themes.Other)[0]} as CSSProperties;
}

export function ServiceArt({ category, small = false }: { category: string; small?: boolean }) {
  const [color, motif] = themes[category] ?? themes.Other;
  const [path, rotation, scale, offset] = motifs[motif];
  const count = small ? 8 : 21;
  return <svg aria-hidden className="service-art" viewBox="-70 -70 140 140" fill="none" stroke={color}
    strokeWidth={small ? 3.4 : 1.35} strokeLinejoin="round">
    {Array.from({length:count}, (_,i) => {
      const step = i * 20 / (count - 1);
      const transform = "translate(0 " + (step-10)*offset + ") rotate(" + step*rotation + ") scale(" + Math.pow(scale,step).toFixed(4) + ")";
      return <path key={i} d={path} transform={transform}/>;
    })}
  </svg>;
}

export function Arrow({back = false}: {back?:boolean}) {
  return <svg aria-hidden viewBox="0 0 20 20" width="18" height="18" className={back ? "rotate-180" : ""}
    fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 10h14m-6-6 6 6-6 6"/>
  </svg>;
}
