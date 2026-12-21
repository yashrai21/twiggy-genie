// Apply the saved theme before first paint so the page never flashes the wrong one.
// A separate file (not inline) so the Content-Security-Policy can keep script-src 'self'.
(function () {
  try {
    var m = localStorage.getItem("genie_theme") || "system";
    var dark = m === "dark" || (m === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", dark);
  } catch (e) {}
})();
