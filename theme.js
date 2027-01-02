// Classic script in <head>: sets the theme before the first paint
let savedTheme = null;
try {
    savedTheme = localStorage.getItem('ziptosize-theme');
} catch {
    // Storage is blocked: use the system theme
}
const isDark = savedTheme ? savedTheme === 'dark' : globalThis.matchMedia('(prefers-color-scheme: dark)').matches;
document.documentElement.dataset.theme = isDark ? 'dark' : '';
