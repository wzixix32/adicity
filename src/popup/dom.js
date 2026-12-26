/** @type {<K extends string>(id: K) => K extends keyof PopupElementMap ? PopupElementMap[K] : HTMLElement} */
export const $ = (id) => /** @type {any} */ (document.getElementById(id));
