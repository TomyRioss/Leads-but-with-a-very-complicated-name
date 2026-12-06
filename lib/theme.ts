export const THEME_KEY = "leadta-theme";

/** Inline in the document: applies the saved theme before first paint (no flash). */
export const THEME_SCRIPT = `try{if(localStorage.getItem("${THEME_KEY}")==="dark")document.documentElement.dataset.theme="dark"}catch(e){}`;
