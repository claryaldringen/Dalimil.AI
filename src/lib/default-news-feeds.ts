export type NewsLevel = "svet" | "republika" | "kraj";

export interface NewsFeed {
  url: string;
  name: string;
  level: NewsLevel;
}

const WORLD_FEEDS: NewsFeed[] = [
  {
    url: "https://www.novinky.cz/rss/zahranicni",
    name: "Novinky.cz - Zahraničí",
    level: "svet",
  },
];

const REPUBLIC_FEEDS: NewsFeed[] = [
  {
    url: "https://ct24.ceskatelevize.cz/rss/hlavni-zpravy",
    name: "ČT24 - Hlavní zprávy",
    level: "republika",
  },
  {
    url: "https://www.novinky.cz/rss/domaci",
    name: "Novinky.cz - Domácí",
    level: "republika",
  },
  {
    url: "https://www.idnes.cz/zpravy/domaci.rss",
    name: "iDNES - Domácí",
    level: "republika",
  },
];

// iDNES regional feeds mapped by Czech region names
const REGION_FEEDS: Record<string, NewsFeed[]> = {
  "Hlavní město Praha": [
    {
      url: "https://www.idnes.cz/praha/zpravy.rss",
      name: "iDNES - Praha",
      level: "kraj",
    },
  ],
  Středočeský: [
    {
      url: "https://www.idnes.cz/praha/zpravy.rss",
      name: "iDNES - Střední Čechy",
      level: "kraj",
    },
  ],
  Jihočeský: [
    {
      url: "https://www.idnes.cz/budejovice/zpravy.rss",
      name: "iDNES - Jižní Čechy",
      level: "kraj",
    },
  ],
  Plzeňský: [
    {
      url: "https://www.idnes.cz/plzen/zpravy.rss",
      name: "iDNES - Plzeňsko",
      level: "kraj",
    },
  ],
  Karlovarský: [
    {
      url: "https://www.idnes.cz/vary/zpravy.rss",
      name: "iDNES - Karlovarsko",
      level: "kraj",
    },
  ],
  Ústecký: [
    {
      url: "https://www.idnes.cz/usti/zpravy.rss",
      name: "iDNES - Ústecko",
      level: "kraj",
    },
  ],
  Liberecký: [
    {
      url: "https://www.idnes.cz/liberec/zpravy.rss",
      name: "iDNES - Liberecko",
      level: "kraj",
    },
  ],
  Královéhradecký: [
    {
      url: "https://www.idnes.cz/hradec-kralove/zpravy.rss",
      name: "iDNES - Královéhradecko",
      level: "kraj",
    },
  ],
  Pardubický: [
    {
      url: "https://www.idnes.cz/pardubice/zpravy.rss",
      name: "iDNES - Pardubicko",
      level: "kraj",
    },
  ],
  Vysočina: [
    {
      url: "https://www.idnes.cz/jihlava/zpravy.rss",
      name: "iDNES - Vysočina",
      level: "kraj",
    },
  ],
  Jihomoravský: [
    {
      url: "https://www.idnes.cz/brno/zpravy.rss",
      name: "iDNES - Brněnsko",
      level: "kraj",
    },
  ],
  Olomoucký: [
    {
      url: "https://www.idnes.cz/olomouc/zpravy.rss",
      name: "iDNES - Olomoucko",
      level: "kraj",
    },
  ],
  Zlínský: [
    {
      url: "https://www.idnes.cz/zlin/zpravy.rss",
      name: "iDNES - Zlínsko",
      level: "kraj",
    },
  ],
  Moravskoslezský: [
    {
      url: "https://www.idnes.cz/ostrava/zpravy.rss",
      name: "iDNES - Ostravsko",
      level: "kraj",
    },
  ],
};

export function getDefaultFeeds(region: string | null): NewsFeed[] {
  const feeds: NewsFeed[] = [...WORLD_FEEDS, ...REPUBLIC_FEEDS];

  if (region) {
    const regionFeeds = REGION_FEEDS[region];
    if (regionFeeds) {
      feeds.push(...regionFeeds);
    }
  }

  return feeds;
}
