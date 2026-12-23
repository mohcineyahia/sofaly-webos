// Synthetic showcase catalog for the fake Xtream server: invented titles, synopses and
// categories, with posters and backdrops drawn here as SVG. It exists so the interface can
// be judged and captured with artwork, without any real provider, title or image.

const MOVIE_CATEGORIES = [
  ["101", "|FR| Drame"],
  ["102", "|FR| Thriller"],
  ["103", "|FR| Comédie"],
  ["104", "|FR| Documentaire"],
  ["105", "|FR| Aventure"],
  ["106", "|FR| Science-fiction"],
];

const SERIES_CATEGORIES = [
  ["201", "|FR| Séries drame"],
  ["202", "|FR| Séries policières"],
  ["203", "|FR| Animation"],
  ["204", "|FR| Séries documentaires"],
];

// [name, category, year, minutes, synopsis]
const MOVIES = [
  [
    "Les Cendres d'Août",
    "101",
    2024,
    124,
    "Une famille se retrouve dans la maison de l'été au moment où éclate le dernier orage de la saison.",
  ],
  [
    "Le Marin d'Orsa",
    "101",
    2021,
    112,
    "Un pêcheur vieillissant accepte un dernier voyage pour ramener son fils à terre.",
  ],
  [
    "|FR| La Maison sur la dune",
    "101",
    2019,
    104,
    "Deux sœurs que tout oppose héritent d'une maison que le sable reprend peu à peu.",
  ],
  [
    "Terre de Verre",
    "101",
    2023,
    131,
    "Dans une vallée de verriers, une apprentie découvre le secret du four qui ne s'éteint jamais.",
  ],
  [
    "Les Heures Claires",
    "101",
    2018,
    98,
    "Un pianiste de bar compte les nuits qui lui restent avant la fermeture de son club.",
  ],
  [
    "Un Hiver à Valcourt",
    "101",
    2016,
    117,
    "Coupé du monde par la neige, un village apprend à vivre avec ses secrets.",
  ],
  [
    "Marais Noir",
    "102",
    2022,
    109,
    "Une inspectrice revient dans le marais de son enfance pour une disparition qui lui ressemble trop.",
  ],
  [
    "Le Bureau des Ombres",
    "102",
    2020,
    121,
    "Un archiviste du ministère découvre un dossier qui porte déjà son nom.",
  ],
  [
    "Parallèle 48",
    "102",
    2025,
    102,
    "Sur une route frontalière, un convoi de nuit transporte une cargaison que personne ne veut nommer.",
  ],
  [
    "|FR| Nuit Blanche à Lisière",
    "102",
    2017,
    96,
    "Une nuit, une ville, une seule chance de retrouver le témoin avant l'aube.",
  ],
  [
    "La Dernière Écluse",
    "102",
    2021,
    114,
    "Un éclusier assiste à un échange qu'il n'aurait jamais dû voir.",
  ],
  [
    "Signal Faible",
    "102",
    2024,
    108,
    "Une radioamatrice capte chaque nuit un message qui annonce le lendemain.",
  ],
  [
    "Le Grand Marché",
    "103",
    2019,
    94,
    "Un maraîcher têtu affronte l'ouverture d'un hypermarché en face de son étal.",
  ],
  [
    "Mes Voisins les Pirates",
    "103",
    2022,
    89,
    "Une famille sans histoire emménage à côté d'une troupe de théâtre qui ne quitte jamais son rôle.",
  ],
  [
    "Bonjour Cousine",
    "103",
    2015,
    92,
    "Un héritage inattendu oblige deux cousins brouillés à partager une péniche.",
  ],
  [
    "La Fanfare de Saint-Ours",
    "103",
    2023,
    101,
    "Pour sauver la fête du village, une fanfare oubliée tente le concours national.",
  ],
  [
    "Le Banquet des Oublis",
    "103",
    2020,
    97,
    "Un traiteur amnésique doit se souvenir du mariage qu'il organise ce soir.",
  ],
  [
    "Cartes Marines",
    "104",
    2021,
    88,
    "Le travail patient des cartographes qui dessinent encore les fonds marins à la main.",
  ],
  [
    "Les Gardiens du Phare",
    "104",
    2018,
    76,
    "Les derniers gardiens d'un phare de l'Atlantique racontent quarante ans de tempêtes.",
  ],
  [
    "Sous la Canopée",
    "104",
    2024,
    92,
    "Une saison entière au sommet des arbres d'une forêt primaire.",
  ],
  [
    "Le Sel et la Pierre",
    "104",
    2016,
    84,
    "Des marais salants aux carrières, les métiers qui façonnent un littoral.",
  ],
  [
    "Mémoire des Glaciers",
    "104",
    2023,
    95,
    "Des scientifiques lisent dans la glace l'histoire des hivers passés.",
  ],
  [
    "L'Archipel Perdu",
    "105",
    2020,
    118,
    "Une cartographe part à la recherche d'îles effacées de toutes les cartes.",
  ],
  [
    "|FR| La Route des Lanternes",
    "105",
    2022,
    126,
    "Deux frères traversent les montagnes pour rapporter la lumière à leur village.",
  ],
  [
    "Les Cavaliers d'Ambre",
    "105",
    2017,
    133,
    "Une course à travers la steppe pour un trésor que personne n'a jamais vu.",
  ],
  [
    "Au-delà du Col",
    "105",
    2025,
    110,
    "Une guide refuse de laisser un groupe d'alpinistes affronter seul la tempête.",
  ],
  [
    "Expédition Boréale",
    "105",
    2019,
    122,
    "Un navire de recherche se retrouve pris dans les glaces au début de l'hiver polaire.",
  ],
  [
    "Orbite Basse",
    "106",
    2024,
    116,
    "Seule à bord d'une station en perdition, une ingénieure prépare un retour impossible.",
  ],
  [
    "Les Veilleurs d'Acier",
    "106",
    2021,
    128,
    "Des robots gardiens attendent depuis des siècles le retour de leurs bâtisseurs.",
  ],
  [
    "Ville Haute",
    "106",
    2018,
    119,
    "Dans une ville suspendue, un livreur découvre ce qui se trouve sous les nuages.",
  ],
  [
    "Projet Halcyon",
    "106",
    2023,
    107,
    "Une expérience sur le sommeil efface la frontière entre deux chercheurs.",
  ],
  [
    "Après la Pluie Rouge",
    "106",
    2020,
    113,
    "Le jour où la pluie change de couleur, une ville entière cesse de rêver.",
  ],
  [
    "Écho 9",
    "106",
    2025,
    99,
    "Une sonde renvoie la voix d'une astronaute disparue depuis dix ans.",
  ],
];

