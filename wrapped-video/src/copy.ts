import { Language } from "./types";

export interface WrappedCopy {
  kicker: string;
  introSub: (username: string) => string;
  scaleKicker: string;
  scaleHeadline: string;
  minutesLabel: string;
  playsLabel: string;
  songsLabel: string;
  daysLabel: string;
  avgDayLabel: (dur: string) => string;
  rhythmKicker: string;
  peakAt: (hour: string) => string;
  streakBadge: (n: number) => string;
  weekdays: string[];
  chronotypes: Record<string, { title: string; line: string }>;
  genresKicker: string;
  genresHeadline: string;
  artistsKicker: string;
  artistsTopLabel: string;
  artistsRunnerUp: string;
  playsShort: (n: number) => string;
  songsShort: (n: number) => string;
  topSongKicker: string;
  topSongSub: (plays: number, dur: string) => string;
  topSongsKicker: string;
  topSongsHeadline: string;
  wildcardAlbumKicker: string;
  wildcardPeakDayKicker: string;
  wildcardPeakDaySub: (plays: number) => string;
  wildcardStreakKicker: string;
  wildcardStreakHeadline: (n: number) => string;
  outroKicker: string;
  outroTopArtist: string;
  outroTopSong: string;
  outroTopArtists: string;
  outroTopSongs: string;
  outroTopGenre: string;
  outroPersona: string;
  outroMinutes: string;
  outroMinutesFull: string;
  outroPlays: string;
  outroFooter: string;
  nowPlaying: string;
  archetypes: Record<string, { title: string; subtitle: string }>;
}

