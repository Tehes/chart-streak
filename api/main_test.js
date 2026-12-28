import worker from "./main.js";

const origin = "http://127.0.0.1:5500";
const cover = "https://cdn-images.dzcdn.net/example.jpg";

function assert(condition, message = "Assertion failed") {
	if (!condition) {
		throw new Error(message);
	}
}

function request(path, method = "GET", from = origin) {
	return worker.fetch(
		new Request("https://test.invalid" + path, {
			method,
			headers: { Origin: from },
		}),
	);
}

function track(isrc, overrides = {}) {
	return {
		id: 42,
		isrc,
		preview: "https://example.invalid/preview",
		readable: true,
		available_countries: ["DE"],
		album: { cover_big: cover },
		...overrides,
	};
}

async function withDeezer(resolve, test) {
	const original = globalThis.fetch;
	const paths = [];
	try {
		globalThis.fetch = (url) => {
			assert(url.startsWith("https://api.deezer.com/"));
			const path = url.split(".com/")[1];
			paths.push(path);
			const result = resolve(path);
			return result instanceof Response ? result : Response.json(result);
		};
		await test(paths);
	} finally {
		globalThis.fetch = original;
	}
}

Deno.test("CORS, health, methods and required ISRC", async () => {
	assert((await request("/health")).status === 200);
	assert((await request("/health", "GET", "https://unknown.invalid")).status === 403);
	const preflight = await request("/recording/DEABC0100001", "OPTIONS");
	assert(
		preflight.status === 204 && preflight.headers.get("Access-Control-Allow-Origin") === origin,
	);
	assert((await request("/deezer-track/42")).status === 404);
	assert((await request("/recording/42")).status === 400);
	assert((await request("/recording/")).status === 400);
	for (const field of ["artist", "title"]) {
		const path = "/recording/DEABC0100001?" + field + "=" + "x".repeat(301);
		assert((await request(path)).status === 400);
	}
	assert((await request("/recording/DEABC0100001", "POST")).status === 405);
	for (const extra of ["42", "DEABC0100001", "invalid"]) {
		assert(
			(await request("/recording/DEABC0100001?alternative=" + extra)).status ===
				400,
		);
	}
});

Deno.test("ISRC lookup caches only successful results and expires after six hours", async () => {
	const code = "DEABC0100002";
	const path = "/recording/" + code;
	const now = Date.now;
	try {
		await withDeezer(() => track(code), async (paths) => {
			const result = await (await request(path)).json();
			assert(result.id === "42" && result.cover === cover && result.isrc === code);
			await request(path);
			assert(paths.join() === "track/isrc:" + code);
			Date.now = () => now() + 21600001;
			await request(path);
			assert(paths.length === 2);
		});
	} finally {
		Date.now = now;
	}
});

Deno.test("Explicit alternatives in order, even when the primary is absent", async () => {
	const primary = "DEABC0100003";
	const next = "DEABC0100004";
	await withDeezer((path) => {
		if (path === "track/isrc:" + primary) {
			return { error: { code: 800 } };
		}
		return track(next);
	}, async (paths) => {
		const response = await request("/recording/" + primary + "?alternative=" + next);
		assert((await response.json()).isrc === next);
		assert(paths[0].endsWith(primary) && paths.at(-1).endsWith(next));
	});
});

Deno.test("Only the ISRC determines identity, even with unrelated display metadata", async () => {
	const code = "DEC711907138";
	await withDeezer(
		() => track(code, { artist: { name: "Gitti & Erika" }, title: "Heidi Titelmelodie" }),
		async (paths) => {
			const path = "/recording/" + code;
			for (const suffix of ["", "?artist=Other&title=Different"]) {
				const result = await (await request(path + suffix)).json();
				assert(result.isrc === code && result.id === "42");
				assert(!("preview" in result));
			}
			assert(paths.join() === "track/isrc:" + code);
		},
	);
});

Deno.test("A Deezer alternative needs the same ISRC on its own track record", async () => {
	const code = "DEABC0100005";
	for (const candidate of ["USABC0199999", code]) {
		await withDeezer((path) => {
			if (path === "track/isrc:" + code) {
				return track(code, { readable: false, alternative: { id: 8 } });
			}
			return track(candidate, { id: 8 });
		}, async (paths) => {
			const result = await (await request("/recording/" + code)).json();
			assert(candidate === code ? result.id === "8" : result.unavailable);
			assert(paths.join() === "track/isrc:" + code + ",track/8");
		});
	}
});

