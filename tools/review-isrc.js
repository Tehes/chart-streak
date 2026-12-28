const musicBrainz = "https://musicbrainz.org/ws/2/";
const deezer = "https://api.deezer.com/";
const userAgent = "ChartStreakDataReview/1.0 (https://github.com/Tehes/chart-streak)";
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let nextRequest = 0;

export function barcodeVariants(ean) {
	return /^0\d{12}$/.test(ean) ? [ean, ean.slice(1)] : [ean];
}

// Executed in the chart page. Keep the printed label and catalogue number together
// because labels can contain digits and catalogue numbers can contain spaces.
export function readChartReleases() {
	const year = Array.from(document.querySelectorAll(".detail-info-label"))
		.find((cell) => cell.textContent.trim() === "Jahr:")?.nextElementSibling?.textContent;
	const editions = Array.from(document.querySelectorAll(".track-table tr"), (row) => {
		const heading = row.querySelector("h4");
		const text = heading?.querySelector("span")?.textContent.trim() ?? "";
		return {
			format: heading?.firstChild?.textContent.trim(),
			labelAndCatalogNumber: text.split(/\s*\/\s*EAN\b/)[0].trim(),
			ean: text.match(/\bEAN\s+(\d{8,14})\b/)?.[1] ?? null,
			date: row.querySelector(".tracks-date")?.textContent.trim(),
			tracks: Array.from(row.querySelectorAll("li"), (item, index) => {
				const link = item.querySelector("a");
				return {
					position: index + 1,
					title: link?.textContent.trim(),
					artist: item.querySelector("b")?.textContent.trim(),
					chartEntry: link?.pathname === location.pathname,
				};
			}),
		};
	});
	return {
		artist: document.querySelector("h1")?.textContent.trim(),
		title: document.querySelector("h2")?.textContent.trim(),
		year: Number(year) || null,
		editions,
	};
}

async function request(url) {
	const isMB = url.startsWith(musicBrainz);
	const attempts = isMB ? 8 : 4;
	for (let attempt = 0; attempt < attempts; attempt++) {
		await wait(Math.max(0, nextRequest - Date.now()));
		nextRequest = Date.now() + (isMB ? 1100 : 550);
		const response = await fetch(url, { headers: { "User-Agent": userAgent } });
		if (response.ok) {
			const data = await response.json();
			if (!isMB && data.error?.code === 800) {
				return null;
			}
			if (!data.error) {
				return data;
			}
			throw new Error(data.error.message ?? data.error);
		}
		await response.body?.cancel();
		if (![429, 503].includes(response.status) || attempt === attempts - 1) {
			throw new Error(`HTTP ${response.status} for ${url}`);
		}
		await wait(
			1000 *
				Math.max(
					Number(response.headers.get("Retry-After")) || 0,
					Math.min(16, 2 ** attempt),
				),
		);
	}
}

async function search(entity, query) {
	const params = new URLSearchParams({ query, fmt: "json", limit: "100" });
	const result = await request(`${musicBrainz}${entity}/?${params}`);
	if (result.count > 100) {
		console.warn(`Review additional MusicBrainz results for ${query}`);
	}
	return result[entity + "s"];
}

async function lookupEditions(editions, releases) {
	const barcodes = new Set(
		editions.flatMap((entry) => entry.ean ? barcodeVariants(entry.ean) : []),
	);
	if (!barcodes.size) {
		return;
	}
	const matches = await search("release", `barcode:(${[...barcodes].join(" OR ")})`);
	for (const match of matches) {
		if (!barcodes.has(match.barcode)) {
			continue;
		}
		const url = `${musicBrainz}release/${match.id}?inc=recordings+isrcs+labels&fmt=json`;
		const release = await request(url);
		if (!barcodes.has(release.barcode) || release.barcode !== match.barcode) {
			throw new Error(`Barcode changed for ${match.id}`);
		}
		releases.push({
			url,
			title: release.title,
			artist: match["artist-credit"]?.map((credit) => credit.name).join(" / "),
			barcode: release.barcode,
			date: release.date,
			country: release.country,
			labels: release["label-info"].map((item) => ({
				name: item.label?.name,
				catalogNumber: item["catalog-number"],
			})),
			tracks: release.media.flatMap((medium) =>
				medium.tracks.map((track) => ({
					disc: medium.position,
					position: track.number,
					title: track.title,
					recording: track.recording.title,
					id: track.recording.id,
					version: track.recording.disambiguation,
					length: track.length,
					isrcs: track.recording.isrcs ?? [],
				}))
			),
		});
	}
}

function trackInfo(track) {
	return {
		id: track.id,
		artist: track.artist.name,
		contributors: track.contributors?.map((credit) => credit.name),
		title: track.title,
		version: track.title_version,
		duration: track.duration,
		isrc: track.isrc,
		readable: track.readable,
		availableInGermany: track.available_countries?.includes("DE"),
	};
}

export async function review(song, chart, previous = []) {
	const errors = [];
	const candidates = new Set(
		[song, ...previous.map((entry) => entry.song)]
			.flatMap((entry) => [entry.isrc, ...(entry.alternativeIsrcs ?? [])]).filter(Boolean),
	);
	const releases = [];
	let recordings = [];
	const results = [];
	try {
		await lookupEditions(chart.editions, releases);
	} catch (error) {
		errors.push(String(error));
	}
	const normalized = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
	const title = normalized(song.title);
	const artist = normalized(song.artist);
	const codes = releases.flatMap((release) => {
		const name = normalized(release.artist ?? "");
		const sameArtist = name && (name.includes(artist) || artist.includes(name));
		const positions = chart.editions.filter((edition) =>
			edition.ean && barcodeVariants(edition.ean).includes(release.barcode)
		).flatMap((edition) =>
			edition.tracks.filter((track) => track.chartEntry).map((track) => track.position)
		);
		return release.tracks.filter((track) =>
			(track.disc === 1 && positions.includes(Number(track.position))) ||
			(sameArtist && normalized(track.title).startsWith(title))
		).flatMap((track) => track.isrcs);
	});
	const quote = (value) => value.replace(/["\\]/g, "\\$&");
	try {
		const query = `artist:"${quote(song.artist)}" AND recording:"${quote(song.title)}"`;
		const matches = await search("recording", query);
		recordings = matches.filter((item) => item.isrcs?.length).map((item) => ({
			id: item.id,
			artist: item["artist-credit"]?.map((credit) => credit.name).join(" / "),
			title: item.title,
			length: item.length,
			version: item.disambiguation,
			isrcs: item.isrcs,
		}));
		codes.push(...recordings.flatMap((item) => item.isrcs));
	} catch (error) {
		errors.push(String(error));
	}
	try {
		const query = encodeURIComponent(song.artist + " " + song.title);
		const response = await request(`${deezer}search?q=${query}&limit=10`);
		for (const item of response?.data ?? []) {
			const track = item.available_countries
				? item
				: await request(`${deezer}track/${item.id}`);
			if (track) {
				results.push(trackInfo(track));
			}
		}
		codes.push(...results.map((item) => item.isrc));
	} catch (error) {
		errors.push(String(error));
	}
	for (const code of codes) {
		if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(code)) {
			candidates.add(code);
		}
	}
	const checks = [];
	for (const code of candidates) {
		try {
			const track = await request(`${deezer}track/isrc:${encodeURIComponent(code)}`);
			checks.push({ code, match: track ? trackInfo(track) : null });
		} catch (error) {
			errors.push(`${code} – ${error}`);
		}
	}
	return { song, chart, previous, releases, recordings, results, checks, errors };
}
