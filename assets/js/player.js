// One player per tab. Tabs share state: only one tab makes sound, all show and control it.
(function () {
  const config = (document.getElementById("player-config") || {}).dataset || {};
  const KEY = "mana_player";
  const TAB = Math.random().toString(36).slice(2);
  const channel = window.BroadcastChannel ? new BroadcastChannel(KEY) : null;
  const $ = (id) => document.getElementById(id);

  const state = { playing: false, position: 0, duration: 0 };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved.track === config.music) state.position = Number(saved.position) || 0;
  } catch (e) {}
  let fetchedTitle = "";

  let widget = null;
  let pendingSeek = null;
  let remote = null; // { id, seen } when another tab owns the audio
  let isOwner = false;
  let isSeeking = false;
  let presence = null;

  const remoteAlive = () => remote && Date.now() - remote.seen < 5000;
  const send = (msg) => channel && channel.postMessage(Object.assign({ from: TAB }, msg));
  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ position: state.position, track: config.music })); } catch (e) {}
  };
  const publish = () => { if (isOwner) { send({ type: "state", state }); save(); } };
  const fmt = (ms) => {
    const s = Math.floor((ms || 0) / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  };

  function render() {
    const btn = $("sc-toggle");
    if (!btn) return; // this page has no player UI; audio carries on
    const title = $("sc-title");
    if (!title.textContent && fetchedTitle) {
      title.textContent = fetchedTitle;
      $("sc-title-wrap").classList.remove("is-hidden");
      syncLayout();
    }
    $("sc-title-wrap").classList.toggle("is-hidden", !title.textContent);
    $("sc-icon-play").classList.toggle("is-hidden", state.playing);
    $("sc-icon-pause").classList.toggle("is-hidden", !state.playing);
    btn.setAttribute("aria-pressed", String(state.playing));
    btn.setAttribute("aria-label", state.playing ? "Pause track" : "Play track");
    if (state.duration) {
      $("sc-duration").textContent = fmt(state.duration);
      $("sc-seek").max = state.duration;
    }
    if (!isSeeking) {
      $("sc-seek").value = state.position;
      $("sc-current").textContent = fmt(state.position);
    }
  }

  function run(action, value) {
    if (!widget) return;
    if (action === "seek") {
      state.position = value;
      if (state.playing) widget.seekTo(value);
      else { pendingSeek = value; widget.seekTo(value); }
      publish(); save(); render();
    } else if (state.playing) {
      widget.pause();
    } else {
      pendingSeek = state.position;
      widget.play();
    }
  }

  // Send the command to the tab that owns the audio, otherwise run it here
  function control(action, value) {
    if (remoteAlive()) send({ type: "command", to: remote.id, action, value });
    else run(action, value);
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest && e.target.closest("#sc-toggle, #sc-prev, #sc-next");
    if (!btn) return;
    if (btn.id === "sc-toggle") control("toggle");
    else if (btn.id === "sc-prev") control("seek", 0);
    else if (state.duration) control("seek", state.duration);
  });
  document.addEventListener("input", (e) => {
    if (e.target.id !== "sc-seek") return;
    isSeeking = true;
    $("sc-current").textContent = fmt(Number(e.target.value));
  });
  document.addEventListener("change", (e) => {
    if (e.target.id !== "sc-seek") return;
    isSeeking = false;
    control("seek", Number(e.target.value));
  });

  if (channel) {
    channel.onmessage = ({ data }) => {
      if (data.type === "hello") publish();
      else if (data.type === "command" && data.to === TAB) run(data.action, data.value);
      else if (data.type === "bye" && remote && remote.id === data.from) {
        remote = null; state.playing = false; render();
      } else if (data.type === "state") {
        // A paused owner must not override a tab that is playing
        if (isOwner && state.playing && !data.state.playing) return;
        const wasPlayingHere = isOwner && state.playing;
        isOwner = false;
        remote = { id: data.from, seen: Date.now() };
        Object.assign(state, data.state);
        if (wasPlayingHere && widget) widget.pause();
        render();
      }
    };
    send({ type: "hello" });
    setInterval(() => {
      if (isOwner) publish();
      else if (remote && !remoteAlive()) { remote = null; state.playing = false; render(); }
    }, 1000);
  }
  window.addEventListener("pagehide", () => { if (isOwner) { save(); send({ type: "bye" }); } });

  if (window.SC && $("sc-widget")) {
    widget = SC.Widget($("sc-widget"));
    const E = SC.Widget.Events;
    widget.bind(E.READY, () => {
      widget.getDuration((ms) => { state.duration = ms || 0; render(); });
      // Used only when hugo.toml has no title
      if (widget.getCurrentSound) widget.getCurrentSound((sound) => {
        fetchedTitle = (sound && sound.title) || "";
        render();
      });
    });
    widget.bind(E.PLAY, () => {
      isOwner = true; remote = null; state.playing = true;
      if (pendingSeek) widget.seekTo(pendingSeek);
      pendingSeek = null;
      publish(); render();
    });
    widget.bind(E.PAUSE, () => {
      if (!isOwner) return; // paused because another tab took over
      state.playing = false; publish(); render();
    });
    widget.bind(E.FINISH, () => { state.playing = false; state.position = 0; publish(); render(); });
    widget.bind(E.PLAY_PROGRESS, (e) => {
      if (!isOwner || !state.playing || pendingSeek !== null) return;
      state.position = e.currentPosition;
      publish(); render();
    });
  }

  // Try each image address in turn. The image stays hidden until one has really loaded.
  function setImage(img, urls, done) {
    const list = urls.filter(Boolean);
    const key = list.join(" ");
    if (img.dataset.key === key) return;
    img.dataset.key = key;
    img.classList.add("is-hidden");
    img.removeAttribute("src");
    let i = 0;
    const next = () => {
      if (i < list.length) img.src = list[i++];
      else img.classList.add("is-hidden");
      if (done) done();
    };
    img.onload = () => { img.classList.remove("is-hidden"); if (done) done(); };
    img.onerror = () => { img.classList.add("is-hidden"); next(); };
    next();
  }

  function assetUrl(appId, image) {
    if (!image) return null;
    if (image.startsWith("mp:")) return `https://media.discordapp.net/${image.slice(3)}`;
    return appId ? `https://cdn.discordapp.com/app-assets/${appId}/${image}.png` : null;
  }

  function renderPresence() {
    const card = $("discord-presence");
    if (!card) return;
    if (!presence) { card.style.display = "none"; return; }
    const d = presence;
    card.style.display = "flex";
    $("dc-status-dot").className = "discord-dot is-" + d.discord_status;
    $("dc-status-dot").title = d.discord_status;

    const user = d.discord_user || {};
    $("dc-username").textContent = user.global_name || user.username || "";
    setImage($("dc-avatar"), [
      user.avatar && `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`,
      config.logo,
    ]);

    // Server tag, shown only if the account displays one
    const guild = user.primary_guild;
    const hasTag = !!(guild && guild.identity_enabled && guild.tag);
    $("dc-tag").classList.toggle("is-hidden", !hasTag);
    if (hasTag) {
      $("dc-tag-text").textContent = guild.tag;
      setImage($("dc-tag-icon"), [guild.badge &&
        `https://cdn.discordapp.com/clan-badges/${guild.identity_guild_id}/${guild.badge}.png?size=32`]);
    }

    const games = (d.activities || []).filter((a) => a.type === 0);
    const game = games.find((a) => a.assets && a.assets.large_image) || games[0];
    // Use Lanyard's Spotify field, or else a "Listening" entry in the activity list
    const listening = (d.activities || []).find((a) => a.type === 2);
    const image = listening && listening.assets && listening.assets.large_image;
    const spotify = (d.listening_to_spotify && d.spotify) || (listening && {
      song: listening.details || listening.name,
      artist: listening.state,
      album_art_url: image && image.startsWith("spotify:")
        ? `https://i.scdn.co/image/${image.slice(8)}`
        : assetUrl(listening.application_id, image),
    });
    const artist = spotify ? (spotify.artist || "").replace(/;/g, ",") : "";
    const main = $("dc-activity-main");
    main.textContent = game ? "Playing " : spotify ? "Listening to " : "Active in Discord";
    if (game || spotify) {
      const name = document.createElement("strong");
      name.textContent = game ? game.name : spotify.song;
      main.appendChild(name);
    }
    $("dc-activity-sub").textContent = game
      ? [game.details, game.state].filter(Boolean).join(" · ")
      : spotify && artist ? "by " + artist : "";
    // A game keeps the main lines, so music gets its own line underneath
    $("dc-music-wrap").classList.toggle("is-hidden", !(game && spotify));
    $("dc-music").textContent = game && spotify ? "♫ " + [spotify.song, artist].filter(Boolean).join(" · ") : "";

    // Game art, else the game's app icon (dcdn.dstn.to is a third-party lookup), else nothing
    const id = game && game.application_id;
    const art = $("dc-asset");
    const gamepad = () => $("dc-asset-fallback").classList.toggle("is-hidden", !(game && art.classList.contains("is-hidden")));
    art.alt = game ? "Game icon" : "Album cover";
    setImage(art, game ? [
      assetUrl(id, game.assets && game.assets.large_image),
      id && `https://dcdn.dstn.to/app-icons/${id}.png?size=128`,
    ] : [spotify && spotify.album_art_url], gamepad);
    gamepad();
    syncLayout();
  }

  // Scroll the title and artist when they don't fit, and keep the widgets inside their parent
  let observer = null;
  function syncLayout() {
    const wrap = document.querySelector(".mana-widgets");
    if (!wrap) return;
    const parent = wrap.parentElement.clientWidth;
    wrap.style.setProperty("--widget-width", Math.max(220, Math.min(parent, window.innerWidth) - 24) + "px");
    wrap.querySelectorAll(".player-marquee").forEach((box) => {
      const text = box.firstElementChild;
      box.classList.remove("is-overflowing");
      const overflow = text.scrollWidth - box.clientWidth;
      if (overflow > 2) {
        text.style.setProperty("--sc-overflow", overflow + "px");
        box.classList.add("is-overflowing");
      }
    });
  }
  window.addEventListener("resize", syncLayout, { passive: true });
  if (document.fonts) document.fonts.ready.then(syncLayout);

  // Live YouTube details, asked for by the visitor's browser
  let channel_ = null;

  function renderChannel() {
    const card = document.querySelector(".yt-card");
    if (!card || !channel_) return;
    const info = channel_.snippet;
    const stats = channel_.statistics;
    card.querySelector(".side-title").textContent = info.title;
    card.querySelector(".yt-handle").textContent = info.customUrl || "";
    const avatar = card.querySelector(".yt-avatar");
    const picture = info.thumbnails.medium.url;
    if (avatar.getAttribute("src") !== picture) avatar.src = picture;
    const line = card.querySelector(".yt-count");
    line.classList.toggle("is-hidden", stats.hiddenSubscriberCount);
    const n = Number(stats.subscriberCount);
    const count = n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : String(n);
    card.querySelector(".yt-subs").textContent = `${count} Subscribers`;
    syncLayout();
  }

  function loadChannel() {
    const card = document.querySelector(".yt-card");
    if (!card || !config.youtubeKey || document.hidden) return;
    const id = card.dataset.channel;
    const query = new URLSearchParams({ part: "snippet,statistics", key: config.youtubeKey });
    query.set(id.startsWith("@") ? "forHandle" : "id", id);
    fetch(`https://www.googleapis.com/youtube/v3/channels?${query}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (res && res.items && res.items[0]) { channel_ = res.items[0]; renderChannel(); }
      })
      .catch(() => {});
  }
  setInterval(loadChannel, 60000);

  // Clock for the time zone set in hugo.toml
  function renderClock() {
    const card = $("clock-card");
    if (!card) return;
    const now = new Date();
    const zone = card.dataset.zone;
    let p;
    try {
      p = {};
      new Intl.DateTimeFormat("en-US", {
        timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
        hour: "numeric", minute: "numeric", second: "numeric",
      }).formatToParts(now).forEach((x) => { p[x.type] = Number(x.value); });
    } catch (e) { return; } // unknown time zone: the card stays hidden
    const pad = (n) => String(n).padStart(2, "0");
    $("clock-time").textContent = `${p.hour % 12 || 12}:${pad(p.minute)}:${pad(p.second)}`;
    $("clock-period").textContent = p.hour < 12 ? "AM" : "PM";

    // en-US gives "MST", en-IN gives "IST"; otherwise a GMT offset is shown
    const abbr = (locale) => new Intl.DateTimeFormat(locale, { timeZone: zone, timeZoneName: "short" })
      .formatToParts(now).find((x) => x.type === "timeZoneName").value;
    let name = abbr("en-US");
    if (name.startsWith("GMT")) name = abbr("en-IN");
    const date = now.toLocaleDateString("en-US", { timeZone: zone, weekday: "short", month: "short", day: "numeric" });
    $("clock-date").textContent = `${date} · ${name}`;

    // Difference between that zone and the visitor's own clock
    const there = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    const here = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
    const diff = Math.round((there - here) / 60000);
    const abs = Math.abs(diff);
    const gap = diff ? `${diff < 0 ? "-" : "+"}${Math.floor(abs / 60)}h${abs % 60 ? ` ${abs % 60}m` : ""}` : "same";
    $("clock-yours").textContent = `Your time: ${pad(now.getHours())}:${pad(now.getMinutes())} (${gap})`;

    const turn = (id, deg) => $(id).setAttribute("transform", `rotate(${deg} 50 50)`);
    turn("clock-hour", (p.hour % 12) * 30 + p.minute / 2);
    turn("clock-minute", p.minute * 6 + p.second / 10);
    turn("clock-second", p.second * 6);
    card.classList.remove("is-hidden");
  }
  setInterval(renderClock, 1000);

  // Called on first load and after every soft navigation
  window.initPlayerUI = function () {
    const cover = $("player-cover-img");
    if (cover) {
      cover.onerror = () => cover.classList.add("is-hidden");
      cover.classList.remove("is-hidden");
      if (config.cover) cover.src = config.cover;
      else cover.classList.add("is-hidden");
    }
    isSeeking = false;
    render();
    renderPresence();
    renderClock();
    if (channel_) renderChannel();
    else loadChannel();
    syncLayout();
    if (observer) observer.disconnect();
    const wrap = document.querySelector(".mana-widgets");
    if (wrap && window.ResizeObserver) {
      observer = new ResizeObserver(syncLayout);
      observer.observe(wrap.parentElement);
    }
  };
  window.initPlayerUI();

  // Refresh every 15 seconds so a new game shows up without reloading
  function loadPresence() {
    fetch(`https://api.lanyard.rest/v1/users/${encodeURIComponent(config.discord)}`, { cache: "no-store" })
      // 404 means the account is not connected to Lanyard; other errors keep the last status
      .then((r) => (r.ok || r.status === 404 ? r.json() : null))
      .then((res) => {
        if (!res) return;
        const d = res.success === false ? null : res.data;
        presence = d && d.discord_status && d.discord_status !== "offline" ? d : null;
        renderPresence();
      })
      .catch(() => {});
  }
  if (config.discord) {
    loadPresence();
    setInterval(loadPresence, 15000);
  }
})();