const COPY: Record<Language, WrappedCopy> = {
  en: {
    kicker: "RAINY WRAPPED",
    introSub: (u) => `Built from ${u}'s listening`,
    scaleKicker: "THE SOUNDTRACK VOLUME",
    scaleHeadline: "Every minute added up.",
    minutesLabel: "Minutes listened",
    playsLabel: "Total plays",
    songsLabel: "Unique songs",
    daysLabel: "Active days",
    avgDayLabel: (d) => `${d} per active day`,
    rhythmKicker: "YOUR LISTENING CLOCK",
    peakAt: (h) => `Peak hour · ${h}:00`,
    streakBadge: (n) => `${n}-day streak`,
    weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    chronotypes: {
      early_bird: { title: "Early Riser", line: "Your mornings kick off with music." },
      day_drifter: { title: "Daytime Selector", line: "Steady soundtrack through the day." },
      golden_hour: { title: "Golden Hour Listener", line: "You peak as the sun goes down." },
      night_owl: { title: "Night Owl", line: "Your best sessions start after dark." },
      after_hours: { title: "After-Hours Voyager", line: "Deep into the midnight frequencies." },
    },
    genresKicker: "SONIC DNA",
    genresHeadline: "The sounds that shaped it.",
    artistsKicker: "MOST PLAYED ARTISTS",
    artistsTopLabel: "#1 ARTIST",
    artistsRunnerUp: "THE REST OF YOUR TOP 5",
    playsShort: (n) => (n === 1 ? "1 play" : `${n} plays`),
    songsShort: (n) => (n === 1 ? "1 track" : `${n} tracks`),
    topSongKicker: "YOUR #1 SONG ON REPEAT",
    topSongSub: (p, d) => `${p} plays · ${d} together`,
    topSongsKicker: "TOP 5 TRACKS",
    topSongsHeadline: "The rotation that defined it.",
    wildcardAlbumKicker: "ALBUM ON HEAVY ROTATION",
    wildcardPeakDayKicker: "BIGGEST LISTENING DAY",
    wildcardPeakDaySub: (p) => `${p} tracks spun in a single day`,
    wildcardStreakKicker: "UNSTOPPABLE MOMENTUM",
    wildcardStreakHeadline: (n) => `${n} days in a row`,
    outroKicker: "YOUR LISTENING PERSONA",
    outroTopArtist: "Top Artist",
    outroTopSong: "Top Song",
    outroTopArtists: "Top Artists",
    outroTopSongs: "Top Songs",
    outroTopGenre: "Top Genre",
    outroPersona: "Persona",
    outroMinutes: "Time",
    outroMinutesFull: "Minutes Listened",
    outroPlays: "Plays",
    outroFooter: "RAINY WRAPPED",
    nowPlaying: "NOW PLAYING",
    archetypes: {
      devoted_looper: { title: "The Devoted Looper", subtitle: "When a track hits, you live inside it." },
      sonic_explorer: { title: "The Sonic Explorer", subtitle: "Always chasing fresh tracks and new moods." },
      streak_machine: { title: "The Streak Machine", subtitle: "Music wasn't optional — it was daily oxygen." },
      night_voyager: { title: "The Midnight Voyager", subtitle: "Your clearest signal arrives after dark." },
      album_purist: { title: "The Album Purist", subtitle: "Deep dives over quick skips." },
      rhythm_keeper: { title: "The Rhythm Keeper", subtitle: "A balanced, dialed-in daily rotation." },
    },
  },
  es: {
    kicker: "RAINY WRAPPED",
    introSub: (u) => `Creado con las escuchas de ${u}`,
    scaleKicker: "TU VOLUMEN DE ESCUCHA",
    scaleHeadline: "Cada minuto contó.",
    minutesLabel: "Minutos escuchados",
    playsLabel: "Reproducciones",
    songsLabel: "Canciones distintas",
    daysLabel: "Días activos",
    avgDayLabel: (d) => `${d} por día activo`,
    rhythmKicker: "TU RELOJ MUSICAL",
    peakAt: (h) => `Hora pico · ${h}:00`,
    streakBadge: (n) => `Racha de ${n} días`,
    weekdays: ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"],
    chronotypes: {
      early_bird: { title: "Madrugador Musical", line: "Tus mañanas arrancan con ritmo." },
      day_drifter: { title: "Selector Diurno", line: "Banda sonora constante todo el día." },
      golden_hour: { title: "Atardecer en Loop", line: "Tu punto fuerte llega al caer la tarde." },
      night_owl: { title: "Búho Nocturno", line: "Tus mejores sesiones empiezan de noche." },
      after_hours: { title: "Viajero de Madrugada", line: "Sintonizado en frecuencias de medianoche." },
    },
    genresKicker: "ADN SONORO",
    genresHeadline: "Los géneros que lo marcaron.",
    artistsKicker: "ARTISTAS MÁS ESCUCHADOS",
    artistsTopLabel: "ARTISTA #1",
    artistsRunnerUp: "EL RESTO DE TU TOP 5",
    playsShort: (n) => (n === 1 ? "1 reprod." : `${n} reprod.`),
    songsShort: (n) => (n === 1 ? "1 canción" : `${n} canciones`),
    topSongKicker: "TU CANCIÓN #1 EN BUCLE",
    topSongSub: (p, d) => `${p} reproducciones · ${d} juntos`,
    topSongsKicker: "TOP 5 CANCIONES",
    topSongsHeadline: "La rotación que definió esta etapa.",
    wildcardAlbumKicker: "ÁLBUM EN ROTACIÓN",
    wildcardPeakDayKicker: "TU MAYOR MARATÓN",
    wildcardPeakDaySub: (p) => `${p} canciones en un solo día`,
    wildcardStreakKicker: "RACHA IMPARABLE",
    wildcardStreakHeadline: (n) => `${n} días seguidos`,
    outroKicker: "TU PERFIL MUSICAL",
    outroTopArtist: "Artista #1",
    outroTopSong: "Canción #1",
    outroTopArtists: "Top Artistas",
    outroTopSongs: "Top Canciones",
    outroTopGenre: "Género Top",
    outroPersona: "Perfil",
    outroMinutes: "Tiempo",
    outroMinutesFull: "Minutos escuchados",
    outroPlays: "Reprod.",
    outroFooter: "RAINY WRAPPED",
    nowPlaying: "SONANDO",
    archetypes: {
      devoted_looper: { title: "Fiel al Bucle", subtitle: "Cuando un tema pega, vives dentro de él." },
      sonic_explorer: { title: "Explorador Sonoro", subtitle: "Siempre descubriendo temas y vibras nuevas." },
      streak_machine: { title: "Imparable Diario", subtitle: "La música fue oxígeno cada día." },
      night_voyager: { title: "Viajero Nocturno", subtitle: "Tu mejor señal aparece cuando cae la noche." },
      album_purist: { title: "Purista de Álbumes", subtitle: "Escuchas de principio a fin." },
      rhythm_keeper: { title: "Guardián del Ritmo", subtitle: "Una rotación equilibrada y afinada." },
    },
  },
  ca: {
    kicker: "RAINY WRAPPED",
    introSub: (u) => `Creat amb les escoltes de ${u}`,
    scaleKicker: "EL TEU VOLUM D'ESCOLTA",
    scaleHeadline: "Cada minut va comptar.",
    minutesLabel: "Minuts escoltats",
    playsLabel: "Reproduccions",
    songsLabel: "Cançons diferents",
    daysLabel: "Dies actius",
    avgDayLabel: (d) => `${d} per dia actiu`,
    rhythmKicker: "EL TEU RELLOTGE MUSICAL",
    peakAt: (h) => `Hora pic · ${h}:00`,
    streakBadge: (n) => `Ratxa de ${n} dies`,
    weekdays: ["Dl", "Dt", "Dc", "Dj", "Dv", "Ds", "Dg"],
    chronotypes: {
      early_bird: { title: "Matinador Musical", line: "Els teus matins arrenquen amb ritme." },
      day_drifter: { title: "Selector Diürn", line: "Banda sonora constant tot el dia." },
      golden_hour: { title: "Capvespre en Bucle", line: "El teu pic arriba al capvespre." },
      night_owl: { title: "Mussol Nocturn", line: "Les millors sessions comencen de nit." },
      after_hours: { title: "Viatger de Matinada", line: "Sintonitzat a la mitjanit." },
    },
    genresKicker: "ADN SONOR",
    genresHeadline: "Els gèneres que ho van marcar.",
    artistsKicker: "ARTISTES MÉS ESCOLTATS",
    artistsTopLabel: "ARTISTA #1",
    artistsRunnerUp: "LA RESTA DEL TEU TOP 5",
    playsShort: (n) => (n === 1 ? "1 reprod." : `${n} reprod.`),
    songsShort: (n) => (n === 1 ? "1 cançó" : `${n} cançons`),
    topSongKicker: "LA TEVA CANÇÓ #1 EN BUCLE",
    topSongSub: (p, d) => `${p} reproduccions · ${d} junts`,
    topSongsKicker: "TOP 5 CANÇONS",
    topSongsHeadline: "La rotació que va definir l'etapa.",
    wildcardAlbumKicker: "ÀLBUM EN ROTACIÓ",
    wildcardPeakDayKicker: "LA TEVA MAJOR MARATÓ",
    wildcardPeakDaySub: (p) => `${p} cançons en un sol dia`,
    wildcardStreakKicker: "RATXA IMPARABLE",
    wildcardStreakHeadline: (n) => `${n} dies seguits`,
    outroKicker: "EL TEU PERFIL MUSICAL",
    outroTopArtist: "Artista #1",
    outroTopSong: "Cançó #1",
    outroTopArtists: "Top Artistes",
    outroTopSongs: "Top Cançons",
    outroTopGenre: "Gènere Top",
    outroPersona: "Perfil",
    outroMinutes: "Temps",
    outroMinutesFull: "Minuts escoltats",
    outroPlays: "Reprod.",
    outroFooter: "RAINY WRAPPED",
    nowPlaying: "SONANT",
    archetypes: {
      devoted_looper: { title: "Fidel al Bucle", subtitle: "Quan un tema encaixa, hi vius a dins." },
      sonic_explorer: { title: "Explorador Sonor", subtitle: "Sempre descobrint nous temes." },
      streak_machine: { title: "Imparable Diari", subtitle: "La música va ser oxigen cada dia." },
      night_voyager: { title: "Viatger Nocturn", subtitle: "La teva millor senyal arriba de nit." },
      album_purist: { title: "Purista d'Àlbums", subtitle: "Escoltes completes i immersives." },
      rhythm_keeper: { title: "Guardià del Ritme", subtitle: "Una rotació equilibrada i constant." },
    },
  },
  pl: {
    kicker: "RAINY WRAPPED",
    introSub: (u) => `Stworzone z historii ${u}`,
    scaleKicker: "SKALA SŁUCHANIA",
    scaleHeadline: "Każda minuta miała znaczenie.",
    minutesLabel: "Minuty słuchania",
    playsLabel: "Odtworzenia",
    songsLabel: "Unikalne utwory",
    daysLabel: "Aktywne dni",
    avgDayLabel: (d) => `${d} dziennie`,
    rhythmKicker: "TWÓJ ZEGAR MUZYCZNY",
    peakAt: (h) => `Szczyt · ${h}:00`,
    streakBadge: (n) => `Seria ${n} dni`,
    weekdays: ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"],
    chronotypes: {
      early_bird: { title: "Ranny Ptaszek", line: "Twoje poranki zaczynają się od muzyki." },
      day_drifter: { title: "Dzienny Selekcjoner", line: "Równy rytm przez cały dzień." },
      golden_hour: { title: "Złota Godzina", line: "Najwięcej słuchasz o zachodzie." },
      night_owl: { title: "Nocny Marek", line: "Najlepsze sesje zaczynają się po zmroku." },
      after_hours: { title: "Nocny Podróżnik", line: "Głęboko w nocnych częstotliwościach." },
    },
    genresKicker: "MUZYCZNE DNA",
    genresHeadline: "Brzmienia, które to ukształtowały.",
    artistsKicker: "NAJPOPULARNIEJSI ARTYŚCI",
    artistsTopLabel: "ARTYSTA #1",
    artistsRunnerUp: "RESZTA TWOJEGO TOP 5",
    playsShort: (n) => `${n} odtw.`,
    songsShort: (n) => `${n} utw.`,
    topSongKicker: "TWÓJ UTWÓR #1 NA PĘTLI",
    topSongSub: (p, d) => `${p} odtworzeń · ${d} razem`,
    topSongsKicker: "TOP 5 UTWORÓW",
    topSongsHeadline: "Rotacja, która to zdefiniowała.",
    wildcardAlbumKicker: "ALBUM NA PĘTLI",
    wildcardPeakDayKicker: "NAJWIĘKSZY MARATON",
    wildcardPeakDaySub: (p) => `${p} utworów jednego dnia`,
    wildcardStreakKicker: "SERIA BEZ PRZERWY",
    wildcardStreakHeadline: (n) => `${n} dni z rzędu`,
    outroKicker: "TWÓJ PROFIL SŁUCHACZA",
    outroTopArtist: "Artysta #1",
    outroTopSong: "Utwór #1",
    outroTopArtists: "Top Artyści",
    outroTopSongs: "Top Utwory",
    outroTopGenre: "Top Gatunek",
    outroPersona: "Profil",
    outroMinutes: "Czas",
    outroMinutesFull: "Minuty słuchania",
    outroPlays: "Odtw.",
    outroFooter: "RAINY WRAPPED",
    nowPlaying: "TERAZ GRA",
    archetypes: {
      devoted_looper: { title: "Mistrz Pętli", subtitle: "Gdy utwór siądzie, żyjesz w nim." },
      sonic_explorer: { title: "Odkrywca Brzmień", subtitle: "Zawsze w pogoni za nowymi numerami." },
      streak_machine: { title: "Maszyna Serii", subtitle: "Muzyka każdego dnia bez wyjątku." },
      night_voyager: { title: "Nocny Podróżnik", subtitle: "Najlepszy klimat przychodzi po zmroku." },
      album_purist: { title: "Purysta Albumów", subtitle: "Pełne albumy zamiast szybkich skipów." },
      rhythm_keeper: { title: "Strażnik Rytmu", subtitle: "Wyważona, codzienna rotacja." },
    },
  },
};

export function getCopy(lang: Language): WrappedCopy {
  return COPY[lang] || COPY.en;
}
