import worker from "./main.js";

const original = {
	id: 1,
	readable: false,
	artist: { name: "Example" },
	title: "One & Two",
	duration: 200,
	isrc: "DEABC0100001",
};
const replacement = { ...original, id: 2, readable: true, duration: 205 };
const chart = { artist: "Example", title: "One & Two" };
const lookup = "track/1";
const isrc = "track/isrc:DEABC0100001";
const search = "search?q=Example%20One%20%26%20Two";

async function checkLookup(responses, expectedId, params = chart) {
	const request = new Request(`https://test.invalid/deezer-track/1?${new URLSearchParams(params)}`, {
		headers: { Origin: "http://127.0.0.1:5500" },
	});
	const requests = [];
	const fetch = globalThis.fetch;
	try {
		globalThis.fetch = (url) => {
			requests.push(url);
			return Response.json(responses[requests.length - 1]?.[1] ?? {});
		};
		const response = await worker.fetch(request);
		const body = await response.json();
		const expectedUrls = responses.map(([path]) => `https://api.deezer.com/${path}`);
		if (JSON.stringify(requests) !== JSON.stringify(expectedUrls)) {
			throw new Error(`Unexpected Deezer requests: ${requests.join(", ")}`);
		}
		if (
			response.status !== 200 || body.id !== "1" ||
			body.readable !== (expectedId === "1") ||
			body.replacementId !== (expectedId === "1" ? undefined : expectedId)
		) {
			throw new Error(`Unexpected response: ${JSON.stringify(body)}`);
		}
	} finally {
		globalThis.fetch = fetch;
	}
}

Deno.test("Playable tracks and legacy requests need only one lookup", async () => {
	await checkLookup([[lookup, { ...original, readable: true }]], "1");
	await checkLookup([[lookup, original]], undefined, {});
});

Deno.test("Missing recordings and ambiguous versions are skipped", async () => {
	await checkLookup([[lookup, { error: { code: 800 } }]]);
	await checkLookup([[lookup, { ...original, isrc: null }]]);
	await checkLookup([[lookup, { ...original, duration: null }]]);
	await checkLookup([[lookup, { ...original, title: "One & Two (Live)" }]]);
	await checkLookup([[lookup, original]], undefined, { ...chart, title: "One / Two" });
});

Deno.test("A matching alternative or ISRC result can differ by up to five seconds", async () => {
	await checkLookup([[lookup, { ...original, alternative: replacement }]], "2");
	await checkLookup([[lookup, original], [isrc, replacement]], "2");
});

Deno.test("Search can recover the same recording when the ISRC result is too short", async () => {
	await checkLookup([
		[lookup, original],
		[isrc, { ...replacement, duration: 194 }],
		[search, { data: [original, replacement] }],
	], "2");
});

Deno.test("Search rejects a different recording, performer, title or version", async () => {
	await checkLookup([
		[lookup, original],
		[isrc, original],
		[search, {
			data: [
				{ ...replacement, isrc: "DEABC0100002" },
				{ ...replacement, artist: { name: "Another" } },
				{ ...replacement, title: "One & Twenty" },
				{ ...replacement, title: "One & Two (Remix)" },
			],
		}],
	]);
});

Deno.test("Featured artists require confirmation from the chart search", async () => {
	await checkLookup([
		[lookup, original],
		["search?q=Example%20feat.%20Guest%20One%20%26%20Two", {
			data: [{ ...replacement, isrc: "DEABC0100002" }],
		}],
	], undefined, { ...chart, artist: "Example feat. Guest" });
});
