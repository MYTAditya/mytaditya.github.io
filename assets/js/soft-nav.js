// Swap only <main> on internal links so the audio iframe stays loaded.
(function () {
  let latest = 0;
  let current = location.pathname + location.search;

  async function go(url, push) {
    const id = ++latest;
    try {
      const res = await fetch(url);
      if (!res.ok || !(res.headers.get("content-type") || "").includes("text/html")) throw new Error();
      const doc = new DOMParser().parseFromString(await res.text(), "text/html");
      if (id !== latest) return;
      const next = doc.querySelector("#main-content");
      if (!next) throw new Error();

      if (push) history.pushState(null, "", url);
      current = location.pathname + location.search;
      document.querySelector("#main-content").replaceWith(next);
      document.title = doc.title;

      // Menu highlighting
      const links = ".header-menu a, .mobile-menu-nav a";
      const fresh = doc.querySelectorAll(links);
      document.querySelectorAll(links).forEach((a, i) => { if (fresh[i]) a.className = fresh[i].className; });
      sessionStorage.removeItem("mana_pt");
      const bar = document.querySelector(".reading-progress-bar");
      if (bar) { bar.style.width = "0"; bar.classList.remove("reading-progress-active"); }

      next.querySelectorAll("script").forEach((old) => {
        const script = document.createElement("script");
        Array.from(old.attributes).forEach((a) => script.setAttribute(a.name, a.value));
        script.textContent = old.textContent;
        old.replaceWith(script);
      });
      // Re-run the theme's setup for the new content
      ["initTOC", "initFilters", "initCollapsibleCodeBlocks", "initAlertToggles",
       "initSmoothScroll", "initPostCardClick", "initPlayerUI"].forEach((name) => {
        try { if (typeof window[name] === "function") window[name](); } catch (e) { console.error(e); }
      });

      const target = location.hash && document.getElementById(decodeURIComponent(location.hash.slice(1)));
      if (target) target.scrollIntoView();
      else window.scrollTo({ top: 0, behavior: "instant" });
    } catch (e) {
      if (id === latest) location.assign(url);
    }
  }

  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || /\.(xml|json|pdf|zip|png|jpe?g|webp|gif|svg|ico)$/i.test(url.pathname)) return;
    if (url.hash && url.pathname + url.search === current) return;
    e.preventDefault();
    go(url.href, true);
  });

  // The theme sends post-card clicks through location.href, which would reload the page
  document.addEventListener("click", (e) => {
    const card = e.target.closest && e.target.closest(".post-card");
    if (!card || e.target.closest("a, button") || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const link = card.querySelector("a[href]");
    if (!link) return;
    e.stopPropagation();
    go(link.href, true);
  }, true);

  window.addEventListener("popstate", () => {
    if (location.pathname + location.search !== current) go(location.href, false);
  });
})();
