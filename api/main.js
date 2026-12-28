/* --------------------------------------------------------------------------------------------------
constants
---------------------------------------------------------------------------------------------------*/
const APP_ORIGIN = "https://tehes.github.io";
const DEV_ORIGIN = "http://127.0.0.1:5500";
const DEEZER_TRACK_API_URL = "https://api.deezer.com/track/";
const DEEZER_SEARCH_API_URL = "https://api.deezer.com/search?limit=100&q=";
const ISRC = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
const CACHE_TTL = 6 * 60 * 60 * 1000;
const recordings = new Map();
const ALLOWED_ORIGINS = new Set([
	APP_ORIGIN,
	DEV_ORIGIN,
]);

const BASE_CORS_HEADERS = {
	"Access-Control-Allow-Methods": "GET, OPTIONS",
	"Access-Control-Allow-Headers": "Content-Type",
	"Vary": "Origin",
};

/* --------------------------------------------------------------------------------------------------
functions
---------------------------------------------------------------------------------------------------*/
function withCors(origin, headers = {}) {
	const corsHeaders = { ...BASE_CORS_HEADERS };
	if (origin && ALLOWED_ORIGINS.has(origin)) {
		corsHeaders["Access-Control-Allow-Origin"] = origin;
	}
	return { ...corsHeaders, ...headers };
}

function jsonResponse(body, origin, status = 200) {
	return new Response(JSON.stringify(body), {
		status,
		headers: withCors(origin, {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
		}),
	});
}

function textResponse(body, status, origin) {
	return new Response(body, {
		status,
		headers: withCors(origin, {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "no-store",
		}),
	});
}

function emptyResponse(origin, status = 204) {
	return new Response(null, {
		status,
		headers: withCors(origin, {
			"Cache-Control": "no-store",
		}),
	});
}

function getRequestContext(request) {
	const url = new URL(request.url);
	const origin = request.headers.get("origin");
	return { url, origin };
}

function isOriginAllowed(origin) {
	return ALLOWED_ORIGINS.has(origin);
}

/* --------------------------------------------------------------------------------------------------
Deezer recording lookup
---------------------------------------------------------------------------------------------------*/
async function fetchDeezer(url) {
	const response = await fetch(url);
	if (!response.ok) {
		throw new Error(`Deezer request failed: ${response.status}`);
	}
	const data = await response.json();
	if (data.error?.code === 800) {
		return null;
	}
	if (data.error) {
		throw new Error(`Deezer API error: ${data.error.code}`);
	}
	return data;
}

function playable(track, code) {
	if (
		track?.isrc !== code || track.readable !== true ||
		!Number.isSafeInteger(track.id) || track.id < 1 ||
		(track.available_countries && !track.available_countries.includes("DE")) ||
		!track.preview?.startsWith("https://")
	) {
		return null;
	}
	const cover = track.album?.cover_big || track.album?.cover_medium || track.album?.cover;
	if (!cover?.startsWith("https://")) {
		return null;
	}
	return { id: String(track.id), isrc: code, cover };
}

async function resolveRecording(code, artist, title) {
	const direct = await fetchDeezer(`${DEEZER_TRACK_API_URL}isrc:${code}`);
	const result = playable(direct, code);
	if (result) {
		return result;
	}

	const listing = direct?.isrc === code ? direct : null;
	const checked = new Set(listing ? [listing.id] : []);
	async function verify(candidate) {
		if (
			!Number.isSafeInteger(candidate?.id) || candidate.id < 1 ||
			checked.has(candidate.id) || candidate.readable === false ||
			(candidate.isrc && candidate.isrc !== code)
		) {
			return null;
		}
		checked.add(candidate.id);
		const track = await fetchDeezer(DEEZER_TRACK_API_URL + candidate.id);
		return playable(track, code);
	}

	const alternative = await verify(listing?.alternative);
	if (alternative) {
		return alternative;
	}

	// Chart text can locate candidates when Deezer returns an empty or incomplete listing.
	if (listing?.artist?.name && listing.title) {
		artist = listing.artist.name;
		title = listing.title.replace(/\s+[(\[].*$/, "");
	}
	if (artist && title) {
		const query = encodeURIComponent(`${artist} ${title}`);
		const search = await fetchDeezer(DEEZER_SEARCH_API_URL + query);
		for (const candidate of search?.data ?? []) {
			if (candidate.isrc !== code) {
				continue;
			}
			const track = await verify(candidate);
			if (track) {
				return track;
			}
			if (checked.size >= 5) {
				break;
			}
		}
	}
	return null;
}

async function handleRecording(code, origin, params) {
	const codes = [code, ...params.getAll("alternative")];
	const artist = params.get("artist")?.trim();
	const title = params.get("title")?.trim();
	if (
		artist?.length > 300 || title?.length > 300 ||
		codes.length > 5 || codes.some((value) => !ISRC.test(value)) ||
		new Set(codes).size !== codes.length
	) {
		return textResponse("Invalid recording", 400, origin);
	}

	const key = codes.join(",");
	const cached = recordings.get(key);
	if (cached?.expires > Date.now()) {
		return jsonResponse(cached.track, origin);
	}
	try {
		for (const isrc of codes) {
			const track = await resolveRecording(isrc, artist, title);
			if (track) {
				if (recordings.size >= 512) {
					recordings.delete(recordings.keys().next().value);
				}
				recordings.set(key, { track, expires: Date.now() + CACHE_TTL });
				return jsonResponse(track, origin);
			}
		}
		return jsonResponse({ unavailable: true }, origin);
	} catch (error) {
		console.warn("Deezer lookup failed", error);
		return jsonResponse({ error: "deezer_request_failed" }, origin, 502);
	}
}

/* --------------------------------------------------------------------------------------------------
route handlers
---------------------------------------------------------------------------------------------------*/
function handleOptions(origin) {
	return emptyResponse(origin);
}

function handleHealth(_request, origin) {
	return jsonResponse({ ok: true }, origin);
}

/* --------------------------------------------------------------------------------------------------
routing
---------------------------------------------------------------------------------------------------*/
function routeRequest(request) {
	const { url, origin } = getRequestContext(request);

	if (!isOriginAllowed(origin)) {
		return textResponse("Forbidden", 403, origin);
	}

	if (request.method === "OPTIONS") {
		return handleOptions(origin);
	}

	if (url.pathname === "/health") {
		if (request.method !== "GET") {
			return textResponse("Method not allowed", 405, origin);
		}
		return handleHealth(request, origin);
	}

	if (url.pathname.startsWith("/recording/")) {
		if (request.method !== "GET") {
			return textResponse("Method not allowed", 405, origin);
		}
		return handleRecording(url.pathname.slice("/recording/".length), origin, url.searchParams);
	}

	return textResponse("Not found", 404, origin);
}

/* --------------------------------------------------------------------------------------------------
Cloudflare Worker
---------------------------------------------------------------------------------------------------*/
export default {
	async fetch(request) {
		try {
			return await routeRequest(request);
		} catch (error) {
			console.error("Unexpected error", error);
			return textResponse(
				"Internal error",
				500,
				request.headers.get("origin"),
			);
		}
	},
};
