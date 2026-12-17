/** True on the staff page (view.html): look only, never tag or change anything. */
export const VIEW = typeof location !== "undefined" && /\/view\.html$/.test(location.pathname);
