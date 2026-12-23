import { Look } from "../../../shared/types";

/** 화면 밝기별 색. 3D 재질은 CSS 변수를 쓰지 못해서 따로 둔다. */
export const PALETTES = {
  light: {
    background: 0xe9edf1, floor: 0xd9d3c8, floorLine: "#cbc4b7", wall: 0xf6f7f8, wallTop: 0xc3ccd5, glass: 0xb9d4e6, window: 0xcfe6f7, wood: 0xc79a6b, woodDark: 0x8f6a47, metal: 0x8d99a6, white: 0xfafbfc,
    dark: 0x36414d, chair: 0x4b5a69, sofa: 0x4f7a8c, plant: 0x4d8f5b, pot: 0xe6e0d6, screenOff: 0x27313b, decal: "rgba(60,72,84,.62)", sky: 0xffffff, ground: 0xb8b0a4, ambient: 1.7, sun: 0xfff3e0, sunPower: 2.3, lamp: 0xffe2ae, lampPower: 0.25,
    rugs: { lead: 0xb9c7da, meeting: 0xc4d2d6, library: 0xd8c7ad, lounge: 0xdcc3b8, approval: 0xe8d3a6 },
  },
  dark: {
    background: 0x11171e, floor: 0x55534f, floorLine: "#4a4845", wall: 0x4c5661, wallTop: 0x6a7682, glass: 0x5b7b93, window: 0x3a5a7a, wood: 0x8c6a4a, woodDark: 0x614834, metal: 0x66727f, white: 0x9aa5b0,
    dark: 0x202830, chair: 0x37434f, sofa: 0x35596a, plant: 0x3b7048, pot: 0x7a766e, screenOff: 0x161c22, decal: "rgba(225,232,240,.6)", sky: 0xd3dbe6, ground: 0x4a4a50, ambient: 2.6, sun: 0xdbe4f5, sunPower: 1.5, lamp: 0xffcf87, lampPower: 9,
    rugs: { lead: 0x3a4b63, meeting: 0x3d5156, library: 0x5a4d39, lounge: 0x5d4640, approval: 0x63522f },
  },
};
export type Palette = (typeof PALETTES)["light"];

export const SHIRTS = ["#3f72af", "#c8553d", "#4f8a5b", "#8a5a9e", "#d19a2a", "#2f8f8f", "#b3517a", "#5d6b7a"];
export const HAIRS = ["#2b2320", "#5a3a26", "#8c5a33", "#c9a063", "#3a4250", "#8f8f95"];
export const SKINS = ["#f6d3b8", "#eabf9a", "#c98f66", "#8d5b3f"];
export const HAIR_STYLES: [string, string][] = [["short", "짧은 머리"], ["bob", "단발"], ["bun", "묶은 머리"], ["curly", "곱슬"], ["cap", "모자"]];

const hash = (text: string) => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };
/** 외모를 정하지 않은 구성원은 id 로 정해서, 언제 봐도 같은 모습이 되게 한다. */
export function lookOf(id: string, look: Look = {}): Required<Look> {
  const h = hash(id);
  return {
    shirt: look.shirt || SHIRTS[h % SHIRTS.length], hair: look.hair || HAIRS[(h >>> 5) % HAIRS.length], skin: look.skin || SKINS[(h >>> 9) % SKINS.length],
    style: look.style || HAIR_STYLES[(h >>> 13) % HAIR_STYLES.length][0],
  };
}
