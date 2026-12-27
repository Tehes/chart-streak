/* --------------------------------------------------------------------------------------------------
constants
---------------------------------------------------------------------------------------------------*/
const APP_ORIGIN = "https://tehes.github.io";
const DEV_ORIGIN = "http://127.0.0.1:5500";
const DEEZER_TRACK_API_URL = "https://api.deezer.com/track/";
const DEEZER_SEARCH_API_URL = "https://api.deezer.com/search?q=";
const SPECIAL_VERSION = /\b(\w*mix|live|instrumental|karaoke|tribute|cover|acoustic|unplugged)\b/i;
const MAX_DURATION_DIFFERENCE = 5;
const ALLOWED_ORIGINS = new Set([
	APP_ORIGIN,
	DEV_ORIGIN,
]);

const BASE_CORS_HEADERS = {
	"Access-Control-Allow-Methods": "GET, POST, OPTIONS",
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

function normalizeName(value) {
	return value.normalize("NFKD").toLowerCase().replaceAll("&", " and ")
		.replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^the /, "");
}

function matchesArtist(artist, other) {
	return artist.replaceAll(" ", "") === other.replaceAll(" ", "") ||
		` ${artist} `.includes(` ${other} `) || ` ${other} `.includes(` ${artist} `);
}

async function findReplacement(track, artist, title) {
	if (
		!artist || !title || artist.length > 200 || title.length > 200 ||
		title.includes(" / ") || SPECIAL_VERSION.test(track.title) ||
		!track.artist?.name || !track.title ||
		!Number.isFinite(track.duration) || track.duration <= 0 ||
		!/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(track.isrc)
	) {
		return null;
	}

	const chartArtist = normalizeName(artist);
	const chartTitle = normalizeName(title);
	const trackArtist = normalizeName(track.artist.name);
	if (!chartTitle || !chartArtist || !trackArtist || !matchesArtist(chartArtist, trackArtist)) {
		return null;
	}

	const artistKey = trackArtist.replaceAll(" ", "");
	const matches = (candidate) =>
		candidate?.readable === true && Number.isSafeInteger(candidate.id) &&
		candidate.id > 0 && candidate.id !== track.id && candidate.isrc === track.isrc &&
		Number.isFinite(candidate.duration) && candidate.duration > 0 &&
		Math.abs(candidate.duration - track.duration) <= MAX_DURATION_DIFFERENCE &&
		candidate.artist?.name &&
		normalizeName(candidate.artist.name).replaceAll(" ", "") === artistKey &&
		candidate.title && !SPECIAL_VERSION.test(candidate.title) &&
		`${normalizeName(candidate.title)} `.startsWith(`${chartTitle} `);

	const chartQuery = `${artist} ${title}`;
	const search = async (query) => {
		const result = await fetchDeezer(DEEZER_SEARCH_API_URL + encodeURIComponent(query));
		return result?.data ?? [];
	};

	// A solo recording can share its title and duration with a duet.
	let chartResults;
	if (/feat\./i.test(artist)) {
		chartResults = await search(chartQuery);
		if (chartResults.find((entry) => entry.readable === true)?.isrc !== track.isrc) {
			return null;
		}
	}

	if (matches(track.alternative)) {
		return track.alternative.id;
	}
	const direct = await fetchDeezer(`${DEEZER_TRACK_API_URL}isrc:${track.isrc}`);
	if (matches(direct)) {
		return direct.id;
	}

	// The ISRC endpoint can return a withdrawn release even when another edition is playable.
	const trackTitle = (track.title_short || track.title).split(/\s+\(feat\./i)[0];
	const trackQuery = `${track.artist.name} ${trackTitle}`;
	if (trackQuery !== chartQuery) {
		const result = (await search(trackQuery)).find(matches);
		if (result) {
			return result.id;
		}
	}
	chartResults ??= await search(chartQuery);
	return chartResults.find(matches)?.id ?? null;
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

async function handleDeezerTrack(trackId, origin, params) {
	let track;
	try {
		track = await fetchDeezer(`${DEEZER_TRACK_API_URL}${trackId}`);
	} catch (error) {
		console.warn(`Failed to check Deezer track ${trackId}:`, error);
		return jsonResponse({ error: "deezer_request_failed" }, origin, 502);
	}

	const result = { id: trackId, readable: track?.readable === true };
	if (track?.readable === false) {
		try {
			const replacementId = await findReplacement(
				track,
				params.get("artist"),
				params.get("title"),
			);
			if (replacementId) {
				result.replacementId = String(replacementId);
			}
		} catch (error) {
			console.warn(`Failed to find a replacement for Deezer track ${trackId}:`, error);
		}
	}
	return jsonResponse(result, origin);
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

	const deezerTrackMatch = url.pathname.match(/^\/deezer-track\/(\d+)$/);
	if (deezerTrackMatch) {
		if (request.method !== "GET") {
			return textResponse("Method not allowed", 405, origin);
		}
		return handleDeezerTrack(deezerTrackMatch[1], origin, url.searchParams);
	}

	if (url.pathname.startsWith("/deezer-track/")) {
		if (request.method !== "GET") {
			return textResponse("Method not allowed", 405, origin);
		}
		return textResponse("Invalid track id", 400, origin);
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
