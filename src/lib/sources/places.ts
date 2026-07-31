/**
 * Local-business discovery via OpenStreetMap (Nominatim for geocoding, Overpass
 * for the query). This is the free stand-in for Google Places: no key, no quota
 * beyond politeness limits, and unusually good coverage of exactly the SMBs that
 * never show up in a B2B contact database.
 */

import { fetchJson, HttpError, politeFetch } from "@/lib/http";

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

/**
 * Maps plain-English categories to OSM tag filters. OSM tagging is inconsistent
 * across regions, so most entries list several tags and we union the results.
 */
const CATEGORY_TAGS: Record<string, string[]> = {
  dentist: ['["amenity"="dentist"]', '["healthcare"="dentist"]'],
  orthodontist: ['["healthcare:speciality"="orthodontics"]', '["amenity"="dentist"]'],
  doctor: ['["amenity"="doctors"]', '["amenity"="clinic"]', '["healthcare"="doctor"]'],
  clinic: ['["amenity"="clinic"]', '["healthcare"="clinic"]'],
  hospital: ['["amenity"="hospital"]'],
  veterinarian: ['["amenity"="veterinary"]'],
  physiotherapist: ['["healthcare"="physiotherapist"]'],
  chiropractor: ['["healthcare"="chiropractor"]'],
  optician: ['["shop"="optician"]', '["healthcare"="optometrist"]'],
  pharmacy: ['["amenity"="pharmacy"]'],
  psychologist: ['["healthcare"="psychotherapist"]', '["healthcare"="psychiatrist"]'],

  restaurant: ['["amenity"="restaurant"]'],
  cafe: ['["amenity"="cafe"]'],
  bar: ['["amenity"="bar"]', '["amenity"="pub"]'],
  bakery: ['["shop"="bakery"]'],
  brewery: ['["craft"="brewery"]', '["microbrewery"="yes"]'],
  winery: ['["craft"="winery"]'],
  caterer: ['["craft"="caterer"]', '["shop"="caterer"]'],
  hotel: ['["tourism"="hotel"]', '["tourism"="motel"]', '["tourism"="guest_house"]'],

  gym: ['["leisure"="fitness_centre"]', '["leisure"="sports_centre"]'],
  yoga: ['["leisure"="fitness_centre"]["sport"="yoga"]'],
  spa: ['["leisure"="spa"]', '["shop"="massage"]'],
  salon: ['["shop"="hairdresser"]', '["shop"="beauty"]'],
  barber: ['["shop"="hairdresser"]'],
  nails: ['["shop"="beauty"]["beauty"="nails"]'],
  tattoo: ['["shop"="tattoo"]'],

  lawyer: ['["office"="lawyer"]'],
  accountant: ['["office"="accountant"]', '["office"="tax_advisor"]'],
  insurance: ['["office"="insurance"]'],
  "real estate": ['["office"="estate_agent"]'],
  financial: ['["office"="financial"]', '["office"="financial_advisor"]'],
  bank: ['["amenity"="bank"]'],
  consultant: ['["office"="consulting"]'],
  marketing: ['["office"="advertising_agency"]', '["office"="marketing"]'],
  architect: ['["office"="architect"]'],
  engineer: ['["office"="engineer"]'],
  it: ['["office"="it"]', '["office"="telecommunication"]'],
  recruiter: ['["office"="employment_agency"]'],
  security: ['["office"="security"]'],
  nonprofit: ['["office"="ngo"]', '["office"="association"]', '["office"="charity"]'],
  coworking: ['["amenity"="coworking_space"]', '["office"="coworking"]'],
  "travel agency": ['["shop"="travel_agency"]'],

  plumber: ['["craft"="plumber"]'],
  electrician: ['["craft"="electrician"]'],
  hvac: ['["craft"="hvac"]'],
  roofer: ['["craft"="roofer"]'],
  builder: ['["craft"="builder"]', '["office"="construction_company"]'],
  carpenter: ['["craft"="carpenter"]'],
  painter: ['["craft"="painter"]'],
  landscaper: ['["craft"="gardener"]', '["shop"="garden_centre"]'],
  cleaner: ['["craft"="cleaning"]', '["shop"="dry_cleaning"]', '["shop"="laundry"]'],
  locksmith: ['["craft"="locksmith"]', '["shop"="locksmith"]'],
  printer: ['["shop"="copyshop"]', '["craft"="printer"]'],

  "car repair": ['["shop"="car_repair"]'],
  "car dealer": ['["shop"="car"]'],
  "car wash": ['["amenity"="car_wash"]'],
  "gas station": ['["amenity"="fuel"]'],

  school: ['["amenity"="school"]', '["amenity"="college"]'],
  daycare: ['["amenity"="kindergarten"]', '["amenity"="childcare"]'],
  "driving school": ['["amenity"="driving_school"]'],

  supermarket: ['["shop"="supermarket"]', '["shop"="grocery"]'],
  florist: ['["shop"="florist"]'],
  furniture: ['["shop"="furniture"]'],
  hardware: ['["shop"="hardware"]', '["shop"="doityourself"]'],
  clothing: ['["shop"="clothes"]'],
  jewelry: ['["shop"="jewelry"]'],
  "pet store": ['["shop"="pet"]', '["shop"="pet_grooming"]'],
  bookstore: ['["shop"="books"]'],
  "funeral home": ['["shop"="funeral_directors"]'],
  storage: ['["shop"="storage_rental"]'],
};

