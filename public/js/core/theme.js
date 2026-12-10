(() => {
  const storageKey = "gdx.colorTheme";
  const root = document.documentElement;
  let theme = "light";

  try {
    if (localStorage.getItem(storageKey) === "dark") theme = "dark";
  } catch {
    // The theme still works for the current page when storage is unavailable.
  }

  root.dataset.theme = theme;

  document.addEventListener("DOMContentLoaded", () => {
    const toggle = document.getElementById("themeToggle");

    function updateTheme() {
      const isDark = theme === "dark";
      root.dataset.theme = theme;
      toggle.setAttribute("aria-pressed", String(isDark));
      toggle.title = isDark ? "Chuyển sang chế độ sáng" : "Chuyển sang chế độ tối";
    }

    updateTheme();
    toggle.addEventListener("click", () => {
      theme = theme === "dark" ? "light" : "dark";
      updateTheme();

      try {
        localStorage.setItem(storageKey, theme);
      } catch {
        // Keep the theme applied even when the browser blocks storage.
      }
    });
  });
})();
