// Outlook on the web runs the pane in a third-party frame, where a cookie is not kept: the light/dark choice
// is a local flag instead (02 §2.15 allows a non-sensitive flag in localStorage).
export const THEME_FLAG = 'marsa-addin-theme';

/** Applies the saved flag before the pane's first paint (an inline script on the page). */
export const applySavedTheme = `try{var t=localStorage.getItem('${THEME_FLAG}');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;document.documentElement.style.colorScheme=t}}catch(e){}`;
