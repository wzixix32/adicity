import type { PopupElementMap } from "./dom-map";

export const $ = <K extends string>(id: K): K extends keyof PopupElementMap ? PopupElementMap[K] : HTMLElement =>
  document.getElementById(id) as any;