// [name, category, synopsis, seasons]
const SERIES = [
  [
    "Les Veilleurs",
    "201",
    "Dans un hôtel de montagne, le personnel de nuit garde les secrets des clients.",
    3,
  ],
  [
    "La Maison des Saules",
    "201",
    "Trois générations sous le même toit, une saison après l'autre.",
    2,
  ],
  [
    "|FR| Rive Gauche, Rive Droite",
    "201",
    "Deux familles de bateliers se disputent le même fleuve.",
    2,
  ],
  [
    "Les Années Lumière",
    "201",
    "Une troupe de cinéma ambulant traverse la France des années cinquante.",
    3,
  ],
  [
    "Maraude",
    "202",
    "Une brigade de nuit patrouille les quais d'une ville portuaire.",
    3,
  ],
  [
    "Brigade des Quais",
    "202",
    "Les enquêtes d'une équipe fluviale entre écluses et entrepôts.",
    2,
  ],
  [
    "Le Bureau des Marées",
    "202",
    "Chaque marée basse découvre un nouvel indice sur la côte.",
    2,
  ],
  [
    "Zone Grise",
    "202",
    "Une analyste traque les fuites d'un service qui n'existe pas officiellement.",
    2,
  ],
  [
    "Le Petit Atelier",
    "203",
    "Les inventions d'une souris horlogère et de ses amis.",
    2,
  ],
  [
    "Les Explorateurs de Nuages",
    "203",
    "Trois enfants pilotent un dirigeable de carton au-dessus des toits.",
    2,
  ],
  [
    "Moustache et Compagnie",
    "203",
    "Un chat détective résout les mystères du quartier.",
    3,
  ],
  [
    "Mers du Sud",
    "204",
    "Une traversée des océans australs, escale après escale.",
    2,
  ],
  [
    "Villes Lentes",
    "204",
    "Portraits de villes qui ont choisi de ralentir.",
    2,
  ],
  [
    "Atlas des Forêts",
    "204",
    "Les forêts du monde racontées par ceux qui les habitent.",
    2,
  ],
];

