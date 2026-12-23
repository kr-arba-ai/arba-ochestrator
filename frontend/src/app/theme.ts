import { create } from "zustand";

export type ThemeChoice = "system" | "light" | "dark";
const KEY = "agent-office.theme", dark = window.matchMedia("(prefers-color-scheme: dark)");
const saved = localStorage.getItem(KEY);
const resolve = (c: ThemeChoice) => (c === "dark" || (c === "system" && dark.matches) ? "dark" as const : "light" as const);
const first: ThemeChoice = saved === "light" || saved === "dark" ? saved : "system";

export const useTheme = create<{ choice: ThemeChoice; theme: "light" | "dark" }>(() => ({ choice: first, theme: resolve(first) }));
const paint = () => { document.documentElement.dataset.theme = useTheme.getState().theme; };
paint();
useTheme.subscribe(paint);
dark.addEventListener("change", () => useTheme.setState((s) => ({ theme: resolve(s.choice) })));

export function chooseTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  useTheme.setState({ choice, theme: resolve(choice) });
}
