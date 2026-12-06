(() => {
    "use strict";

    // =====================================================
    // STAN APLIKACJI
    // =====================================================
    const state = {
        user: { id: null, username: "Gość (Niezalogowany)", role: "guest" },
        authenticated: false,
        allSongs: [],
        displayedSongs: [],
        artists: [],
        playlists: [],
        musicTaste: {},
        searchQuery: "",
        activeGenre: "ALL",
        activeView: "library",
        currentSong: null,
        videoVisible: true,
        browserOnline: navigator.onLine,
        simulateOffline: false,
        youtubeReachable: true,
    };

    let searchDebounceTimer = null;

    // =====================================================
    // NARZĘDZIA POMOCNICZE
    // =====================================================
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

    function escapeHtml(value) {
        return String(value ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    function formatDuration(seconds) {
        const total = Math.max(0, Number(seconds) || 0);
        const mins = Math.floor(total / 60);
        const secs = total % 60;
        return `${mins}:${String(secs).padStart(2, "0")}`;
    }

    function genreClass(genre) {
        const g = (genre || "").toUpperCase();
        if (g.includes("RNB")) return "genre-rnb";
        if (g.includes("RAP") || g.includes("HIP")) return "genre-rap";
        if (g.includes("EDM") || g.includes("HOUSE") || g.includes("ELEC")) return "genre-edm";
        if (g.includes("LATIN")) return "genre-latino";
        return "genre-default";
    }

    function extractYouTubeId(url) {
        if (!url) return null;
        try {
            const parsed = new URL(url);
            const host = parsed.hostname.replace(/^www\./, "");
            if (host === "youtu.be") {
                return parsed.pathname.slice(1).split("/")[0] || null;
            }
            if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
                if (parsed.searchParams.get("v")) {
                    return parsed.searchParams.get("v");
                }
                const parts = parsed.pathname.split("/").filter(Boolean);
                if (parts.length >= 2 && ["embed", "shorts", "live", "v"].includes(parts[0])) {
                    return parts[1];
                }
            }
        } catch (_) {
            const match = String(url).match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
            if (match) return match[1];
        }
        return null;
    }

    function showToast(message, type = "info") {
        const container = $("#toast-container");
        const toast = document.createElement("div");
        toast.className = `toast ${type}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = "0";
            toast.style.transform = "translateY(8px)";
            toast.style.transition = "all 0.2s ease";
            setTimeout(() => toast.remove(), 220);
        }, 3600);
    }

    async function apiFetch(url, options = {}) {
        const opts = {
            credentials: "same-origin",
            ...options,
            headers: {
                ...(options.body ? { "Content-Type": "application/json" } : {}),
                ...(options.headers || {}),
            },
        };
        const res = await fetch(url, opts);
        let data = null;
        try {
            data = await res.json();
        } catch (_) {
            data = null;
        }
        if (!res.ok) {
            const detail =
                (data && (typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail))) ||
                `Błąd HTTP ${res.status}`;
            throw new Error(detail);
        }
        return data;
    }

    // =====================================================
    // TRYB OFFLINE / OCHRONA YOUTUBE
    // =====================================================
    function isEffectivelyOnline() {
        return state.browserOnline && !state.simulateOffline && state.youtubeReachable;
    }

    function updateNetworkUI() {
        const online = isEffectivelyOnline();
        const banner = $("#offline-banner");
        const disableSimBtn = $("#btn-disable-sim-offline");
        const dot = $("#network-dot");
        const label = $("#network-label");
        const simCheckbox = $("#toggle-simulate-offline");

        simCheckbox.checked = state.simulateOffline;

        if (online) {
            banner.classList.add("hidden");
            dot.classList.remove("offline");
            dot.classList.add("online");
            label.textContent = "Online · YouTube aktywny";
        } else {
            banner.classList.remove("hidden");
            dot.classList.remove("online");
            dot.classList.add("offline");
            if (state.simulateOffline) {
                label.textContent = "Tryb Offline (symulacja)";
                disableSimBtn.classList.remove("hidden");
            } else {
                label.textContent = "Brak internetu · YouTube zablokowany";
                disableSimBtn.classList.add("hidden");
            }
        }

        // Jeżeli utracono połączenie w trakcie odtwarzania, natychmiast zablokuj iframe YouTube
        if (!online && state.currentSong) {
            showPlayerOfflineBlock(
                "Odtwarzanie YouTube zablokowane (Tryb Offline)",
                "Utracono połączenie z internetem. Strumień YouTube został wstrzymany, ale lokalna biblioteka, wyszukiwanie i panel CRUD działają bez zakłóceń."
            );
        } else if (online && state.currentSong && !$("#player-offline-overlay").classList.contains("hidden")) {
            loadYouTubeEmbed(state.currentSong);
        }

        renderSongs();
    }

    async function probeYouTubeConnectivity() {
        if (!state.browserOnline || state.simulateOffline) {
            return false;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        try {
            await fetch("https://www.youtube.com/favicon.ico", {
                mode: "no-cors",
                cache: "no-store",
                signal: controller.signal,
            });
            clearTimeout(timer);
            state.youtubeReachable = true;
            return true;
        } catch (_) {
            clearTimeout(timer);
            state.youtubeReachable = false;
            updateNetworkUI();
            return false;
        }
    }

    function showPlayerOfflineBlock(title, description) {
        const dockStage = $("#player-stage");
        const embedWrap = $("#youtube-embed-wrapper");
        const overlay = $("#player-offline-overlay");
        const pill = $("#player-status-pill");

        embedWrap.innerHTML = "";
        embedWrap.classList.add("hidden");
        overlay.classList.remove("hidden");
        $("#offline-overlay-title").textContent = title;
        $("#offline-overlay-desc").textContent = description;

        dockStage.classList.remove("hidden");
        $(".app-shell").classList.add("player-expanded");
        pill.textContent = "Zablokowano (Offline)";
        pill.className = "player-status-pill blocked";
        $("#btn-toggle-video").classList.add("hidden");
        $("#btn-stop-player").classList.remove("hidden");
    }

    function loadYouTubeEmbed(song) {
        const videoId = extractYouTubeId(song.youtube_url);
        const dockStage = $("#player-stage");
        const embedWrap = $("#youtube-embed-wrapper");
        const overlay = $("#player-offline-overlay");
        const pill = $("#player-status-pill");
        const toggleBtn = $("#btn-toggle-video");
        const stopBtn = $("#btn-stop-player");
        const extLink = $("#player-external-link");

        extLink.href = song.youtube_url;
        extLink.classList.remove("hidden");
        stopBtn.classList.remove("hidden");

        if (!videoId) {
            showPlayerOfflineBlock(
                "Nieprawidłowy link YouTube",
                `Nie udało się odczytać identyfikatora wideo z adresu: ${song.youtube_url}`
            );
            return;
        }

        overlay.classList.add("hidden");
        embedWrap.classList.remove("hidden");

        const params = new URLSearchParams({ autoplay: "1", rel: "0" });
        if (window.location.protocol === "http:" || window.location.protocol === "https:") {
            params.set("origin", window.location.origin);
        }

        const iframe = document.createElement("iframe");
        iframe.src = `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?${params.toString()}`;
        iframe.title = `Odtwarzacz YouTube: ${song.title}`;
        iframe.allow = "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
        iframe.allowFullscreen = true;
        iframe.referrerPolicy = "strict-origin-when-cross-origin";
        iframe.addEventListener("error", () => {
            showPlayerOfflineBlock(
                "Błąd ładowania odtwarzacza YouTube",
                "Nie udało się załadować osadzonego odtwarzacza YouTube. Sprawdź połączenie sieciowe lub otwórz utwór bezpośrednio w YouTube."
            );
        });

        embedWrap.innerHTML = "";
        embedWrap.appendChild(iframe);

        state.videoVisible = true;
        toggleBtn.textContent = "Ukryj wideo";
        toggleBtn.classList.remove("hidden");
        dockStage.classList.remove("hidden");
        $(".app-shell").classList.add("player-expanded");

        pill.textContent = "Odtwarzanie YouTube";
        pill.className = "player-status-pill playing";
    }

    function stopPlayer() {
        state.currentSong = null;
        $("#youtube-embed-wrapper").innerHTML = "";
        $("#player-stage").classList.add("hidden");
        $("#player-offline-overlay").classList.add("hidden");
        $("#player-title").textContent = "Nie wybrano utworu";
        $("#player-artist").textContent = "Kliknij przycisk Play na dowolnym pasku piosenki";
        $("#player-status-pill").textContent = "Gotowy";
        $("#player-status-pill").className = "player-status-pill";
        $("#player-external-link").classList.add("hidden");
        $("#btn-toggle-video").classList.add("hidden");
        $("#btn-stop-player").classList.add("hidden");
        $(".app-shell").classList.remove("player-expanded");
        renderSongs();
    }

    // =====================================================
    // AUTORYZACJA I ROLE (ADMIN / USER / GUEST)
    // =====================================================
    async function refreshSession() {
        try {
            const data = await apiFetch("/api/auth/me");
            state.authenticated = Boolean(data.authenticated);
            state.user = data.user || { id: null, username: "Gość (Niezalogowany)", role: "guest" };
        } catch (_) {
            state.authenticated = false;
            state.user = { id: null, username: "Gość (Niezalogowany)", role: "guest" };
        }
        renderAuthUI();
    }

    function renderAuthUI() {
        const isAdmin = state.user.role === "admin";
        const avatar = $("#user-avatar");
        const nameEl = $("#user-name");
        const roleEl = $("#user-role-badge");
        const authBtn = $("#btn-open-auth");
        const logoutBtn = $("#btn-logout");
        const adminNavBtn = $("#nav-admin-btn");

        const displayName = state.authenticated ? state.user.username : "Gość";
        avatar.textContent = displayName.charAt(0).toUpperCase();
        nameEl.textContent = displayName;

        roleEl.textContent = state.user.role.toUpperCase();
        roleEl.className = `role-badge role-${state.user.role}`;

        authBtn.classList.toggle("hidden", state.authenticated);
        logoutBtn.classList.toggle("hidden", !state.authenticated);
        adminNavBtn.classList.toggle("hidden", !isAdmin);

        // Jeśli wylogowano admina na widoku Admina, wróć do biblioteki
        if (!isAdmin && state.activeView === "admin") {
            switchView("library");
        }
    }

    // =====================================================
    // ŁADOWANIE DANYCH Z BACKENDU (LOKALNA BAZA SQL)
    // =====================================================
    async function loadArtists() {
        state.artists = await apiFetch("/api/artists");
        $("#nav-artists-count").textContent = String(state.artists.length);
        renderArtistsView();
        renderAdminArtists();
        populateArtistSelect();
    }

    async function loadTaste() {
        try {
            const data = await apiFetch("/api/taste");
            state.musicTaste = data.music_taste || {};
        } catch (_) {
            state.musicTaste = {};
        }
        renderTasteBar();
    }

    async function loadSongs() {
        const q = state.searchQuery.trim();
        const searchStatus = $("#search-status");

        if (q.length > 0) {
            state.displayedSongs = await apiFetch(`/api/songs/search?q=${encodeURIComponent(q)}`);
            searchStatus.textContent = `Wzorzec "${q}" · znaleziono: ${state.displayedSongs.length}`;
            searchStatus.classList.remove("hidden");
        } else {
            state.allSongs = await apiFetch("/api/songs");
            state.displayedSongs = [...state.allSongs];
            searchStatus.classList.add("hidden");
        }

        // Zaktualizuj licznik wszystkich utworów
        if (q.length === 0) {
            $("#nav-songs-count").textContent = String(state.allSongs.length);
            renderGenreFilters();
            renderAdminSongs();
        }
        renderSongs();
    }

    async function loadAllSongsCache() {
        state.allSongs = await apiFetch("/api/songs");
        $("#nav-songs-count").textContent = String(state.allSongs.length);
        renderGenreFilters();
        renderAdminSongs();
    }

    async function loadPlaylists() {
        const guestNotice = $("#playlists-guest-notice");
        const newBtn = $("#btn-new-playlist");
        const container = $("#playlists-container");

        if (!state.authenticated) {
            state.playlists = [];
            $("#nav-playlists-count").textContent = "0";
            guestNotice.classList.remove("hidden");
            newBtn.classList.add("hidden");
            container.innerHTML = "";
            return;
        }

        guestNotice.classList.add("hidden");
        newBtn.classList.remove("hidden");
        try {
            state.playlists = await apiFetch("/api/playlists");
            $("#nav-playlists-count").textContent = String(state.playlists.length);
            renderPlaylistsView();
        } catch (err) {
            showToast(err.message, "error");
        }
    }

    // =====================================================
    // RENDEROWANIE: BIBLIOTEKA (PIONOWA LISTA BARÓW)
    // =====================================================
    function renderTasteBar() {
        const container = $("#taste-chips");
        const resetBtn = $("#btn-reset-taste");
        const entries = Object.entries(state.musicTaste)
            .filter(([, score]) => Number(score) > 0)
            .sort((a, b) => b[1] - a[1]);

        if (entries.length === 0) {
            container.innerHTML = `<span class="muted-text">Kliknij Play przy utworze, aby zbudować profil gatunków w ciasteczku...</span>`;
            resetBtn.classList.add("hidden");
            return;
        }

        resetBtn.classList.remove("hidden");
        container.innerHTML = entries
            .map(
                ([genre, score]) =>
                    `<span class="taste-chip">${escapeHtml(genre)} <strong>+${escapeHtml(score)}</strong></span>`
            )
            .join("");
    }

    function renderGenreFilters() {
        const container = $("#genre-filters");
        const genres = Array.from(new Set(state.allSongs.map((s) => s.genre))).sort();
        const chips = [`<button class="filter-chip ${state.activeGenre === "ALL" ? "active" : ""}" data-genre="ALL" type="button">Wszystkie (${state.allSongs.length})</button>`];

        genres.forEach((g) => {
            const count = state.allSongs.filter((s) => s.genre === g).length;
            chips.push(
                `<button class="filter-chip ${state.activeGenre === g ? "active" : ""}" data-genre="${escapeHtml(g)}" type="button">${escapeHtml(g)} (${count})</button>`
            );
        });
        container.innerHTML = chips.join("");
    }

    function renderSongs() {
        const listEl = $("#songs-list");
        const online = isEffectivelyOnline();
        const isAdmin = state.user.role === "admin";

        let songs = state.displayedSongs;
        if (state.activeGenre !== "ALL") {
            songs = songs.filter((s) => s.genre === state.activeGenre);
        }

        if (!songs.length) {
            listEl.innerHTML = `<div class="empty-state">Brak utworów spełniających kryteria wyszukiwania lub filtra.</div>`;
            return;
        }

        listEl.innerHTML = songs
            .map((song, idx) => {
                const isPlaying = state.currentSong && state.currentSong.id === song.id;
                const score = Number(song.recommended_score || 0);
                const artistName = song.artist ? song.artist.name : `Artysta #${song.artist_id}`;
                const playIcon = !online
                    ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><line x1="1" y1="1" x2="23" y2="23"/><path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55"/><path d="M5 12.55a10.94 10.94 0 0 1 5.17-2.39"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>`
                    : `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>`;

                return `
                <article class="song-bar ${score > 0 ? "recommended" : ""} ${isPlaying ? "playing" : ""}" role="listitem" data-song-id="${song.id}">
                    <div class="song-idx">${isPlaying ? "&#9835;" : idx + 1}</div>
                    <div>
                        <button
                            class="play-btn ${!online ? "offline-locked" : ""} js-play-song"
                            data-song-id="${song.id}"
                            type="button"
                            title="${online ? "Odtwórz utwór w YouTube i zaktualizuj music_taste" : "Tryb Offline: odtwarzanie YouTube zablokowane"}"
                        >${playIcon}</button>
                    </div>
                    <div class="song-main">
                        <div class="song-title-row">
                            <span class="song-title">${escapeHtml(song.title)}</span>
                            ${score > 0 ? `<span class="rec-badge" title="Priorytet z ciasteczka music_taste">&#9733; Polecane (+${score})</span>` : ""}
                        </div>
                        <div class="song-artist">${escapeHtml(artistName)}</div>
                    </div>
                    <div class="song-album" title="${escapeHtml(song.album || "Single")}">${escapeHtml(song.album || "Single")}</div>
                    <div>
                        <span class="genre-badge ${genreClass(song.genre)}">${escapeHtml(song.genre)}</span>
                    </div>
                    <div class="song-plays" title="Liczba odtworzeń">
                        <span>&#9654;</span>
                        <span>${song.plays_count}</span>
                    </div>
                    <div class="song-duration">${formatDuration(song.duration_sec)}</div>
                    <div class="song-actions">
                        <button class="icon-btn js-open-reviews" data-song-id="${song.id}" type="button" title="Recenzje i komentarze">
                            &#9733; Recenzje
                        </button>
                        ${state.authenticated ? `
                        <button class="icon-btn js-open-atp" data-song-id="${song.id}" type="button" title="Dodaj do playlisty">
                            +
                        </button>` : ""}
                        ${isAdmin ? `
                        <button class="icon-btn js-admin-edit-song" data-song-id="${song.id}" type="button" title="Edytuj utwór (Admin)">
                            &#9998;
                        </button>
                        <button class="icon-btn danger js-admin-delete-song" data-song-id="${song.id}" type="button" title="Usuń utwór (Admin)">
                            &times;
                        </button>` : ""}
                    </div>
                </article>`;
            })
            .join("");
    }

    // =====================================================
    // AKCJA PLAY + OCHRONA OFFLINE + UPDATE COOKIE
    // =====================================================
    async function handlePlaySong(songId) {
        const song =
            state.displayedSongs.find((s) => s.id === songId) ||
            state.allSongs.find((s) => s.id === songId);
        if (!song) return;

        const artistName = song.artist ? song.artist.name : `Artysta #${song.artist_id}`;
        state.currentSong = song;
        $("#player-title").textContent = song.title;
        $("#player-artist").textContent = `${artistName} · ${song.genre}`;
        $("#player-external-link").href = song.youtube_url;
        $("#player-external-link").classList.remove("hidden");

        // 1. Sprawdź tryb offline przed załadowaniem YouTube
        if (!isEffectivelyOnline()) {
            showPlayerOfflineBlock(
                "Odtwarzanie YouTube zablokowane (Tryb Offline)",
                `Nie można uruchomić strumienia YouTube dla "${song.title}" bez dostępu do internetu. Lokalne przeglądanie bazy SQL i wyszukiwanie działają nadal.`
            );
            showToast("Brak internetu — odtwarzanie YouTube jest zablokowane.", "warning");
            renderSongs();
            return;
        }

        // 2. Zaktualizuj plays_count i ciasteczko music_taste na backendzie (lokalny serwer)
        try {
            const playRes = await apiFetch(`/api/songs/${song.id}/play`, { method: "POST" });
            state.musicTaste = playRes.updated_music_taste || state.musicTaste;
            renderTasteBar();
            showToast(`Odtwarzam "${song.title}" · gust ${song.genre} (+1)`, "success");
        } catch (err) {
            showToast(`Błąd zapisu odtworzenia: ${err.message}`, "error");
        }

        // 3. Sprawdź rzeczywistą osiągalność YouTube (na wypadek Wi-Fi bez internetu)
        const reachable = await probeYouTubeConnectivity();
        if (!reachable) {
            showPlayerOfflineBlock(
                "Brak dostępu do YouTube (Offline / brak internetu)",
                `Nie udało się połączyć z YouTube dla "${song.title}". Lokalne dane aplikacji pozostają dostępne.`
            );
            showToast("Nie wykryto połączenia z YouTube — odtwarzacz zablokowany.", "warning");
        } else {
            loadYouTubeEmbed(song);
        }

        // 4. Odśwież listę utworów, aby pokazać nowe sortowanie z music_taste i plays_count
        await loadSongs();
        if (state.searchQuery.trim()) {
            await loadAllSongsCache();
        }
    }

    // =====================================================
    // RENDEROWANIE: ARTYŚCI
    // =====================================================
    function renderArtistsView() {
        const grid = $("#artists-grid");
        if (!state.artists.length) {
            grid.innerHTML = `<div class="empty-state">Brak artystów w bazie.</div>`;
            return;
        }

        grid.innerHTML = state.artists
            .map((artist) => {
                const count = state.allSongs.filter((s) => s.artist_id === artist.id).length;
                const initials = artist.name
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join("")
                    .toUpperCase();
                return `
                <article class="artist-card js-filter-artist" data-artist-name="${escapeHtml(artist.name)}">
                    <div class="artist-card-top">
                        <div class="artist-monogram">${escapeHtml(initials || "A")}</div>
                        <div>
                            <div class="artist-name">${escapeHtml(artist.name)}</div>
                            <div class="artist-country">${escapeHtml(artist.country || "Unknown")} &middot; ${count} utworów</div>
                        </div>
                    </div>
                    <p class="artist-bio">${escapeHtml(artist.bio || "Brak opisu artysty.")}</p>
                </article>`;
            })
            .join("");
    }

    // =====================================================
    // RENDEROWANIE I CRUD: PLAYLISTY (CRUD #3)
    // =====================================================
    function renderPlaylistsView() {
        const container = $("#playlists-container");
        if (!state.playlists.length) {
            container.innerHTML = `<div class="empty-state">Nie masz jeszcze żadnych playlist. Kliknij <strong>+ Nowa playlista</strong>, aby utworzyć pierwszą!</div>`;
            return;
        }

        container.innerHTML = state.playlists
            .map((pl) => {
                const songsHtml = pl.songs.length
                    ? pl.songs
                          .map((song) => {
                              const artistName = song.artist ? song.artist.name : "";
                              return `
                              <div class="playlist-song-row">
                                  <div class="playlist-song-left">
                                      <button class="play-btn js-play-song" style="width:30px;height:30px;" data-song-id="${song.id}" type="button" title="Odtwórz">
                                          <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
                                      </button>
                                      <div>
                                          <strong>${escapeHtml(song.title)}</strong>
                                          <span class="muted-text"> — ${escapeHtml(artistName)}</span>
                                      </div>
                                      <span class="genre-badge ${genreClass(song.genre)}">${escapeHtml(song.genre)}</span>
                                  </div>
                                  <button class="icon-btn danger js-remove-from-playlist" data-playlist-id="${pl.id}" data-song-id="${song.id}" type="button" title="Usuń z playlisty">&times;</button>
                              </div>`;
                          })
                          .join("")
                    : `<div class="muted-text">Brak utworów na tej playliście.</div>`;

                return `
                <article class="playlist-card">
                    <div class="playlist-card-head">
                        <div>
                            <div class="playlist-card-title">${escapeHtml(pl.name)} <span class="badge">${pl.songs.length} utworów</span></div>
                            <div class="playlist-card-desc">${escapeHtml(pl.description || "Bez opisu")}</div>
                        </div>
                        <div class="admin-row-actions">
                            <button class="btn btn-ghost btn-xs js-edit-playlist" data-playlist-id="${pl.id}" type="button">Edytuj</button>
                            <button class="btn btn-danger btn-xs js-delete-playlist" data-playlist-id="${pl.id}" type="button">Usuń</button>
                        </div>
                    </div>
                    <div class="playlist-songs-list">${songsHtml}</div>
                </article>`;
            })
            .join("");
    }

    function openPlaylistModal(playlist = null) {
        $("#playlist-edit-id").value = playlist ? String(playlist.id) : "";
        $("#playlist-modal-title").textContent = playlist ? `Edytuj playlistę: ${playlist.name}` : "Nowa playlista";
        $("#playlist-name").value = playlist ? playlist.name : "";
        $("#playlist-desc").value = playlist ? playlist.description || "" : "";

        const selectedIds = new Set(playlist ? playlist.songs.map((s) => s.id) : []);
        const picker = $("#playlist-songs-picker");
        picker.innerHTML = state.allSongs
            .map((song) => {
                const artistName = song.artist ? song.artist.name : "";
                return `
                <label class="picker-item">
                    <input type="checkbox" name="playlist_song_id" value="${song.id}" ${selectedIds.has(song.id) ? "checked" : ""}>
                    <span><strong>${escapeHtml(song.title)}</strong> <span class="muted-text">(${escapeHtml(artistName)} · ${escapeHtml(song.genre)})</span></span>
                </label>`;
            })
            .join("");

        openModal("playlist-modal");
    }

    function openAddToPlaylistModal(songId) {
        const song = state.allSongs.find((s) => s.id === songId) || state.displayedSongs.find((s) => s.id === songId);
        if (!song) return;

        $("#atp-title").textContent = `Dodaj "${song.title}" do playlisty`;
        const list = $("#atp-list");

        if (!state.playlists.length) {
            list.innerHTML = `
                <p class="muted-text">Nie masz jeszcze żadnej playlisty.</p>
                <button id="btn-atp-create-new" class="btn btn-primary btn-sm" type="button">+ Utwórz nową playlistę</button>
            `;
            $("#btn-atp-create-new").addEventListener("click", () => {
                closeModal("add-to-playlist-modal");
                openPlaylistModal(null);
            });
        } else {
            list.innerHTML = state.playlists
                .map((pl) => {
                    const alreadyIn = pl.songs.some((s) => s.id === songId);
                    return `
                    <div class="admin-row">
                        <div class="admin-row-info">
                            <div class="admin-row-title">${escapeHtml(pl.name)}</div>
                            <div class="admin-row-sub">${pl.songs.length} utworów</div>
                        </div>
                        <button
                            class="btn ${alreadyIn ? "btn-ghost" : "btn-primary"} btn-xs js-atp-toggle"
                            data-playlist-id="${pl.id}"
                            data-song-id="${songId}"
                            type="button"
                        >${alreadyIn ? "Usuń z playlisty" : "Dodaj"}</button>
                    </div>`;
                })
                .join("");
        }
        openModal("add-to-playlist-modal");
    }

    // =====================================================
    // RECENZJE UTWORU (CRUD #4)
    // =====================================================
    async function openReviewsModal(songId) {
        const song =
            state.displayedSongs.find((s) => s.id === songId) ||
            state.allSongs.find((s) => s.id === songId);
        if (!song) return;

        const artistName = song.artist ? song.artist.name : "";
        $("#reviews-modal-title").textContent = `Recenzje: ${song.title}`;
        $("#reviews-modal-subtitle").textContent = `${artistName} · ${song.genre}`;
        $("#review-song-id").value = String(songId);
        resetReviewForm();

        $("#review-form").classList.toggle("hidden", !state.authenticated);
        $("#review-guest-notice").classList.toggle("hidden", state.authenticated);

        openModal("reviews-modal");
        await loadSongReviews(songId);
    }

    function resetReviewForm() {
        $("#review-edit-id").value = "";
        $("#review-rating").value = "5";
        $("#review-comment").value = "";
        $("#btn-submit-review").textContent = "Dodaj recenzję";
        $("#btn-cancel-review-edit").classList.add("hidden");
    }

    async function loadSongReviews(songId) {
        const list = $("#reviews-list");
        list.innerHTML = `<div class="muted-text">Ładowanie recenzji...</div>`;
        try {
            const reviews = await apiFetch(`/api/reviews/song/${songId}`);
            if (!reviews.length) {
                list.innerHTML = `<div class="empty-state">Brak recenzji dla tego utworu. Bądź pierwszą osobą, która go oceni!</div>`;
                return;
            }
            list.innerHTML = reviews
                .map((rev) => {
                    const stars = "★".repeat(rev.rating) + "☆".repeat(5 - rev.rating);
                    const canEdit = state.authenticated && state.user.id === rev.user_id;
                    const canDelete = canEdit || state.user.role === "admin";
                    const dateStr = rev.created_at ? new Date(rev.created_at).toLocaleString("pl-PL") : "";
                    return `
                    <article class="review-item" data-review-id="${rev.id}">
                        <div class="review-item-head">
                            <div>
                                <strong>${escapeHtml(rev.username || "Użytkownik")}</strong>
                                <span class="review-stars" title="${rev.rating}/5">${stars}</span>
                                <span class="muted-text" style="font-size:0.75rem; margin-left:6px;">${escapeHtml(dateStr)}</span>
                            </div>
                            <div class="admin-row-actions">
                                ${canEdit ? `<button class="icon-btn js-edit-review" data-review-id="${rev.id}" data-rating="${rev.rating}" data-comment="${escapeHtml(rev.comment)}" type="button">Edytuj</button>` : ""}
                                ${canDelete ? `<button class="icon-btn danger js-delete-review" data-review-id="${rev.id}" data-song-id="${songId}" type="button">Usuń</button>` : ""}
                            </div>
                        </div>
                        <p class="review-comment">${escapeHtml(rev.comment)}</p>
                    </article>`;
                })
                .join("");
        } catch (err) {
            list.innerHTML = `<div class="form-error">${escapeHtml(err.message)}</div>`;
        }
    }

    // =====================================================
    // PANEL ADMINA (CRUD UTWORÓW I ARTYSTÓW)
    // =====================================================
    function populateArtistSelect() {
        const select = $("#song-artist");
        const prev = select.value;
        select.innerHTML = state.artists
            .map((a) => `<option value="${a.id}">${escapeHtml(a.name)} (${escapeHtml(a.country || "Unknown")})</option>`)
            .join("");
        if (prev && state.artists.some((a) => String(a.id) === prev)) {
            select.value = prev;
        }
    }

    function renderAdminSongs() {
        const list = $("#admin-songs-list");
        $("#admin-songs-total").textContent = String(state.allSongs.length);
        list.innerHTML = state.allSongs
            .map((song) => {
                const artistName = song.artist ? song.artist.name : `ID ${song.artist_id}`;
                return `
                <div class="admin-row">
                    <div class="admin-row-info">
                        <div class="admin-row-title">${escapeHtml(song.title)}</div>
                        <div class="admin-row-sub">${escapeHtml(artistName)} · ${escapeHtml(song.genre)} · ${escapeHtml(song.album || "Single")} · ${formatDuration(song.duration_sec)}</div>
                    </div>
                    <div class="admin-row-actions">
                        <button class="btn btn-ghost btn-xs js-admin-edit-song" data-song-id="${song.id}" type="button">Edytuj</button>
                        <button class="btn btn-danger btn-xs js-admin-delete-song" data-song-id="${song.id}" type="button">Usuń</button>
                    </div>
                </div>`;
            })
            .join("");
    }

    function renderAdminArtists() {
        const list = $("#admin-artists-list");
        $("#admin-artists-total").textContent = String(state.artists.length);
        list.innerHTML = state.artists
            .map(
                (artist) => `
                <div class="admin-row">
                    <div class="admin-row-info">
                        <div class="admin-row-title">${escapeHtml(artist.name)}</div>
                        <div class="admin-row-sub">${escapeHtml(artist.country || "Unknown")} · ${escapeHtml((artist.bio || "").slice(0, 64))}</div>
                    </div>
                    <div class="admin-row-actions">
                        <button class="btn btn-ghost btn-xs js-admin-edit-artist" data-artist-id="${artist.id}" type="button">Edytuj</button>
                        <button class="btn btn-danger btn-xs js-admin-delete-artist" data-artist-id="${artist.id}" type="button">Usuń</button>
                    </div>
                </div>`
            )
            .join("");
    }

    function startEditSong(songId) {
        const song = state.allSongs.find((s) => s.id === songId);
        if (!song) return;

        switchView("admin");
        switchAdminTab("songs");

        $("#song-edit-id").value = String(song.id);
        $("#admin-song-form-title").textContent = `Edytuj utwór #${song.id}`;
        $("#btn-cancel-song-edit").classList.remove("hidden");
        $("#btn-submit-song").textContent = "Zaktualizuj utwór";

        $("#song-title").value = song.title;
        $("#song-artist").value = String(song.artist_id);
        $("#song-genre").value = song.genre;
        $("#song-album").value = song.album || "Single";
        $("#song-duration").value = String(song.duration_sec);
        $("#song-youtube").value = song.youtube_url;
        $("#song-title").focus();
    }

    function resetAdminSongForm() {
        $("#admin-song-form").reset();
        $("#song-edit-id").value = "";
        $("#song-duration").value = "180";
        $("#admin-song-form-title").textContent = "Dodaj nowy utwór";
        $("#btn-cancel-song-edit").classList.add("hidden");
        $("#btn-submit-song").textContent = "Zapisz utwór";
    }

    function startEditArtist(artistId) {
        const artist = state.artists.find((a) => a.id === artistId);
        if (!artist) return;

        $("#artist-edit-id").value = String(artist.id);
        $("#admin-artist-form-title").textContent = `Edytuj artystę #${artist.id}`;
        $("#btn-cancel-artist-edit").classList.remove("hidden");
        $("#btn-submit-artist").textContent = "Zaktualizuj artystę";

        $("#artist-name").value = artist.name;
        $("#artist-country").value = artist.country || "";
        $("#artist-bio").value = artist.bio || "";
        $("#artist-avatar").value = artist.avatar_url || "";
        $("#artist-name").focus();
    }

    function resetAdminArtistForm() {
        $("#admin-artist-form").reset();
        $("#artist-edit-id").value = "";
        $("#admin-artist-form-title").textContent = "Dodaj nowego artystę";
        $("#btn-cancel-artist-edit").classList.add("hidden");
        $("#btn-submit-artist").textContent = "Zapisz artystę";
    }

    // =====================================================
    // NAWIGACJA I MODALE
    // =====================================================
    function switchView(viewName) {
        if (viewName === "admin" && state.user.role !== "admin") {
            showToast("Panel Admina wymaga uprawnień administratora.", "error");
            return;
        }
        state.activeView = viewName;
        $$(".nav-item").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.view === viewName);
        });
        $$(".view-section").forEach((sec) => {
            sec.classList.toggle("active", sec.id === `view-${viewName}`);
        });

        if (viewName === "playlists") {
            loadPlaylists();
        } else if (viewName === "artists") {
            renderArtistsView();
        }
    }

    function switchAdminTab(tabName) {
        $$("[data-admin-tab]").forEach((btn) => {
            btn.classList.toggle("active", btn.dataset.adminTab === tabName);
        });
        $$(".admin-tab-panel").forEach((panel) => {
            panel.classList.toggle("active", panel.id === `admin-tab-${tabName}`);
        });
    }

    function openModal(id) {
        $(`#${id}`).classList.remove("hidden");
    }

    function closeModal(id) {
        $(`#${id}`).classList.add("hidden");
    }

    // =====================================================
    // ZDARZENIA DOM
    // =====================================================
    function bindEvents() {
        // Nawigacja w sidebarze
        $$(".nav-item").forEach((btn) => {
            btn.addEventListener("click", () => switchView(btn.dataset.view));
        });

        // Sub-taby Panelu Admina
        $$("[data-admin-tab]").forEach((btn) => {
            btn.addEventListener("click", () => switchAdminTab(btn.dataset.adminTab));
        });

        // Modale zamykanie
        document.addEventListener("click", (e) => {
            const closeTarget = e.target.closest("[data-close-modal]");
            if (closeTarget) {
                closeModal(closeTarget.dataset.closeModal);
            }
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                $$(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
            }
        });

        // Zdarzenia sieciowe (Offline Guard)
        window.addEventListener("offline", () => {
            state.browserOnline = false;
            updateNetworkUI();
            showToast("Wykryto utratę połączenia z internetem (Tryb Offline).", "warning");
        });

        window.addEventListener("online", () => {
            state.browserOnline = true;
            state.youtubeReachable = true;
            updateNetworkUI();
            showToast("Połączenie z internetem przywrócone — odtwarzacz YouTube aktywny.", "success");
        });

        $("#toggle-simulate-offline").addEventListener("change", (e) => {
            state.simulateOffline = e.target.checked;
            if (!state.simulateOffline) {
                state.youtubeReachable = true;
            }
            updateNetworkUI();
            showToast(
                state.simulateOffline
                    ? "Włączono symulację trybu Offline (YouTube zablokowany)."
                    : "Wyłączono symulację trybu Offline.",
                state.simulateOffline ? "warning" : "success"
            );
        });

        $("#btn-disable-sim-offline").addEventListener("click", () => {
            state.simulateOffline = false;
            state.youtubeReachable = true;
            updateNetworkUI();
            showToast("Przywrócono tryb Online.", "success");
        });

        // Kontrolki dolnego odtwarzacza
        $("#btn-toggle-video").addEventListener("click", () => {
            state.videoVisible = !state.videoVisible;
            $("#player-stage").classList.toggle("hidden", !state.videoVisible);
            $(".app-shell").classList.toggle("player-expanded", state.videoVisible);
            $("#btn-toggle-video").textContent = state.videoVisible ? "Ukryj wideo" : "Pokaż wideo";
        });

        $("#btn-stop-player").addEventListener("click", stopPlayer);

        // Live wyszukiwanie po wzorcu (/api/songs/search?q=)
        const searchInput = $("#search-input");
        const clearBtn = $("#btn-clear-search");

        searchInput.addEventListener("input", () => {
            const val = searchInput.value;
            state.searchQuery = val;
            clearBtn.classList.toggle("hidden", val.length === 0);
            if (state.activeView !== "library" && val.trim().length > 0) {
                switchView("library");
            }
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = setTimeout(() => {
                loadSongs().catch((err) => showToast(err.message, "error"));
            }, 220);
        });

        clearBtn.addEventListener("click", () => {
            searchInput.value = "";
            state.searchQuery = "";
            clearBtn.classList.add("hidden");
            loadSongs().catch((err) => showToast(err.message, "error"));
        });

        // Reset ciasteczka music_taste
        $("#btn-reset-taste").addEventListener("click", async () => {
            try {
                await apiFetch("/api/taste", { method: "DELETE" });
                state.musicTaste = {};
                renderTasteBar();
                await loadSongs();
                showToast("Zresetowano preferencje gatunkowe (ciasteczko music_taste).", "info");
            } catch (err) {
                showToast(err.message, "error");
            }
        });

        // Filtry gatunków
        $("#genre-filters").addEventListener("click", (e) => {
            const chip = e.target.closest(".filter-chip");
            if (!chip) return;
            state.activeGenre = chip.dataset.genre;
            renderGenreFilters();
            renderSongs();
        });

        // Delegacja akcji na listach (Play, Recenzje, Playlisty, Admin CRUD, Artyści)
        document.addEventListener("click", async (e) => {
            const playBtn = e.target.closest(".js-play-song");
            if (playBtn) {
                await handlePlaySong(Number(playBtn.dataset.songId));
                return;
            }

            const reviewsBtn = e.target.closest(".js-open-reviews");
            if (reviewsBtn) {
                await openReviewsModal(Number(reviewsBtn.dataset.songId));
                return;
            }

            const atpBtn = e.target.closest(".js-open-atp");
            if (atpBtn) {
                openAddToPlaylistModal(Number(atpBtn.dataset.songId));
                return;
            }

            const atpToggle = e.target.closest(".js-atp-toggle");
            if (atpToggle) {
                const playlistId = Number(atpToggle.dataset.playlistId);
                const songId = Number(atpToggle.dataset.songId);
                const pl = state.playlists.find((p) => p.id === playlistId);
                if (!pl) return;
                const currentIds = pl.songs.map((s) => s.id);
                const nextIds = currentIds.includes(songId)
                    ? currentIds.filter((id) => id !== songId)
                    : [...currentIds, songId];
                try {
                    await apiFetch(`/api/playlists/${playlistId}`, {
                        method: "PUT",
                        body: JSON.stringify({ song_ids: nextIds }),
                    });
                    await loadPlaylists();
                    openAddToPlaylistModal(songId);
                    showToast("Zaktualizowano playlistę.", "success");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            const removeFromPlBtn = e.target.closest(".js-remove-from-playlist");
            if (removeFromPlBtn) {
                const playlistId = Number(removeFromPlBtn.dataset.playlistId);
                const songId = Number(removeFromPlBtn.dataset.songId);
                const pl = state.playlists.find((p) => p.id === playlistId);
                if (!pl) return;
                const nextIds = pl.songs.map((s) => s.id).filter((id) => id !== songId);
                try {
                    await apiFetch(`/api/playlists/${playlistId}`, {
                        method: "PUT",
                        body: JSON.stringify({ song_ids: nextIds }),
                    });
                    await loadPlaylists();
                    showToast("Usunięto utwór z playlisty.", "info");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            const editPlBtn = e.target.closest(".js-edit-playlist");
            if (editPlBtn) {
                const pl = state.playlists.find((p) => p.id === Number(editPlBtn.dataset.playlistId));
                if (pl) openPlaylistModal(pl);
                return;
            }

            const delPlBtn = e.target.closest(".js-delete-playlist");
            if (delPlBtn) {
                const id = Number(delPlBtn.dataset.playlistId);
                if (!confirm("Czy na pewno chcesz usunąć tę playlistę?")) return;
                try {
                    await apiFetch(`/api/playlists/${id}`, { method: "DELETE" });
                    await loadPlaylists();
                    showToast("Usunięto playlistę.", "info");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            const editRevBtn = e.target.closest(".js-edit-review");
            if (editRevBtn) {
                $("#review-edit-id").value = editRevBtn.dataset.reviewId;
                $("#review-rating").value = editRevBtn.dataset.rating;
                $("#review-comment").value = editRevBtn.dataset.comment;
                $("#btn-submit-review").textContent = "Zapisz zmiany";
                $("#btn-cancel-review-edit").classList.remove("hidden");
                $("#review-comment").focus();
                return;
            }

            const delRevBtn = e.target.closest(".js-delete-review");
            if (delRevBtn) {
                const reviewId = Number(delRevBtn.dataset.reviewId);
                const songId = Number(delRevBtn.dataset.songId);
                if (!confirm("Usunąć tę recenzję?")) return;
                try {
                    await apiFetch(`/api/reviews/${reviewId}`, { method: "DELETE" });
                    await loadSongReviews(songId);
                    showToast("Usunięto recenzję.", "info");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            const artistCard = e.target.closest(".js-filter-artist");
            if (artistCard) {
                const name = artistCard.dataset.artistName;
                searchInput.value = name;
                state.searchQuery = name;
                state.activeGenre = "ALL";
                clearBtn.classList.remove("hidden");
                switchView("library");
                await loadSongs();
                return;
            }

            const editSongBtn = e.target.closest(".js-admin-edit-song");
            if (editSongBtn) {
                startEditSong(Number(editSongBtn.dataset.songId));
                return;
            }

            const delSongBtn = e.target.closest(".js-admin-delete-song");
            if (delSongBtn) {
                const id = Number(delSongBtn.dataset.songId);
                if (!confirm("Czy na pewno usunąć ten utwór z bazy?")) return;
                try {
                    await apiFetch(`/api/songs/${id}`, { method: "DELETE" });
                    if (state.currentSong && state.currentSong.id === id) {
                        stopPlayer();
                    }
                    await loadAllSongsCache();
                    await loadSongs();
                    showToast("Utwór został usunięty.", "info");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            const editArtistBtn = e.target.closest(".js-admin-edit-artist");
            if (editArtistBtn) {
                startEditArtist(Number(editArtistBtn.dataset.artistId));
                return;
            }

            const delArtistBtn = e.target.closest(".js-admin-delete-artist");
            if (delArtistBtn) {
                const id = Number(delArtistBtn.dataset.artistId);
                if (!confirm("Usunąć artystę oraz wszystkie jego utwory?")) return;
                try {
                    await apiFetch(`/api/artists/${id}`, { method: "DELETE" });
                    await loadArtists();
                    await loadAllSongsCache();
                    await loadSongs();
                    showToast("Artysta został usunięty.", "info");
                } catch (err) {
                    showToast(err.message, "error");
                }
                return;
            }

            if (e.target.closest(".js-trigger-auth")) {
                openModal("auth-modal");
            }
        });

        // Auth modal controls
        $("#btn-open-auth").addEventListener("click", () => {
            $("#login-error").classList.add("hidden");
            $("#register-error").classList.add("hidden");
            openModal("auth-modal");
        });

        $$("[data-auth-tab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const tab = btn.dataset.authTab;
                $$("[data-auth-tab]").forEach((b) => b.classList.toggle("active", b.dataset.authTab === tab));
                $("#login-form").classList.toggle("hidden", tab !== "login");
                $("#register-form").classList.toggle("hidden", tab !== "register");
            });
        });

        $$(".js-fill-demo").forEach((btn) => {
            btn.addEventListener("click", () => {
                $("#login-username").value = btn.dataset.u;
                $("#login-password").value = btn.dataset.p;
            });
        });

        $("#login-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const errEl = $("#login-error");
            errEl.classList.add("hidden");
            try {
                const res = await apiFetch("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({
                        username: $("#login-username").value.trim(),
                        password: $("#login-password").value,
                    }),
                });
                closeModal("auth-modal");
                $("#login-form").reset();
                await refreshSession();
                await loadPlaylists();
                renderSongs();
                showToast(`Zalogowano jako ${res.user.username} (${res.user.role}).`, "success");
            } catch (err) {
                errEl.textContent = err.message;
                errEl.classList.remove("hidden");
            }
        });

        $("#register-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const errEl = $("#register-error");
            errEl.classList.add("hidden");
            const username = $("#reg-username").value.trim();
            const password = $("#reg-password").value;
            try {
                await apiFetch("/api/auth/register", {
                    method: "POST",
                    body: JSON.stringify({ username, password }),
                });
                // Automatyczne logowanie po rejestracji
                await apiFetch("/api/auth/login", {
                    method: "POST",
                    body: JSON.stringify({ username, password }),
                });
                closeModal("auth-modal");
                $("#register-form").reset();
                await refreshSession();
                await loadPlaylists();
                renderSongs();
                showToast(`Konto "${username}" utworzone i zalogowane!`, "success");
            } catch (err) {
                errEl.textContent = err.message;
                errEl.classList.remove("hidden");
            }
        });

        $("#btn-logout").addEventListener("click", async () => {
            try {
                await apiFetch("/api/auth/logout", { method: "POST" });
                await refreshSession();
                await loadPlaylists();
                renderSongs();
                showToast("Wylogowano pomyślnie (tryb Gość).", "info");
            } catch (err) {
                showToast(err.message, "error");
            }
        });

        // Formularz Playlisty
        $("#btn-new-playlist").addEventListener("click", () => openPlaylistModal(null));
        $("#playlist-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = $("#playlist-edit-id").value;
            const songIds = $$('input[name="playlist_song_id"]:checked').map((cb) => Number(cb.value));
            const payload = {
                name: $("#playlist-name").value.trim(),
                description: $("#playlist-desc").value.trim(),
                song_ids: songIds,
            };
            try {
                if (editId) {
                    await apiFetch(`/api/playlists/${editId}`, {
                        method: "PUT",
                        body: JSON.stringify(payload),
                    });
                    showToast("Zaktualizowano playlistę.", "success");
                } else {
                    await apiFetch("/api/playlists", {
                        method: "POST",
                        body: JSON.stringify(payload),
                    });
                    showToast("Utworzono nową playlistę.", "success");
                }
                closeModal("playlist-modal");
                await loadPlaylists();
            } catch (err) {
                showToast(err.message, "error");
            }
        });

        // Formularz Recenzji
        $("#btn-cancel-review-edit").addEventListener("click", resetReviewForm);
        $("#review-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const songId = Number($("#review-song-id").value);
            const editId = $("#review-edit-id").value;
            const rating = Number($("#review-rating").value);
            const comment = $("#review-comment").value.trim();

            try {
                if (editId) {
                    await apiFetch(`/api/reviews/${editId}`, {
                        method: "PUT",
                        body: JSON.stringify({ rating, comment }),
                    });
                    showToast("Zaktualizowano recenzję.", "success");
                } else {
                    await apiFetch("/api/reviews", {
                        method: "POST",
                        body: JSON.stringify({ song_id: songId, rating, comment }),
                    });
                    showToast("Dodano recenzję.", "success");
                }
                resetReviewForm();
                await loadSongReviews(songId);
            } catch (err) {
                showToast(err.message, "error");
            }
        });

        // Admin Formularz Utworu (CREATE / UPDATE)
        $("#btn-cancel-song-edit").addEventListener("click", resetAdminSongForm);
        $("#admin-song-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = $("#song-edit-id").value;
            const payload = {
                title: $("#song-title").value.trim(),
                artist_id: Number($("#song-artist").value),
                genre: $("#song-genre").value.trim().toUpperCase(),
                album: $("#song-album").value.trim() || "Single",
                duration_sec: Number($("#song-duration").value),
                youtube_url: $("#song-youtube").value.trim(),
            };
            try {
                if (editId) {
                    await apiFetch(`/api/songs/${editId}`, {
                        method: "PUT",
                        body: JSON.stringify(payload),
                    });
                    showToast(`Zaktualizowano utwór "${payload.title}".`, "success");
                } else {
                    await apiFetch("/api/songs", {
                        method: "POST",
                        body: JSON.stringify(payload),
                    });
                    showToast(`Dodano nowy utwór "${payload.title}".`, "success");
                }
                resetAdminSongForm();
                await loadAllSongsCache();
                await loadSongs();
            } catch (err) {
                showToast(err.message, "error");
            }
        });

        // Admin Formularz Artysty (CREATE / UPDATE)
        $("#btn-cancel-artist-edit").addEventListener("click", resetAdminArtistForm);
        $("#admin-artist-form").addEventListener("submit", async (e) => {
            e.preventDefault();
            const editId = $("#artist-edit-id").value;
            const payload = {
                name: $("#artist-name").value.trim(),
                country: $("#artist-country").value.trim() || "Unknown",
                bio: $("#artist-bio").value.trim(),
            };
            const avatarVal = $("#artist-avatar").value.trim();
            if (avatarVal) {
                payload.avatar_url = avatarVal;
            }
            try {
                if (editId) {
                    await apiFetch(`/api/artists/${editId}`, {
                        method: "PUT",
                        body: JSON.stringify(payload),
                    });
                    showToast(`Zaktualizowano artystę "${payload.name}".`, "success");
                } else {
                    await apiFetch("/api/artists", {
                        method: "POST",
                        body: JSON.stringify(payload),
                    });
                    showToast(`Dodano nowego artystę "${payload.name}".`, "success");
                }
                resetAdminArtistForm();
                await loadArtists();
            } catch (err) {
                showToast(err.message, "error");
            }
        });
    }

    // =====================================================
    // START APLIKACJI
    // =====================================================
    async function init() {
        bindEvents();
        updateNetworkUI();
        await refreshSession();
        await Promise.all([loadTaste(), loadSongs(), loadArtists()]);
        await loadPlaylists();
    }

    document.addEventListener("DOMContentLoaded", init);
})();