const EPISODE_NAMES = [
  "Le départ",
  "Marée basse",
  "La lettre",
  "Les absents",
  "Contre-jour",
  "Le retour",
  "Lisière",
  "Nuit claire",
];

const MOVIE_BASE = 5001;
const SERIES_BASE = 9001;

function movieId(index) {
  return MOVIE_BASE + index;
}

function seriesId(index) {
  return SERIES_BASE + index;
}

function art(origin, kind, type, id) {
  return `${origin}/art/${kind}/${type}-${id}.svg`;
}

function genre(category, categories) {
  const name = categories.find(([id]) => id === category)?.[1] ?? "";
  return name.replace(/^\|[^|]*\|\s*/, "");
}

export function showcaseCatalog(origin) {
  return {
    get_vod_categories: MOVIE_CATEGORIES.map(([id, name]) => ({
      category_id: id,
      category_name: name,
      parent_id: 0,
    })),
    get_vod_streams: MOVIES.map(([name, category], index) => ({
      num: index + 1,
      stream_id: movieId(index),
      name,
      category_id: category,
      container_extension: "mkv",
      stream_icon: art(origin, "poster", "movie", movieId(index)),
    })),
    get_series_categories: SERIES_CATEGORIES.map(([id, name]) => ({
      category_id: id,
      category_name: name,
      parent_id: 0,
    })),
    get_series: SERIES.map(([name, category], index) => ({
      num: index + 1,
      series_id: seriesId(index),
      name,
      category_id: category,
      cover: art(origin, "poster", "series", seriesId(index)),
    })),
  };
}

export function showcaseMovieInfo(movie, origin) {
  const index = Number(movie.stream_id) - MOVIE_BASE;
  const entry = MOVIES[index];
  if (!entry) return null;
  const [name, category, year, minutes, plot] = entry;
  return {
    info: {
      plot,
      genre: genre(category, MOVIE_CATEGORIES),
      releasedate: `${year}-01-01`,
      duration_secs: minutes * 60,
      movie_image: art(origin, "poster", "movie", movie.stream_id),
      backdrop_path: [art(origin, "backdrop", "movie", movie.stream_id)],
      subtitles: ["fr", "en"].map((language) => ({
        stream_id: movie.stream_id,
        language,
        format: "vtt",
        url: `${origin}/fixture/${language}.vtt`,
      })),
    },
    movie_data: {
      stream_id: movie.stream_id,
      name,
      container_extension: "mkv",
    },
  };
}

/** Seasons and episodes of a showcase series, or null for any other series. */
export function showcaseEpisodes(series) {
  const index = Number(series.series_id) - SERIES_BASE;
  const entry = SERIES[index];
  if (!entry) return null;
  const seasons = entry[3];
  const episodes = {};
  for (let season = 1; season <= seasons; season++) {
    episodes[season] = Array.from(
      { length: 6 + ((index + season) % 3) },
      (_, i) => ({
        id: `${series.series_id}${season}${String(i + 1).padStart(2, "0")}`,
        episode_num: i + 1,
        title: EPISODE_NAMES[(i + season + index) % EPISODE_NAMES.length],
        season,
        container_extension: "mkv",
        info: { duration_secs: 2400 + ((i * 7 + index) % 9) * 120 },
      }),
    );
  }
  return episodes;
}