Deno.test("Search can recover the same ISRC but cannot approve a name match", async () => {
	const code = "GBUM71029619";
	const direct = { artist: { name: "Queen" }, title: "We Are The Champions (Remastered 2011)" };
	await withDeezer((path) => {
		if (path === "track/isrc:" + code) {
			return track(code, { ...direct, readable: false });
		}
		if (path.startsWith("search?")) {
			return {
				data: [
					track("GBUM71805985", { ...direct, id: 5 }),
					track(undefined, { ...direct, id: 6 }),
					track(code, { id: 7 }),
					track(code, { id: 8 }),
				],
			};
		}
		return path === "track/7" ? track("USABC0100001", { id: 7 }) : track(code, { id: 8 });
	}, async (paths) => {
		const result = await (await request("/recording/" + code)).json();
		assert(result.id === "8" && result.isrc === code);
		assert(
			paths.join() === "track/isrc:" + code +
					",search?limit=100&q=Queen%20We%20Are%20The%20Champions,track/7,track/8",
		);
	});
});

Deno.test("Chart hints recover Aloe Blacc from an incomplete ISRC listing", async () => {
	const code = "US2S71045001";
	const path = "/recording/" + code;
	await withDeezer((url) => {
		if (url === "track/isrc:" + code) {
			return { id: 73079508 };
		}
		if (url.startsWith("search?")) {
			return { data: [{ id: 445997982, isrc: code }] };
		}
		return track(code, { id: 445997982, title: "Different spelling" });
	}, async (paths) => {
		const response = await request(path + "?artist=Aloe+Blacc&title=I+Need+A+Dollar");
		const result = await response.json();
		assert(result.id === "445997982" && result.isrc === code);
		assert((await (await request(path)).json()).id === result.id);
		assert(
			paths.join() === "track/isrc:" + code +
					",search?limit=100&q=Aloe%20Blacc%20I%20Need%20A%20Dollar,track/445997982",
		);
	});
});

Deno.test("Matching chart text cannot override missing or conflicting ISRCs", async () => {
	const code = "DEABC0100010";
	const other = "DEABC0100011";
	const names = { artist: { name: "A & B" }, title: "Song #1" };
	await withDeezer((url) => {
		if (url === "track/isrc:" + code) {
			return { error: { code: 800 } };
		}
		if (url.startsWith("search?")) {
			return {
				data: [
					track(other, { ...names, id: 1 }),
					track(undefined, { ...names, id: 2 }),
					track(code, { ...names, id: 3 }),
					track(code, { ...names, id: 4 }),
				],
			};
		}
		return track(url === "track/3" ? other : undefined, names);
	}, async (paths) => {
		const path = "/recording/" + code + "?artist=A+%26+B&title=Song+%231";
		assert((await (await request(path)).json()).unavailable);
		assert(
			paths.join() === "track/isrc:" + code +
					",search?limit=100&q=A%20%26%20B%20Song%20%231,track/3,track/4",
		);
	});
});

Deno.test("A search miss still advances to the next reviewed ISRC", async () => {
	const primary = "DEABC0100012";
	const next = "DEABC0100013";
	await withDeezer((url) => {
		if (url === "track/isrc:" + primary) {
			return { id: 12 };
		}
		if (url.startsWith("search?")) {
			return { data: [track(next)] };
		}
		return track(next, { id: 13 });
	}, async (paths) => {
		const path = "/recording/" + primary + "?artist=A&title=B&alternative=" + next;
		const result = await (await request(path)).json();
		assert(result.isrc === next && result.id === "13");
		assert(
			paths.join() === `track/isrc:${primary},search?limit=100&q=A%20B,track/isrc:${next}`,
		);
	});
});

Deno.test("The cache keeps different sets of reviewed alternatives separate", async () => {
	const code = "DEABC0100008";
	const next = "DEABC0100009";
	await withDeezer(
		(path) => path.endsWith(next) ? track(next) : { error: { code: 800 } },
		async () => {
			const path = "/recording/" + code;
			assert((await (await request(path + "?alternative=" + next)).json()).isrc === next);
			assert((await (await request(path)).json()).unavailable);
		},
	);
});

Deno.test("Wrong ISRC, unavailable region, unusable IDs, previews and covers are skipped", async () => {
	const code = "DEABC0100006";
	for (
		const overrides of [
			{ isrc: "USABC0100001" },
			{ isrc: undefined },
			{ id: 0 },
			{ readable: false },
			{ available_countries: ["GB"] },
			{ preview: undefined },
			{ preview: "" },
			{ preview: "http://example.invalid/test" },
			{ album: { cover: "http://example.invalid/test" } },
		]
	) {
		await withDeezer(() => track(code, overrides), async (paths) => {
			const result = await (await request("/recording/" + code)).json();
			assert(result.unavailable && paths.length > 0);
		});
	}
});

Deno.test("Deezer outage is distinct from an unavailable recording", async () => {
	await withDeezer(() => new Response(null, { status: 503 }), async () => {
		assert((await request("/recording/DEABC0100007")).status === 502);
	});
});
