import { changedAssignments, mergeSongs, validateList } from "./merge-charts.js";
import { barcodeVariants } from "./review-isrc.js";

const song = {
	rank: 1,
	title: "Example",
	artist: "Performer",
	releaseYear: 1975,
	detailUrl: "https://www.offiziellecharts.de/charts/titel-details-1",
	isrc: "DEABC7500001",
};
const next = { ...song, title: "Second", detailUrl: song.detailUrl + "2", isrc: "DEABC7500002" };

function assert(condition) {
	if (!condition) {
		throw new Error("Assertion failed");
	}
}

function rejects(run) {
	try {
		run();
	} catch (error) {
		assert(error instanceof Error);
		return;
	}
	throw new Error("Expected validation failure");
}

function merge(...rows) {
	return mergeSongs(rows.map((song, i) => ({ year: 1978 + i, song })));
}

Deno.test("Deduplicate chart appearances, keep pre-1978 years, omit unresolved entries", () => {
	const result = merge(song, song, { ...next, isrc: null });
	assert(result[1978].length === 1 && result[1978][0].releaseYear === 1975);
	assert(!JSON.stringify(result).includes("detailUrl"));
});

Deno.test("Reject bad years, conflicting assignments, unknown fields and reused codes", () => {
	for (
		const change of [
			{ releaseYear: 1980 },
			{ releaseYear: null },
			{ title: "Wrong" },
			{ isrc: undefined },
			{ isrc: "INVALID" },
			{ isrc: next.isrc },
			{ isrc: null },
			{ alternativeIsrcs: [song.isrc] },
			{ alternativeIsrcs: ["bad"] },
			{ deezer: {} },
		]
	) {
		rejects(() => merge(song, { ...song, ...change }));
	}
	rejects(() => merge(song, { ...next, isrc: song.isrc }));
	rejects(() => merge(song, { ...next, alternativeIsrcs: [song.isrc] }));
	rejects(() => merge(song, { ...next, title: song.title }));
	rejects(() => validateList([], 2026));
});

Deno.test("Detect edits and deletions relative to prior confirmed codes", () => {
	assert(!changedAssignments([song], [song]).length);
	assert(!changedAssignments([{ ...song, isrc: null }], [song]).length);
	assert(changedAssignments([song], []).length === 1);
	assert(changedAssignments([song], [{ ...song, isrc: null }]).length === 1);
	assert(changedAssignments([song], [{ ...song, alternativeIsrcs: [next.isrc] }]).length === 1);
});

Deno.test("Only a leading zero of a 13-digit EAN has a UPC variant", () => {
	assert(barcodeVariants("0731458721727").join() === "0731458721727,731458721727");
	assert(barcodeVariants("073145872172").length === 1);
	assert(barcodeVariants("1234567890123").length === 1);
});