export type PlaceHit = {
  name: string;
  website?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  country?: string;
  category?: string;
  lat?: number;
  lon?: number;
  osmId: string;
};

type NominatimResult = {
  lat: string;
  lon: string;
  display_name: string;
  boundingbox?: [string, string, string, string];
};

export type GeoArea = {
  label: string;
  lat: number;
  lon: number;
};

export async function geocode(area: string): Promise<GeoArea> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
    area,
  )}&format=json&limit=1&addressdetails=0`;

  const results = await fetchJson<NominatimResult[]>(url);
  const hit = results[0];
  if (!hit) throw new HttpError(`Could not find a place called "${area}"`);

  return { label: hit.display_name, lat: Number(hit.lat), lon: Number(hit.lon) };
}

/** Resolves a free-text category to OSM filters, falling back to a name search. */
export function resolveFilters(category: string): { filters: string[]; matched: boolean } {
  const key = category.trim().toLowerCase();

  if (CATEGORY_TAGS[key]) return { filters: CATEGORY_TAGS[key]!, matched: true };

  // Substring match, longest key first so "car repair" beats "car dealer".
  const candidates = Object.keys(CATEGORY_TAGS)
    .filter((k) => key.includes(k) || k.includes(key))
    .sort((a, b) => b.length - a.length);
  if (candidates[0]) return { filters: CATEGORY_TAGS[candidates[0]]!, matched: true };

  // No mapping: search names across the generic business namespaces.
  const escaped = key.replace(/["\\]/g, "");
  return {
    filters: [
      `["name"~"${escaped}",i]["shop"]`,
      `["name"~"${escaped}",i]["office"]`,
      `["name"~"${escaped}",i]["craft"]`,
      `["name"~"${escaped}",i]["amenity"]`,
    ],
    matched: false,
  };
}

type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

async function runOverpass(query: string): Promise<OverpassElement[]> {
  let lastError: unknown;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const raw = await politeFetch(endpoint, {
        method: "POST",
        body: `data=${encodeURIComponent(query)}`,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        timeoutMs: 60_000,
      });
      const parsed = JSON.parse(raw) as { elements?: OverpassElement[] };
      return parsed.elements ?? [];
    } catch (err) {
      lastError = err;
      // Endpoints rate-limit independently; try the next mirror.
    }
  }

  throw new HttpError(
    `All Overpass mirrors failed. Last error: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

function addressOf(tags: Record<string, string>): string | undefined {
  const parts = [
    [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" "),
    tags["addr:city"],
    tags["addr:state"],
    tags["addr:postcode"],
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : undefined;
}

function categoryOf(tags: Record<string, string>): string | undefined {
  for (const key of ["amenity", "shop", "office", "craft", "healthcare", "tourism", "leisure"]) {
    if (tags[key]) return `${key}=${tags[key]}`;
  }
  return undefined;
}

export async function searchPlaces(args: {
  category: string;
  area: string;
  radiusKm?: number;
  limit?: number;
}): Promise<{ area: GeoArea; hits: PlaceHit[]; matchedCategory: boolean }> {
  const radiusM = Math.round(Math.min(Math.max(args.radiusKm ?? 15, 1), 50) * 1000);
  const limit = Math.min(Math.max(args.limit ?? 60, 1), 200);

  const area = await geocode(args.area);
  const { filters, matched } = resolveFilters(args.category);

  const clauses = filters
    .map((f) => `  nwr${f}(around:${radiusM},${area.lat},${area.lon});`)
    .join("\n");
  const query = `[out:json][timeout:55];\n(\n${clauses}\n);\nout center ${limit * 3};`;

  const elements = await runOverpass(query);

  const seen = new Set<string>();
  const hits: PlaceHit[] = [];

  for (const el of elements) {
    const tags = el.tags ?? {};
    const name = tags.name ?? tags["name:en"] ?? tags.operator;
    if (!name) continue; // Unnamed nodes are useless as leads.

    const key = name.toLowerCase().trim();
    if (seen.has(key)) continue;
    seen.add(key);

    hits.push({
      name,
      website: tags.website ?? tags["contact:website"] ?? tags.url,
      phone: tags.phone ?? tags["contact:phone"] ?? tags["phone:mobile"],
      email: tags.email ?? tags["contact:email"],
      address: addressOf(tags),
      city: tags["addr:city"],
      country: tags["addr:country"],
      category: categoryOf(tags),
      lat: el.lat ?? el.center?.lat,
      lon: el.lon ?? el.center?.lon,
      osmId: `${el.type}/${el.id}`,
    });

    if (hits.length >= limit) break;
  }

  // Businesses with a website or phone are actionable; surface them first.
  hits.sort((a, b) => {
    const score = (h: PlaceHit) => (h.website ? 2 : 0) + (h.phone ? 1 : 0) + (h.email ? 2 : 0);
    return score(b) - score(a);
  });

  return { area, hits, matchedCategory: matched };
}
