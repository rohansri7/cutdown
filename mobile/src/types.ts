export type Word = { text: string; start: number; end: number; auto: 'filler' | 'retake' | 'soft' | null; manual?: boolean | null };
export type Aspect = 'original' | '9:16' | '4:5' | '1:1' | '16:9';
export type CaptionStyle = 'bold' | 'clean' | 'box' | 'none';
export type Settings = {
  pauses: boolean; max_pause: number; fillers: boolean; soft: boolean; retakes: boolean;
  aspect: Aspect; focus: number; punch: boolean; level: boolean; size?: '1080' | '4k';
  caption: CaptionStyle; caption_y: number; accent: string;
};
export type Caption = { start: number; end: number; words: { text: string; start: number; end: number }[] };
export type Plan = {
  segments: [number, number][]; cut: boolean[]; duration: number; captions: Caption[];
  gaps: { after: number; duration: number; trimmed: boolean }[];
};
export type Live = { step: string; progress: number } | null;
export type Summary = { id: string; name: string; status: 'processing' | 'ready' | 'failed'; duration?: number; error?: string; live: Live };
export type Project = Summary & {
  settings: Settings; kept_gaps: number[]; clip?: [number, number] | null; words: Word[]; plan: Plan; duration: number;
  info: { width: number; height: number; fps: number };
  styles: Record<string, { size: number; upper: boolean; highlight: boolean; box: boolean }>;
  export: { status: 'none' | 'running' | 'done' | 'failed'; error?: string };
};
export type Edit = { settings: Settings; manual: Record<number, boolean>; text: Record<number, string>; kept_gaps: number[]; clip: [number, number] | null };
export type Highlight = { first: number; last: number; title: string; duration: number; why: string[] };