export function showcaseSeriesInfo(series, origin) {
  const index = Number(series.series_id) - SERIES_BASE;
  const entry = SERIES[index];
  const episodes = showcaseEpisodes(series);
  if (!entry || !episodes) return null;
  const [name, category, plot] = entry;
  return {
    info: {
      name,
      plot,
      genre: genre(category, SERIES_CATEGORIES),
      cover: art(origin, "poster", "series", series.series_id),
      backdrop_path: [art(origin, "backdrop", "series", series.series_id)],
    },
    seasons: Object.keys(episodes).map((season) => ({
      season_number: Number(season),
      name: `Saison ${season}`,
      episode_count: episodes[season].length,
    })),
    episodes,
  };
}

// Warm dusk scenes in the app's palette family: sky top, sky middle, horizon, light,
// then the far, middle and near ridges. `night` adds stars, `water` a still sea.
const PALETTES = [
  {
    sky: ["#2a1b2e", "#7a3e48", "#e0935a"],
    light: "#f6d29a",
    ridges: ["#6b3a3e", "#3d2229", "#1c1214"],
  },
  {
    sky: ["#0b1a26", "#18394a", "#4f7d86"],
    light: "#e8e4d0",
    ridges: ["#23414c", "#142a33", "#0a1418"],
    night: true,
  },
  {
    sky: ["#141d16", "#3b4a32", "#c9b77a"],
    light: "#f1e3a6",
    ridges: ["#4a5638", "#2a3222", "#131810"],
    water: true,
  },
  {
    sky: ["#1d1424", "#4a2c4f", "#b5607a"],
    light: "#f2c1a0",
    ridges: ["#5a3150", "#34203a", "#170f1a"],
  },
  {
    sky: ["#3a1f14", "#9a5a2e", "#e8b46a"],
    light: "#fbe3b0",
    ridges: ["#b06a3a", "#7a4226", "#3a1f14"],
  },
  {
    sky: ["#0f1724", "#2b3d58", "#8aa0b8"],
    light: "#f0f0e8",
    ridges: ["#3c4e66", "#24324a", "#111a28"],
    night: true,
    water: true,
  },
  {
    sky: ["#1a0d0a", "#5e2317", "#d2643a"],
    light: "#ffd08a",
    ridges: ["#7a2f1c", "#431a12", "#1d0c08"],
  },
  {
    sky: ["#1c2530", "#5c7184", "#d9dfe2"],
    light: "#ffffff",
    ridges: ["#8796a3", "#5a6878", "#2a3440"],
    water: true,
  },
];

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function ridge(next, width, height, base, amplitude) {
  const phases = [next() * 6.28, next() * 6.28, next() * 6.28];
  const step = width / 48;
  const points = [];
  for (let x = 0; x <= width + 0.5; x += step) {
    const u = x / width;
    const y =
      base +
      amplitude *
        (0.55 * Math.sin(u * 3.1 + phases[0]) +
          0.3 * Math.sin(u * 7.3 + phases[1]) +
          0.15 * Math.sin(u * 17.9 + phases[2]));
    points.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return `M0,${height} L${points.join(" L")} L${width},${height} Z`;
}

function escapeXml(text) {
  return text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

function titleLines(name) {
  const words = name
    .replace(/^\|[^|]*\|\s*/, "")
    .toUpperCase()
    .split(/\s+/);
  const lines = [""];
  for (const word of words) {
    const line = lines.at(-1);
    if (line && (line + " " + word).length > 14 && lines.length < 3)
      lines.push(word);
    else lines[lines.length - 1] = line ? `${line} ${word}` : word;
  }
  return lines;
}

function scene(kind, type, id) {
  const entry =
    type === "movie" ? MOVIES[id - MOVIE_BASE] : SERIES[id - SERIES_BASE];
  if (!entry) return null;
  const next = random(id * 2654435761);
  const palette = PALETTES[(id * 5) % PALETTES.length];
  const poster = kind === "poster";
  const [width, height] = poster ? [400, 600] : [1920, 1080];
  const horizon = height * (poster ? 0.62 : 0.66);
  const lightX = width * (poster ? 0.25 + next() * 0.5 : 0.58 + next() * 0.28);
  const lightY = horizon - height * (0.18 + next() * 0.2);
  const lightR = (poster ? 34 : 70) + next() * (poster ? 22 : 40);
  const stars = palette.night
    ? Array.from({ length: poster ? 40 : 120 }, () => {
        const x = (next() * width).toFixed(1);
        const y = (next() * horizon * 0.8).toFixed(1);
        const r = (0.6 + next() * (poster ? 1.2 : 1.8)).toFixed(1);
        return `<circle cx="${x}" cy="${y}" r="${r}" fill="#f4ede4" opacity="${(0.3 + next() * 0.6).toFixed(2)}"/>`;
      }).join("")
    : "";
  const [far, middle, near] = palette.ridges;
  const ridges = [
    ridge(next, width, height, horizon - height * 0.06, height * 0.07),
    ridge(next, width, height, horizon + height * 0.04, height * 0.06),
    ridge(
      next,
      width,
      height,
      horizon + height * (palette.water ? 0.2 : 0.14),
      height * 0.05,
    ),
  ];
  const water = palette.water
    ? `<rect x="0" y="${(horizon + height * 0.05).toFixed(1)}" width="${width}" height="${height}" fill="${palette.sky[1]}" opacity="0.55"/>` +
      Array.from({ length: 6 }, (_, i) => {
        const y = horizon + height * (0.07 + i * 0.022);
        const w = lightR * (2.4 - i * 0.25);
        return `<rect x="${(lightX - w / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${poster ? 2 : 4}" rx="2" fill="${palette.light}" opacity="${(0.35 - i * 0.04).toFixed(2)}"/>`;
      }).join("")
    : "";
  const lines = poster ? titleLines(entry[0]) : [];
  const size = 30;
  const text = lines
    .map(
      (line, i) =>
        `<text x="200" y="${(height - 46 - (lines.length - 1 - i) * (size + 8)).toFixed(0)}" text-anchor="middle" font-family="Helvetica Neue, Arial, sans-serif" font-size="${size}" font-weight="700" letter-spacing="3" fill="#f4ede4">${escapeXml(line)}</text>`,
    )
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${palette.sky[0]}"/><stop offset="0.55" stop-color="${palette.sky[1]}"/><stop offset="1" stop-color="${palette.sky[2]}"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="${palette.light}" stop-opacity="0.55"/><stop offset="1" stop-color="${palette.light}" stop-opacity="0"/></radialGradient>
<linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0e0c0b" stop-opacity="0"/><stop offset="1" stop-color="#0e0c0b" stop-opacity="0.85"/></linearGradient>
</defs>
<rect width="${width}" height="${horizon + height * 0.1}" fill="url(#sky)"/>
${stars}
<circle cx="${lightX.toFixed(1)}" cy="${lightY.toFixed(1)}" r="${(lightR * 3.2).toFixed(1)}" fill="url(#glow)"/>
<circle cx="${lightX.toFixed(1)}" cy="${lightY.toFixed(1)}" r="${lightR.toFixed(1)}" fill="${palette.light}"/>
<path d="${ridges[0]}" fill="${far}"/>
${water}
<path d="${ridges[1]}" fill="${middle}"/>
<path d="${ridges[2]}" fill="${near}"/>
${poster ? `<rect y="${height * 0.6}" width="${width}" height="${height * 0.4}" fill="url(#shade)"/>` : ""}
${text}
</svg>
`;
}

/** SVG artwork for `/art/{poster|backdrop}/{movie|series}-{id}.svg`, or null. */
export function showcaseArt(path) {
  const match = /^\/art\/(poster|backdrop)\/(movie|series)-(\d+)\.svg$/.exec(
    path,
  );
  return match ? scene(match[1], match[2], Number(match[3])) : null;
}
